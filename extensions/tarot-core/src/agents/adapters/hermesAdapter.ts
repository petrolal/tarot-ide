/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { resolveBinaryPath, spawnStreaming } from '../processRunner';
import { buildEffectivePrompt } from '../promptBuilder';
import { AgentAdapter, AgentEvent, AgentRunRequest, AgentStatus } from '../types';
import { detectAdapterBinary } from './detectBinary';

/**
 * Builds deterministic CLI arguments for `hermes chat --oneshot -Q --format stream-json`.
 * Pure helper for unit testing.
 */
export function buildHermesArgs(
	request: Pick<AgentRunRequest, 'model' | 'effort' | 'mode' | 'autonomy'>,
	prompt: string,
): string[] {
	const args = ['chat', '--oneshot', '-Q', '--format', 'stream-json'];
	if (request.model && request.model !== 'auto') {
		args.push('-m', request.model);
	}
	if (request.effort && request.effort !== 'auto') {
		args.push('--reasoning', request.effort);
	}
	if (request.mode === 'plan') {
		args.push('--safe-mode');
	} else if (request.autonomy === 'approveForMe') {
		args.push('--yolo');
	}
	args.push('-q', prompt);
	return args;
}

/**
 * Parses a single STDOUT line from `hermes chat --format stream-json` into `AgentEvent`s.
 * Falls back to plain text when a line is not JSON.
 */
export function parseHermesStreamLine(rawLine: string): AgentEvent[] {
	const trimmed = rawLine.trim();
	if (!trimmed) {
		return [];
	}
	if (!trimmed.startsWith('{')) {
		return [{ type: 'text', content: rawLine }];
	}
	try {
		const parsed = JSON.parse(trimmed) as Record<string, unknown>;
		const eventType = typeof parsed.type === 'string' ? parsed.type : '';
		if (eventType === 'error') {
			const msg = typeof parsed.message === 'string'
				? parsed.message
				: typeof parsed.error === 'string'
					? parsed.error
					: trimmed;
			return [{ type: 'error', content: msg }];
		}
		if (eventType === 'tool_call' || eventType === 'tool_start') {
			const name = typeof parsed.name === 'string' ? parsed.name : 'tool';
			return [{ type: 'tool_start', toolName: name, content: typeof parsed.input === 'string' ? parsed.input : '' }];
		}
		if (eventType === 'tool_result' || eventType === 'tool_end') {
			const name = typeof parsed.name === 'string' ? parsed.name : 'tool';
			return [{ type: 'tool_end', toolName: name, content: typeof parsed.output === 'string' ? parsed.output : '' }];
		}
		const text = typeof parsed.delta === 'string'
			? parsed.delta
			: typeof parsed.content === 'string'
				? parsed.content
				: typeof parsed.text === 'string'
					? parsed.text
					: typeof parsed.response === 'string'
						? parsed.response
						: undefined;
		if (text) {
			return [{ type: 'text', content: text }];
		}
		return [];
	} catch {
		return [{ type: 'text', content: rawLine }];
	}
}

export class HermesAdapter implements AgentAdapter {
	readonly id = 'hermes' as const;
	readonly displayName = 'Hermes Agent';
	readonly binary = 'hermes';
	readonly installHint = 'Install Hermes Agent CLI (hermes) and ensure it is on PATH.';

	constructor(private readonly getConfiguredPath: () => string) { }

	async detect(): Promise<AgentStatus> {
		return detectAdapterBinary({
			id: this.id,
			displayName: this.displayName,
			binary: this.binary,
			installHint: this.installHint,
			configuredPath: this.getConfiguredPath(),
		});
	}

	async run(request: AgentRunRequest, onEvent: (event: AgentEvent) => void, token: vscode.CancellationToken): Promise<void> {
		const resolvedPath = await resolveBinaryPath(this.binary, this.getConfiguredPath());
		if (!resolvedPath) {
			onEvent({ type: 'error', content: vscode.l10n.t("Hermes Agent CLI ('hermes') not found on PATH.") });
			onEvent({ type: 'done' });
			return;
		}

		const prompt = buildEffectivePrompt(request);
		const args = buildHermesArgs(request, prompt);
		const stderrLines: string[] = [];

		onEvent({ type: 'status', content: vscode.l10n.t('Running Hermes Agent (hermes)...') });

		try {
			const exitCode = await spawnStreaming(resolvedPath, args, {
				cwd: request.cwd,
				timeoutMs: request.timeoutMs,
				token,
				onStdoutLine: line => {
					for (const ev of parseHermesStreamLine(line)) {
						onEvent(ev);
					}
				},
				onStderrLine: line => {
					const trimmed = line.trim();
					if (trimmed) {
						stderrLines.push(trimmed);
					}
				},
			});

			if (exitCode !== 0 && !token.isCancellationRequested) {
				onEvent({
					type: 'error',
					content: stderrLines.slice(-6).join('\n') || vscode.l10n.t('hermes exited with code {0}.', String(exitCode ?? 'unknown')),
				});
			}
		} catch (err) {
			onEvent({
				type: 'error',
				content: err instanceof Error ? err.message : String(err),
			});
		} finally {
			onEvent({ type: 'done' });
		}
	}
}
