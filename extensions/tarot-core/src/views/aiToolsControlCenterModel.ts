/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { AgentId, AgentStatus } from '../agents/types';
import type { McpScope, McpServerConfig, McpTransport } from '../mcp/mcpConfigService';
import {
	DEFAULT_TELEMETRY_MAX_BYTES,
	DEFAULT_TELEMETRY_RETENTION_DAYS,
	TelemetryOutcome,
	TelemetrySummary,
} from '../telemetry/localTelemetryService';

export const DEFAULT_AGENT_IDS = ['claude', 'agy', 'codex', 'hermes'] as const;
export type DefaultAgentIdChoice = 'auto' | (typeof DEFAULT_AGENT_IDS)[number];

export function isValidDefaultAgentChoice(value: string): value is DefaultAgentIdChoice {
	return value === 'auto' || (DEFAULT_AGENT_IDS as readonly string[]).includes(value);
}

const TAROT_MCP_SUFFIX = `${path.sep}.tarot${path.sep}settings${path.sep}mcp.json`;

/**
 * Returns true only when `sourceFile` resolves to a Tarot-owned `.tarot/settings/mcp.json` file
 * (global `~/.tarot/settings/mcp.json` or workspace `<root>/.tarot/settings/mcp.json`).
 */
export function isTarotMcpConfigPath(sourceFile: string): boolean {
	if (!sourceFile || !sourceFile.trim()) {
		return false;
	}
	return path.resolve(sourceFile).endsWith(TAROT_MCP_SUFFIX);
}

export type AiToolReadiness = 'ready' | 'warning' | 'missing';

export interface AiToolControlCenterEntry {
	readonly id: string;
	readonly displayName: string;
	readonly binary: string;
	readonly available: boolean;
	readonly resolvedPath?: string;
	readonly version?: string;
	readonly versionWarning?: string;
	readonly installHint?: string;
	readonly error?: string;
	readonly isActive: boolean;
	readonly isDefault: boolean;
	readonly canSetDefault: boolean;
	readonly readiness: AiToolReadiness;
	readonly runs: number;
	readonly errors: number;
	readonly cancelled: number;
	readonly durationMs: number;
	readonly tokens: number;
}

export interface McpControlCenterEntry {
	readonly name: string;
	readonly scope: McpScope;
	readonly sourceFile: string;
	readonly transport: McpTransport;
	readonly transportSubtype?: string;
	readonly targetSummary?: string;
	readonly enabled: boolean;
	readonly telemetryOptIn: boolean;
	readonly disabledToolsCount: number;
	readonly calls: number;
	readonly errors: number;
	readonly cancelled: number;
	readonly durationMs: number;
	readonly canMutate: boolean;
}

export interface AiToolsControlCenterSnapshot {
	readonly generatedAt: string;
	readonly trusted: boolean;
	readonly safeMode: boolean;
	readonly activeAgentId: string;
	readonly defaultAgent: string;
	readonly agents: readonly AiToolControlCenterEntry[];
	readonly mcpServers: readonly McpControlCenterEntry[];
	readonly mcpErrors: readonly string[];
	readonly telemetry: {
		readonly totalEvents: number;
		readonly cliRuns: number;
		readonly mcpCalls: number;
		readonly totalDurationMs: number;
		readonly totalTokens: number;
		readonly byOutcome: Readonly<Record<TelemetryOutcome, number>>;
		readonly filesCount: number;
		readonly totalBytes: number;
		readonly retentionDays: number;
		readonly maxBytes: number;
		readonly telemetryDir?: string;
	};
}

export interface BuildAiToolsControlCenterSnapshotInput {
	readonly statuses: readonly AgentStatus[];
	readonly activeAgentId: AgentId;
	readonly defaultAgent: AgentId | 'auto';
	readonly mcpServers: readonly McpServerConfig[];
	readonly mcpErrors?: readonly string[];
	readonly telemetrySummary: TelemetrySummary;
	readonly trusted: boolean;
	readonly safeMode: boolean;
	readonly retentionDays?: number;
	readonly maxBytes?: number;
	readonly telemetryDir?: string;
	readonly nowIso?: string;
}

function sanitizeMcpTargetSummary(server: McpServerConfig): string | undefined {
	if (server.transport === 'remote' && server.url) {
		try {
			const parsed = new URL(server.url);
			return `${parsed.origin}${parsed.pathname}`;
		} catch {
			return 'remote';
		}
	}
	if (server.command) {
		return server.command;
	}
	return undefined;
}

/**
 * Pure-logic state aggregator for the AI Tools & MCP Control Center (`AD-3`, `E02-REQ-04`).
 * Never includes raw API keys, tokens, env vars, or auth headers.
 */
export function buildAiToolsControlCenterSnapshot(
	input: BuildAiToolsControlCenterSnapshotInput,
): AiToolsControlCenterSnapshot {
	const agents: AiToolControlCenterEntry[] = input.statuses.map(status => {
		const stats = input.telemetrySummary.byAgent[status.id];
		const readiness: AiToolReadiness = !status.available
			? 'missing'
			: status.versionWarning
				? 'warning'
				: 'ready';
		return {
			id: status.id,
			displayName: status.displayName,
			binary: status.binary,
			available: status.available,
			...(status.resolvedPath ? { resolvedPath: status.resolvedPath } : {}),
			...(status.version ? { version: status.version } : {}),
			...(status.versionWarning ? { versionWarning: status.versionWarning } : {}),
			...(status.installHint ? { installHint: status.installHint } : {}),
			...(status.error ? { error: status.error } : {}),
			isActive: status.id === input.activeAgentId,
			isDefault: status.id === input.defaultAgent,
			canSetDefault: (DEFAULT_AGENT_IDS as readonly string[]).includes(status.id),
			readiness,
			runs: stats?.runs ?? 0,
			errors: stats?.errors ?? 0,
			cancelled: stats?.cancelled ?? 0,
			durationMs: stats?.durationMs ?? 0,
			tokens: stats?.tokens ?? 0,
		};
	});

	const mcpServers: McpControlCenterEntry[] = input.mcpServers.map(server => {
		const stats = input.telemetrySummary.byMcpServer[server.name];
		const targetSummary = sanitizeMcpTargetSummary(server);
		const canMutate = isTarotMcpConfigPath(server.sourceFile)
			&& !input.safeMode
			&& (server.scope === 'global' || input.trusted);
		return {
			name: server.name,
			scope: server.scope,
			sourceFile: server.sourceFile,
			transport: server.transport,
			...(server.transportSubtype ? { transportSubtype: server.transportSubtype } : {}),
			...(targetSummary ? { targetSummary } : {}),
			enabled: server.enabled,
			telemetryOptIn: server.telemetryOptIn === true,
			disabledToolsCount: server.disabledTools?.length ?? 0,
			calls: stats?.calls ?? 0,
			errors: stats?.errors ?? 0,
			cancelled: stats?.cancelled ?? 0,
			durationMs: stats?.durationMs ?? 0,
			canMutate,
		};
	});

	return {
		generatedAt: input.nowIso ?? new Date().toISOString(),
		trusted: input.trusted,
		safeMode: input.safeMode,
		activeAgentId: input.activeAgentId,
		defaultAgent: input.defaultAgent,
		agents,
		mcpServers,
		mcpErrors: input.mcpErrors ? [...input.mcpErrors] : [],
		telemetry: {
			totalEvents: input.telemetrySummary.totalEvents,
			cliRuns: input.telemetrySummary.cliRuns,
			mcpCalls: input.telemetrySummary.mcpCalls,
			totalDurationMs: input.telemetrySummary.totalDurationMs,
			totalTokens: input.telemetrySummary.totalTokens,
			byOutcome: {
				success: input.telemetrySummary.byOutcome.success,
				error: input.telemetrySummary.byOutcome.error,
				cancelled: input.telemetrySummary.byOutcome.cancelled,
			},
			filesCount: input.telemetrySummary.filesCount,
			totalBytes: input.telemetrySummary.totalBytes,
			retentionDays: input.retentionDays ?? DEFAULT_TELEMETRY_RETENTION_DAYS,
			maxBytes: input.maxBytes ?? DEFAULT_TELEMETRY_MAX_BYTES,
			...(input.telemetryDir ? { telemetryDir: input.telemetryDir } : {}),
		},
	};
}

export interface SetMcpTelemetryOptInOptions {
	readonly sourceFile: string;
	readonly scope: McpScope;
	readonly serverName: string;
	readonly telemetryOptIn: boolean;
	readonly trusted: boolean;
	readonly safeMode: boolean;
}

export interface SetMcpTelemetryOptInResult {
	readonly updated: boolean;
	readonly reason?: 'safe_mode' | 'untrusted_workspace' | 'read_only_external' | 'server_not_found' | 'invalid_config';
}

/**
 * Pure-filesystem helper to toggle `telemetryOptIn` on an MCP server entry while
 * strictly enforcing Workspace Trust, Safe Mode, and `.tarot/settings/mcp.json` ownership (`INV-1`, `E02-REQ-05`).
 */
export async function updateMcpServerTelemetryOptIn(
	options: SetMcpTelemetryOptInOptions,
): Promise<SetMcpTelemetryOptInResult> {
	if (options.safeMode) {
		return { updated: false, reason: 'safe_mode' };
	}
	if (options.scope === 'workspace' && !options.trusted) {
		return { updated: false, reason: 'untrusted_workspace' };
	}
	if (!isTarotMcpConfigPath(options.sourceFile)) {
		return { updated: false, reason: 'read_only_external' };
	}

	let doc: Record<string, unknown>;
	try {
		const rawText = await fs.readFile(options.sourceFile, 'utf8');
		const parsed: unknown = JSON.parse(rawText);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			return { updated: false, reason: 'invalid_config' };
		}
		doc = parsed as Record<string, unknown>;
	} catch {
		return { updated: false, reason: 'invalid_config' };
	}

	const serversObj = doc.mcpServers;
	if (!serversObj || typeof serversObj !== 'object' || Array.isArray(serversObj)) {
		return { updated: false, reason: 'server_not_found' };
	}
	const serversRecord = serversObj as Record<string, unknown>;
	const existing = serversRecord[options.serverName];
	if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
		return { updated: false, reason: 'server_not_found' };
	}

	const updatedEntry: Record<string, unknown> = { ...(existing as Record<string, unknown>) };
	updatedEntry.telemetryOptIn = options.telemetryOptIn;
	if (updatedEntry.telemetry && typeof updatedEntry.telemetry === 'object' && !Array.isArray(updatedEntry.telemetry)) {
		updatedEntry.telemetry = {
			...(updatedEntry.telemetry as Record<string, unknown>),
			enabled: options.telemetryOptIn,
		};
	}

	serversRecord[options.serverName] = updatedEntry;
	await fs.mkdir(path.dirname(options.sourceFile), { recursive: true });
	await fs.writeFile(options.sourceFile, JSON.stringify(doc, null, 2) + '\n', 'utf8');
	return { updated: true };
}

function serializeSnapshotForScript(snapshot: AiToolsControlCenterSnapshot): string {
	return JSON.stringify(snapshot)
		.replace(/</g, '\\u003c')
		.replace(/>/g, '\\u003e')
		.replace(/&/g, '\\u0026');
}

function buildControlCenterStyle(nonce: string): string {
	return `<style nonce="${nonce}">
	:root {
		--arcana-surface-base: var(--vscode-editor-background, #0A0A16);
		--arcana-surface-card: var(--vscode-sideBar-background, #100F17);
		--arcana-surface-elevated: var(--vscode-editorWidget-background, #16141E);
		--arcana-text-primary: var(--vscode-foreground, #F2EFE9);
		--arcana-text-muted: var(--vscode-descriptionForeground, #9A90B0);
		--arcana-accent-primary: #8B5CF6;
		--arcana-accent-gold: #D4AF37;
		--arcana-accent-teal: #4FD1C5;
		--arcana-border: var(--vscode-panel-border, rgba(255, 255, 255, 0.08));
		--arcana-danger: #8B0000;
		--arcana-danger-text: #FCA5A5;
	}
	body.vscode-light {
		color-scheme: light;
		--arcana-surface-base: var(--vscode-editor-background, #FAF9FD);
		--arcana-surface-card: var(--vscode-sideBar-background, #F4F1FA);
		--arcana-surface-elevated: var(--vscode-editorWidget-background, #EFEAF8);
		--arcana-text-primary: var(--vscode-foreground, #1D1135);
		--arcana-text-muted: var(--vscode-descriptionForeground, #5F5478);
		--arcana-accent-primary: #4B0082;
		--arcana-accent-gold: #8F6B0A;
		--arcana-accent-teal: #0D7377;
		--arcana-border: var(--vscode-panel-border, #DDD6EC);
		--arcana-danger: #8B0000;
		--arcana-danger-text: #8B0000;
	}
	* { box-sizing: border-box; }
	body {
		margin: 0;
		padding: 28px 36px 48px;
		max-width: 1080px;
		font-family: var(--vscode-font-family, sans-serif);
		font-size: 13px;
		line-height: 1.5;
		color: var(--arcana-text-primary);
		background: var(--arcana-surface-base);
		color-scheme: dark;
	}
	.cc-header {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 16px;
		flex-wrap: wrap;
		padding-bottom: 18px;
		margin-bottom: 20px;
		border-bottom: 1px solid var(--arcana-border);
	}
	.cc-title {
		margin: 0;
		font-size: 24px;
		font-weight: 700;
		letter-spacing: -0.02em;
		color: var(--arcana-text-primary);
	}
	.cc-subtitle {
		margin: 6px 0 0;
		color: var(--arcana-text-muted);
		font-size: 13px;
	}
	.cc-actions {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
		align-items: center;
	}
	button {
		border: 1px solid transparent;
		border-radius: 6px;
		padding: 7px 12px;
		cursor: pointer;
		font-family: inherit;
		font-size: 12.5px;
		font-weight: 500;
		background: var(--arcana-accent-primary);
		color: #FFFFFF;
		transition: opacity 0.15s ease, border-color 0.15s ease, background 0.15s ease;
	}
	button:hover:not(:disabled) { opacity: 0.92; }
	button:disabled { opacity: 0.45; cursor: not-allowed; }
	button:focus-visible { outline: 2px solid var(--arcana-accent-primary); outline-offset: 2px; }
	button.secondary {
		background: var(--arcana-surface-elevated);
		color: var(--arcana-text-primary);
		border-color: var(--arcana-border);
	}
	button.secondary:hover:not(:disabled) { border-color: var(--arcana-accent-primary); }
	button.pill-active {
		background: rgba(139, 92, 246, 0.22);
		color: var(--arcana-text-primary);
		border-color: var(--arcana-accent-primary);
	}
	body.vscode-light button.pill-active {
		background: rgba(75, 0, 130, 0.12);
		color: var(--arcana-accent-primary);
	}
	button.danger {
		background: rgba(139, 0, 0, 0.18);
		color: var(--arcana-danger-text);
		border-color: rgba(139, 0, 0, 0.45);
	}
	.cc-banner {
		border-radius: 8px;
		padding: 10px 14px;
		margin-bottom: 18px;
		border: 1px solid rgba(212, 175, 55, 0.45);
		background: rgba(212, 175, 55, 0.1);
		color: var(--arcana-text-primary);
		font-size: 12.5px;
	}
	.cc-banner.error {
		border-color: rgba(139, 0, 0, 0.5);
		background: rgba(139, 0, 0, 0.14);
	}
	.cc-kpis {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
		gap: 12px;
		margin-bottom: 24px;
	}
	.cc-kpi {
		background: var(--arcana-surface-card);
		border: 1px solid var(--arcana-border);
		border-radius: 10px;
		padding: 12px 14px;
	}
	.cc-kpi-label {
		font-size: 11px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--arcana-text-muted);
	}
	.cc-kpi-value {
		margin-top: 4px;
		font-size: 20px;
		font-weight: 700;
		color: var(--arcana-text-primary);
	}
	.cc-kpi-sub {
		margin-top: 2px;
		font-size: 11.5px;
		color: var(--arcana-text-muted);
	}
	.cc-section-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
		margin: 24px 0 12px;
	}
	.cc-section-title {
		margin: 0;
		font-size: 12px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: var(--arcana-accent-gold);
	}
	.cc-list {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.cc-card {
		background: var(--arcana-surface-card);
		border: 1px solid var(--arcana-border);
		border-radius: 10px;
		padding: 14px 16px;
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 16px;
		flex-wrap: wrap;
	}
	.cc-card-main {
		flex: 1 1 360px;
		min-width: 240px;
	}
	.cc-card-title-row {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.cc-card-title {
		font-size: 14px;
		font-weight: 600;
	}
	.cc-mono {
		font-family: var(--vscode-editor-font-family, monospace);
		font-size: 12px;
		color: var(--arcana-text-muted);
	}
	.cc-meta {
		margin-top: 6px;
		font-size: 12px;
		color: var(--arcana-text-muted);
		display: flex;
		gap: 14px;
		flex-wrap: wrap;
	}
	.cc-note {
		margin-top: 6px;
		font-size: 12px;
		color: var(--arcana-accent-gold);
	}
	.cc-card-controls {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.cc-badge {
		display: inline-flex;
		align-items: center;
		padding: 2px 9px;
		border-radius: 9999px;
		font-size: 11px;
		font-weight: 600;
		border: 1px solid var(--arcana-border);
		color: var(--arcana-text-muted);
		background: var(--arcana-surface-elevated);
	}
	.cc-badge.ready {
		color: var(--arcana-accent-teal);
		border-color: rgba(79, 209, 197, 0.35);
	}
	.cc-badge.warning {
		color: var(--arcana-accent-gold);
		border-color: rgba(212, 175, 55, 0.4);
	}
	.cc-badge.missing {
		color: var(--arcana-danger-text);
		border-color: rgba(139, 0, 0, 0.4);
	}
	.cc-badge.active {
		color: #FFFFFF;
		background: var(--arcana-accent-primary);
		border-color: var(--arcana-accent-primary);
	}
	.cc-toggle {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 12.5px;
		cursor: pointer;
		user-select: none;
	}
	.cc-toggle input[type="checkbox"] {
		appearance: none;
		-webkit-appearance: none;
		width: 36px;
		height: 20px;
		border-radius: 9999px;
		background: rgba(255, 255, 255, 0.14);
		border: 1px solid var(--arcana-border);
		position: relative;
		cursor: pointer;
		margin: 0;
		flex-shrink: 0;
		transition: background 0.15s ease, border-color 0.15s ease;
	}
	body.vscode-light .cc-toggle input[type="checkbox"] {
		background: rgba(29, 17, 53, 0.14);
	}
	.cc-toggle input[type="checkbox"]::after {
		content: '';
		position: absolute;
		top: 2px;
		left: 2px;
		width: 14px;
		height: 14px;
		border-radius: 50%;
		background: #E2DCF5;
		transition: transform 0.15s ease, background 0.15s ease;
	}
	.cc-toggle input[type="checkbox"]:checked {
		background: var(--arcana-accent-primary);
		border-color: var(--arcana-accent-primary);
	}
	.cc-toggle input[type="checkbox"]:checked::after {
		transform: translateX(16px);
		background: #FFFFFF;
	}
	.cc-toggle input[type="checkbox"]:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
	.cc-empty {
		background: var(--arcana-surface-card);
		border: 1px dashed var(--arcana-border);
		border-radius: 10px;
		padding: 18px;
		color: var(--arcana-text-muted);
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}
</style>`;
}

export interface BuildAiToolsControlCenterHtmlOptions {
	readonly cspSource: string;
	readonly snapshot: AiToolsControlCenterSnapshot;
	readonly nonce?: string;
}

/**
 * Generates the strict-CSP HTML shell for the AI Tools & MCP Control Center (`AD-7`).
 * All dynamic rows are constructed client-side via `document.createElement` and `textContent`.
 */
export function buildAiToolsControlCenterHtml(options: BuildAiToolsControlCenterHtmlOptions): string {
	const nonce = options.nonce ?? crypto.randomBytes(16).toString('base64');
	const csp = `default-src 'none'; style-src ${options.cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
	const initialJson = serializeSnapshotForScript(options.snapshot);

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<title>AI Tools &amp; MCP Control Center</title>
${buildControlCenterStyle(nonce)}
</head>
<body>
<div id="root" role="main" aria-label="AI Tools and MCP Control Center"></div>
<script id="tarot-control-center-data" type="application/json" nonce="${nonce}">${initialJson}</script>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const root = document.getElementById('root');

function el(tag, className, text) {
	const node = document.createElement(tag);
	if (className) {
		node.className = className;
	}
	if (text !== undefined) {
		node.textContent = String(text);
	}
	return node;
}

function formatBytes(bytes) {
	if (!Number.isFinite(bytes) || bytes <= 0) {
		return '0 B';
	}
	if (bytes < 1024) {
		return bytes + ' B';
	}
	if (bytes < 1024 * 1024) {
		return (bytes / 1024).toFixed(1) + ' KB';
	}
	return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

function formatDuration(ms) {
	if (!Number.isFinite(ms) || ms <= 0) {
		return '0 ms';
	}
	if (ms < 1000) {
		return Math.round(ms) + ' ms';
	}
	return (ms / 1000).toFixed(1) + ' s';
}

function makeKpi(label, value, sub) {
	const card = el('div', 'cc-kpi');
	card.appendChild(el('div', 'cc-kpi-label', label));
	card.appendChild(el('div', 'cc-kpi-value', value));
	if (sub) {
		card.appendChild(el('div', 'cc-kpi-sub', sub));
	}
	return card;
}

function render(snapshot) {
	const frag = document.createDocumentFragment();

	const header = el('header', 'cc-header');
	const titleWrap = el('div');
	titleWrap.appendChild(el('h1', 'cc-title', 'AI Tools & MCP Control Center'));
	titleWrap.appendChild(el('p', 'cc-subtitle', 'Local-only CLI health, version baselines, and opted-in MCP telemetry (0 external bytes).'));
	header.appendChild(titleWrap);

	const actions = el('div', 'cc-actions');
	const refreshBtn = el('button', 'secondary', 'Refresh');
	refreshBtn.type = 'button';
	refreshBtn.addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
	actions.appendChild(refreshBtn);

	const openMcpBtn = el('button', 'secondary', 'Open MCP Config');
	openMcpBtn.type = 'button';
	openMcpBtn.addEventListener('click', () => vscode.postMessage({ type: 'openMcpConfig' }));
	actions.appendChild(openMcpBtn);

	const purgeBtn = el('button', 'danger', 'Purge Expired Logs');
	purgeBtn.type = 'button';
	purgeBtn.addEventListener('click', () => vscode.postMessage({ type: 'purgeTelemetry' }));
	actions.appendChild(purgeBtn);
	header.appendChild(actions);
	frag.appendChild(header);

	if (snapshot.safeMode || !snapshot.trusted) {
		const reason = snapshot.safeMode
			? 'Tarot Safe Mode is active: workspace MCP discovery and config mutations are locked.'
			: 'Workspace is untrusted: workspace MCP servers and config mutations are locked.';
		frag.appendChild(el('div', 'cc-banner', reason));
	}

	if (Array.isArray(snapshot.mcpErrors) && snapshot.mcpErrors.length > 0) {
		frag.appendChild(el('div', 'cc-banner error', 'MCP config warnings: ' + snapshot.mcpErrors.join(' | ')));
	}

	const tel = snapshot.telemetry || {};
	const kpis = el('section', 'cc-kpis');
	kpis.setAttribute('aria-label', 'Local Telemetry Summary');
	kpis.appendChild(makeKpi('CLI Runs', String(tel.cliRuns || 0), 'Tokens: ' + String(tel.totalTokens || 0)));
	kpis.appendChild(makeKpi('MCP Calls (Opted-In)', String(tel.mcpCalls || 0), 'Duration: ' + formatDuration(tel.totalDurationMs || 0)));
	const outcomes = tel.byOutcome || {};
	kpis.appendChild(makeKpi(
		'Outcomes',
		String(outcomes.success || 0) + ' ok',
		String(outcomes.error || 0) + ' err · ' + String(outcomes.cancelled || 0) + ' cancelled',
	));
	kpis.appendChild(makeKpi(
		'Local Disk Usage',
		formatBytes(tel.totalBytes || 0),
		String(tel.filesCount || 0) + ' files · ' + String(tel.retentionDays || 14) + 'd / ' + formatBytes(tel.maxBytes || 0),
	));
	frag.appendChild(kpis);

	const cliHead = el('div', 'cc-section-head');
	cliHead.appendChild(el('h2', 'cc-section-title', 'Local AI CLIs'));
	const defaultWrap = el('div', 'cc-actions');
	const autoBtn = el('button', snapshot.defaultAgent === 'auto' ? 'pill-active' : 'secondary', 'Default: Auto');
	autoBtn.type = 'button';
	autoBtn.disabled = snapshot.defaultAgent === 'auto';
	autoBtn.addEventListener('click', () => vscode.postMessage({ type: 'setDefaultAgent', agentId: 'auto' }));
	defaultWrap.appendChild(autoBtn);
	cliHead.appendChild(defaultWrap);
	frag.appendChild(cliHead);

	const cliList = el('div', 'cc-list');
	const agents = Array.isArray(snapshot.agents) ? snapshot.agents : [];
	if (agents.length === 0) {
		const emptyCli = el('div', 'cc-empty');
		emptyCli.appendChild(el('span', '', 'No local AI CLIs detected yet.'));
		const detectBtn = el('button', '', 'Detect Local CLIs');
		detectBtn.type = 'button';
		detectBtn.addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
		emptyCli.appendChild(detectBtn);
		cliList.appendChild(emptyCli);
	} else {
		for (const agent of agents) {
			const card = el('article', 'cc-card');
			const main = el('div', 'cc-card-main');
			const titleRow = el('div', 'cc-card-title-row');
			titleRow.appendChild(el('span', 'cc-card-title', agent.displayName));
			titleRow.appendChild(el('span', 'cc-mono', agent.binary));

			const readinessLabel = agent.readiness === 'ready'
				? 'Ready'
				: agent.readiness === 'warning'
					? 'Outdated'
					: 'Missing';
			titleRow.appendChild(el('span', 'cc-badge ' + agent.readiness, readinessLabel));
			if (agent.isActive) {
				titleRow.appendChild(el('span', 'cc-badge active', 'Active'));
			}
			if (agent.isDefault) {
				titleRow.appendChild(el('span', 'cc-badge', 'Default'));
			}
			main.appendChild(titleRow);

			const meta = el('div', 'cc-meta');
			meta.appendChild(el('span', '', 'Version: ' + (agent.version || 'n/a')));
			meta.appendChild(el('span', '', 'Runs: ' + String(agent.runs || 0)));
			meta.appendChild(el('span', '', 'Errors: ' + String(agent.errors || 0)));
			meta.appendChild(el('span', '', 'Tokens: ' + String(agent.tokens || 0)));
			meta.appendChild(el('span', '', 'Time: ' + formatDuration(agent.durationMs || 0)));
			main.appendChild(meta);

			if (agent.versionWarning) {
				main.appendChild(el('div', 'cc-note', agent.versionWarning));
			} else if (!agent.available && (agent.installHint || agent.error)) {
				main.appendChild(el('div', 'cc-note', agent.installHint || agent.error));
			}
			card.appendChild(main);

			const controls = el('div', 'cc-card-controls');
			const setActiveBtn = el('button', agent.isActive ? 'pill-active' : '', agent.isActive ? 'Active' : 'Set Active');
			setActiveBtn.type = 'button';
			setActiveBtn.disabled = agent.isActive || !agent.available;
			setActiveBtn.addEventListener('click', () => vscode.postMessage({ type: 'setActiveAgent', agentId: agent.id }));
			controls.appendChild(setActiveBtn);

			if (agent.canSetDefault) {
				const setDefaultBtn = el('button', agent.isDefault ? 'pill-active' : 'secondary', agent.isDefault ? 'Default' : 'Set Default');
				setDefaultBtn.type = 'button';
				setDefaultBtn.disabled = agent.isDefault;
				setDefaultBtn.addEventListener('click', () => vscode.postMessage({ type: 'setDefaultAgent', agentId: agent.id }));
				controls.appendChild(setDefaultBtn);
			}
			card.appendChild(controls);

			cliList.appendChild(card);
		}
	}
	frag.appendChild(cliList);

	const mcpHead = el('div', 'cc-section-head');
	mcpHead.appendChild(el('h2', 'cc-section-title', 'MCP Servers & Opt-In Telemetry'));
	frag.appendChild(mcpHead);

	const mcpList = el('div', 'cc-list');
	const servers = Array.isArray(snapshot.mcpServers) ? snapshot.mcpServers : [];
	if (servers.length === 0) {
		const emptyMcp = el('div', 'cc-empty');
		emptyMcp.appendChild(el('span', '', 'No MCP servers configured for the current trust scope.'));
		const cfgBtn = el('button', 'secondary', 'Configure MCP Servers');
		cfgBtn.type = 'button';
		cfgBtn.addEventListener('click', () => vscode.postMessage({ type: 'openMcpConfig' }));
		emptyMcp.appendChild(cfgBtn);
		mcpList.appendChild(emptyMcp);
	} else {
		for (const server of servers) {
			const card = el('article', 'cc-card');
			const main = el('div', 'cc-card-main');
			const titleRow = el('div', 'cc-card-title-row');
			titleRow.appendChild(el('span', 'cc-card-title', server.name));
			titleRow.appendChild(el('span', 'cc-badge', server.scope));
			titleRow.appendChild(el('span', 'cc-badge', server.transportSubtype || server.transport));
			titleRow.appendChild(el('span', 'cc-badge ' + (server.enabled ? 'ready' : 'missing'), server.enabled ? 'Enabled' : 'Disabled'));
			main.appendChild(titleRow);

			const meta = el('div', 'cc-meta');
			if (server.targetSummary) {
				meta.appendChild(el('span', 'cc-mono', server.targetSummary));
			}
			meta.appendChild(el('span', '', 'Calls: ' + String(server.calls || 0)));
			meta.appendChild(el('span', '', 'Errors: ' + String(server.errors || 0)));
			meta.appendChild(el('span', '', 'Time: ' + formatDuration(server.durationMs || 0)));
			if (server.disabledToolsCount > 0) {
				meta.appendChild(el('span', '', 'Blocked tools: ' + String(server.disabledToolsCount)));
			}
			main.appendChild(meta);
			card.appendChild(main);

			const controls = el('div', 'cc-card-controls');
			const toggleLabel = el('label', 'cc-toggle');
			const checkbox = document.createElement('input');
			checkbox.type = 'checkbox';
			checkbox.checked = server.telemetryOptIn === true;
			checkbox.disabled = !server.canMutate;
			checkbox.setAttribute('aria-label', 'Opt-in local telemetry for ' + server.name);
			checkbox.addEventListener('change', () => {
				vscode.postMessage({
					type: 'toggleMcpTelemetryOptIn',
					serverName: server.name,
					telemetryOptIn: checkbox.checked,
				});
			});
			toggleLabel.appendChild(checkbox);
			toggleLabel.appendChild(el('span', '', server.canMutate ? 'Telemetry Opt-In' : 'Read-only / Locked'));
			controls.appendChild(toggleLabel);
			card.appendChild(controls);

			mcpList.appendChild(card);
		}
	}
	frag.appendChild(mcpList);

	root.replaceChildren(frag);
}

const initialEl = document.getElementById('tarot-control-center-data');
if (initialEl && initialEl.textContent) {
	try {
		render(JSON.parse(initialEl.textContent));
	} catch {
		root.textContent = 'Failed to parse initial Control Center state.';
	}
}

window.addEventListener('message', ev => {
	const msg = ev.data;
	if (msg && msg.type === 'render' && msg.snapshot) {
		render(msg.snapshot);
	}
});
</script>
</body>
</html>`;
}
