/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

export const DEFAULT_TELEMETRY_RETENTION_DAYS = 14;
export const MIN_TELEMETRY_RETENTION_DAYS = 7;
export const MAX_TELEMETRY_RETENTION_DAYS = 30;

export const DEFAULT_TELEMETRY_MAX_BYTES = 75 * 1024 * 1024;
export const MIN_TELEMETRY_MAX_BYTES = 50 * 1024 * 1024;
export const MAX_TELEMETRY_MAX_BYTES = 100 * 1024 * 1024;

const DAY_MS = 86_400_000;
const DAILY_FILE_PATTERN = /^events-(\d{4}-\d{2}-\d{2})\.jsonl$/;

export type TelemetryOutcome = 'success' | 'error' | 'cancelled';
export type LocalTelemetryEventKind = 'cli_run' | 'mcp_call';

export interface CliRunTelemetryEvent {
	readonly schemaVersion: 1;
	readonly kind: 'cli_run';
	readonly timestamp: string;
	readonly agentId: string;
	readonly model?: string;
	readonly mode?: string;
	readonly autonomy?: string;
	readonly durationMs: number;
	readonly outcome: TelemetryOutcome;
	readonly totalTokens?: number;
	readonly toolCount?: number;
	readonly errorSummary?: string;
}

export interface McpCallTelemetryEvent {
	readonly schemaVersion: 1;
	readonly kind: 'mcp_call';
	readonly timestamp: string;
	readonly serverName: string;
	readonly toolName: string;
	readonly durationMs?: number;
	readonly outcome: TelemetryOutcome;
	readonly agentId?: string;
	readonly errorSummary?: string;
}

export type LocalTelemetryEvent = CliRunTelemetryEvent | McpCallTelemetryEvent;

export interface CliRunTelemetryInput {
	readonly agentId: string;
	readonly model?: string;
	readonly mode?: string;
	readonly autonomy?: string;
	readonly durationMs: number;
	readonly outcome: TelemetryOutcome;
	readonly totalTokens?: number;
	readonly toolCount?: number;
	readonly errorSummary?: string;
	readonly timestampMs?: number;
}

export interface McpCallTelemetryInput {
	readonly serverName: string;
	readonly toolName: string;
	readonly optedIn: boolean;
	readonly durationMs?: number;
	readonly outcome: TelemetryOutcome;
	readonly agentId?: string;
	readonly errorSummary?: string;
	readonly timestampMs?: number;
}

export interface LocalTelemetryOptions {
	readonly baseDir?: string;
	readonly retentionDays?: number;
	readonly maxBytes?: number;
	readonly now?: () => number;
	readonly onWarn?: (message: string) => void;
}

export interface RetentionResult {
	readonly deletedExpired: readonly string[];
	readonly deletedForCap: readonly string[];
	readonly remainingFiles: number;
	readonly totalBytes: number;
}

export interface AgentTelemetryStats {
	readonly runs: number;
	readonly errors: number;
	readonly cancelled: number;
	readonly durationMs: number;
	readonly tokens: number;
}

export interface McpServerTelemetryStats {
	readonly calls: number;
	readonly errors: number;
	readonly cancelled: number;
	readonly durationMs: number;
}

export interface TelemetrySummary {
	readonly totalEvents: number;
	readonly cliRuns: number;
	readonly mcpCalls: number;
	readonly totalDurationMs: number;
	readonly totalTokens: number;
	readonly byOutcome: Readonly<Record<TelemetryOutcome, number>>;
	readonly byAgent: Readonly<Record<string, AgentTelemetryStats>>;
	readonly byMcpServer: Readonly<Record<string, McpServerTelemetryStats>>;
	readonly filesCount: number;
	readonly totalBytes: number;
}

export function getDefaultTelemetryDir(): string {
	return path.join(os.homedir(), '.tarot-ide', 'telemetry');
}

export function formatUtcDateStamp(ms: number): string {
	return new Date(ms).toISOString().slice(0, 10);
}

export function parseDateStampFromFilename(filename: string): number | undefined {
	const match = DAILY_FILE_PATTERN.exec(filename);
	if (!match) {
		return undefined;
	}
	const [year, month, day] = match[1].split('-').map(Number);
	const utcMs = Date.UTC(year, month - 1, day);
	if (!Number.isFinite(utcMs)) {
		return undefined;
	}
	return utcMs;
}

/**
 * Strips common secret/token patterns and collapses whitespace so telemetry events
 * never persist raw credentials, API keys, or multi-line payload dumps.
 */
export function sanitizeTelemetryText(raw: string | undefined, maxLen = 200): string | undefined {
	if (!raw) {
		return undefined;
	}
	const redacted = raw
		.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._\-+/=]+/gi, '$1 [REDACTED]')
		.replace(/\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{10,}|xox[baprs]-[A-Za-z0-9-]+|AIza[0-9A-Za-z_-]{16,})\b/g, '[REDACTED]')
		.replace(/\b(api[_-]?key|token|secret|password|authorization)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
		.replace(/\s+/g, ' ')
		.trim();
	if (!redacted) {
		return undefined;
	}
	return redacted.length > maxLen ? redacted.slice(0, maxLen) : redacted;
}

function isTelemetryLogFile(name: string): boolean {
	return name.endsWith('.jsonl') || name.endsWith('.log');
}

interface TelemetryFileEntry {
	readonly name: string;
	readonly fullPath: string;
	readonly size: number;
	readonly mtimeMs: number;
	readonly ageAnchorMs: number;
}

/**
 * Pure-logic local-only JSONL telemetry store (`AD-3`, `AD-5`, `INV-4`).
 * Writes daily UTC-stamped `.jsonl` files under `~/.tarot-ide/telemetry/` with
 * zero external network calls, rolling age retention, and a hard disk cap.
 */
export class LocalTelemetryService {
	readonly baseDir: string;
	readonly retentionDays: number;
	readonly maxBytes: number;
	private readonly now: () => number;
	private readonly warn: (message: string) => void;

	constructor(options?: LocalTelemetryOptions) {
		this.baseDir = options?.baseDir ?? getDefaultTelemetryDir();
		this.retentionDays = typeof options?.retentionDays === 'number' && Number.isFinite(options.retentionDays) && options.retentionDays > 0
			? options.retentionDays
			: DEFAULT_TELEMETRY_RETENTION_DAYS;
		this.maxBytes = typeof options?.maxBytes === 'number' && Number.isFinite(options.maxBytes) && options.maxBytes >= 0
			? options.maxBytes
			: DEFAULT_TELEMETRY_MAX_BYTES;
		this.now = options?.now ?? Date.now;
		this.warn = options?.onWarn ?? (msg => console.warn(msg));
	}

	getDailyLogPath(timestampMs = this.now()): string {
		return path.join(this.baseDir, `events-${formatUtcDateStamp(timestampMs)}.jsonl`);
	}

	async recordCliRun(input: CliRunTelemetryInput): Promise<CliRunTelemetryEvent | undefined> {
		const ts = input.timestampMs ?? this.now();
		const event: CliRunTelemetryEvent = {
			schemaVersion: 1,
			kind: 'cli_run',
			timestamp: new Date(ts).toISOString(),
			agentId: input.agentId.trim() || 'unknown',
			...(input.model ? { model: input.model } : {}),
			...(input.mode ? { mode: input.mode } : {}),
			...(input.autonomy ? { autonomy: input.autonomy } : {}),
			durationMs: Math.max(0, Math.round(input.durationMs)),
			outcome: input.outcome,
			...(typeof input.totalTokens === 'number' && Number.isFinite(input.totalTokens) && input.totalTokens >= 0
				? { totalTokens: Math.round(input.totalTokens) }
				: {}),
			...(typeof input.toolCount === 'number' && Number.isFinite(input.toolCount) && input.toolCount >= 0
				? { toolCount: Math.round(input.toolCount) }
				: {}),
			...(input.errorSummary ? { errorSummary: sanitizeTelemetryText(input.errorSummary) } : {}),
		};
		return this.recordEvent(event, ts);
	}

	async recordMcpCall(input: McpCallTelemetryInput): Promise<McpCallTelemetryEvent | undefined> {
		if (!input.optedIn) {
			return undefined;
		}
		const ts = input.timestampMs ?? this.now();
		const event: McpCallTelemetryEvent = {
			schemaVersion: 1,
			kind: 'mcp_call',
			timestamp: new Date(ts).toISOString(),
			serverName: input.serverName.trim() || 'unknown',
			toolName: input.toolName.trim() || 'unknown',
			...(typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) && input.durationMs >= 0
				? { durationMs: Math.round(input.durationMs) }
				: {}),
			outcome: input.outcome,
			...(input.agentId ? { agentId: input.agentId } : {}),
			...(input.errorSummary ? { errorSummary: sanitizeTelemetryText(input.errorSummary) } : {}),
		};
		return this.recordEvent(event, ts);
	}

	async recordEvent<T extends LocalTelemetryEvent>(event: T, timestampMs?: number): Promise<T | undefined> {
		const ts = timestampMs ?? (Date.parse(event.timestamp) || this.now());
		const targetFile = this.getDailyLogPath(ts);
		try {
			await fs.mkdir(this.baseDir, { recursive: true });
			await fs.appendFile(targetFile, JSON.stringify(event) + '\n', 'utf8');
			return event;
		} catch (err) {
			const detail = err instanceof Error ? err.message : String(err);
			this.warn(`[Telemetry] Failed to write telemetry event to ${targetFile}: ${detail}`);
			return undefined;
		}
	}

	async enforceRetention(): Promise<RetentionResult> {
		const entries = await this.listTelemetryFiles();
		if (entries.length === 0) {
			return { deletedExpired: [], deletedForCap: [], remainingFiles: 0, totalBytes: 0 };
		}

		const cutoffMs = this.now() - this.retentionDays * DAY_MS;
		const deletedExpired: string[] = [];
		const deletedForCap: string[] = [];
		const surviving: TelemetryFileEntry[] = [];

		for (const entry of entries) {
			if (entry.ageAnchorMs < cutoffMs) {
				if (await this.tryUnlink(entry.fullPath)) {
					deletedExpired.push(entry.name);
					continue;
				}
			}
			surviving.push(entry);
		}

		surviving.sort((a, b) => {
			if (a.ageAnchorMs !== b.ageAnchorMs) {
				return a.ageAnchorMs - b.ageAnchorMs;
			}
			if (a.mtimeMs !== b.mtimeMs) {
				return a.mtimeMs - b.mtimeMs;
			}
			return a.name.localeCompare(b.name);
		});

		let totalBytes = surviving.reduce((sum, item) => sum + item.size, 0);
		const remaining: TelemetryFileEntry[] = [];

		for (const entry of surviving) {
			if (totalBytes > this.maxBytes && await this.tryUnlink(entry.fullPath)) {
				deletedForCap.push(entry.name);
				totalBytes -= entry.size;
				continue;
			}
			remaining.push(entry);
		}

		return {
			deletedExpired,
			deletedForCap,
			remainingFiles: remaining.length,
			totalBytes: Math.max(0, totalBytes),
		};
	}

	async summarize(options?: { readonly sinceMs?: number }): Promise<TelemetrySummary> {
		const entries = await this.listTelemetryFiles();
		const byOutcome: Record<TelemetryOutcome, number> = {
			success: 0,
			error: 0,
			cancelled: 0,
		};
		const byAgent: Record<string, { runs: number; errors: number; cancelled: number; durationMs: number; tokens: number }> = {};
		const byMcpServer: Record<string, { calls: number; errors: number; cancelled: number; durationMs: number }> = {};

		let totalEvents = 0;
		let cliRuns = 0;
		let mcpCalls = 0;
		let totalDurationMs = 0;
		let totalTokens = 0;
		let totalBytes = 0;

		for (const entry of entries) {
			totalBytes += entry.size;
			if (!entry.name.endsWith('.jsonl')) {
				continue;
			}
			let content: string;
			try {
				content = await fs.readFile(entry.fullPath, 'utf8');
			} catch {
				continue;
			}

			for (const rawLine of content.split('\n')) {
				const line = rawLine.trim();
				if (!line) {
					continue;
				}
				let parsed: Partial<LocalTelemetryEvent>;
				try {
					parsed = JSON.parse(line) as Partial<LocalTelemetryEvent>;
				} catch {
					continue;
				}
				if (options?.sinceMs !== undefined) {
					const eventMs = typeof parsed.timestamp === 'string' ? Date.parse(parsed.timestamp) : NaN;
					if (!Number.isFinite(eventMs) || eventMs < options.sinceMs) {
						continue;
					}
				}

				const outcome: TelemetryOutcome = parsed.outcome === 'error' || parsed.outcome === 'cancelled'
					? parsed.outcome
					: 'success';

				if (parsed.kind === 'cli_run') {
					totalEvents++;
					cliRuns++;
					byOutcome[outcome]++;
					const durationMs = typeof parsed.durationMs === 'number' && Number.isFinite(parsed.durationMs)
						? Math.max(0, parsed.durationMs)
						: 0;
					const tokens = typeof parsed.totalTokens === 'number' && Number.isFinite(parsed.totalTokens)
						? Math.max(0, parsed.totalTokens)
						: 0;
					totalDurationMs += durationMs;
					totalTokens += tokens;

					const agentId = typeof parsed.agentId === 'string' && parsed.agentId ? parsed.agentId : 'unknown';
					const bucket = byAgent[agentId] ??= { runs: 0, errors: 0, cancelled: 0, durationMs: 0, tokens: 0 };
					bucket.runs++;
					if (outcome === 'error') {
						bucket.errors++;
					} else if (outcome === 'cancelled') {
						bucket.cancelled++;
					}
					bucket.durationMs += durationMs;
					bucket.tokens += tokens;
				} else if (parsed.kind === 'mcp_call') {
					totalEvents++;
					mcpCalls++;
					byOutcome[outcome]++;
					const durationMs = typeof parsed.durationMs === 'number' && Number.isFinite(parsed.durationMs)
						? Math.max(0, parsed.durationMs)
						: 0;
					totalDurationMs += durationMs;

					const serverName = typeof parsed.serverName === 'string' && parsed.serverName ? parsed.serverName : 'unknown';
					const bucket = byMcpServer[serverName] ??= { calls: 0, errors: 0, cancelled: 0, durationMs: 0 };
					bucket.calls++;
					if (outcome === 'error') {
						bucket.errors++;
					} else if (outcome === 'cancelled') {
						bucket.cancelled++;
					}
					bucket.durationMs += durationMs;
				}
			}
		}

		return {
			totalEvents,
			cliRuns,
			mcpCalls,
			totalDurationMs,
			totalTokens,
			byOutcome,
			byAgent,
			byMcpServer,
			filesCount: entries.length,
			totalBytes,
		};
	}

	private async listTelemetryFiles(): Promise<TelemetryFileEntry[]> {
		let dirents;
		try {
			dirents = await fs.readdir(this.baseDir, { withFileTypes: true });
		} catch {
			return [];
		}

		const results: TelemetryFileEntry[] = [];
		for (const dirent of dirents) {
			if (!dirent.isFile() || !isTelemetryLogFile(dirent.name)) {
				continue;
			}
			const fullPath = path.join(this.baseDir, dirent.name);
			try {
				const stat = await fs.stat(fullPath);
				const dateStartMs = parseDateStampFromFilename(dirent.name);
				// Anchor daily files at the end of their UTC day so a file is only expired
				// once `retentionDays` full 24h days have passed after that date.
				const ageAnchorMs = dateStartMs !== undefined ? dateStartMs + DAY_MS - 1 : stat.mtimeMs;
				results.push({
					name: dirent.name,
					fullPath,
					size: stat.size,
					mtimeMs: stat.mtimeMs,
					ageAnchorMs,
				});
			} catch {
				// Skip unreadable or vanished files cleanly
			}
		}
		return results;
	}

	private async tryUnlink(filePath: string): Promise<boolean> {
		try {
			await fs.unlink(filePath);
			return true;
		} catch {
			return false;
		}
	}
}
