/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { createClaudePermissionBridge } from '../claudePermissionPromptServer';
import { PermissionDecisionSource } from '../permissionBridge';
import { resolveBinaryPath, spawnStreaming } from '../processRunner';
import { detectAdapterBinary } from './detectBinary';
import { buildEffectivePrompt } from '../promptBuilder';
import { AgentAdapter, AgentEvent, AgentModelOption, AgentRunRequest, AgentStatus } from '../types';
import { parseClaudeStreamJsonLine } from './claudeStreamParser';

export class ClaudeCodeAdapter implements AgentAdapter {
	readonly id = 'claude' as const;
	readonly displayName = 'Claude Code';
	readonly binary = 'claude';
	readonly installHint = 'npm install -g @anthropic-ai/claude-code';

	/**
	 * Optional M7.3 dependency: when supplied, Supervised mode gets a real pre-write
	 * `--permission-prompt-tool` bridge instead of the `acceptEdits` + post-hoc review fallback
	 * (see `run()` below). `undefined` in the TD-42 contract tests and for any caller that hasn't
	 * wired a `PermissionDecisionSource` through — Supervised then behaves exactly as before.
	 */
	constructor(
		private readonly getConfiguredPath: () => string,
		private readonly permissionsService?: PermissionDecisionSource,
	) { }

	async detect(): Promise<AgentStatus> {
		return detectAdapterBinary({
			id: this.id,
			displayName: this.displayName,
			binary: this.binary,
			installHint: this.installHint,
			configuredPath: this.getConfiguredPath(),
		});
	}

	async listModels(): Promise<readonly AgentModelOption[]> {
		return [
			{ id: 'sonnet', label: 'Claude Sonnet' },
			{ id: 'opus', label: 'Claude Opus' },
			{ id: 'haiku', label: 'Claude Haiku' },
		];
	}

	async run(request: AgentRunRequest, onEvent: (event: AgentEvent) => void, token: vscode.CancellationToken): Promise<void> {
		const resolvedPath = await resolveBinaryPath(this.binary, this.getConfiguredPath());
		if (!resolvedPath) {
			onEvent({ type: 'error', content: vscode.l10n.t("Claude Code CLI ('claude') not found on PATH. Install with: {0}", this.installHint) });
			onEvent({ type: 'done' });
			return;
		}

		const prompt = buildEffectivePrompt(request);
		const args = ['-p', '--output-format', 'stream-json', '--verbose'];
		if (request.model && request.model !== 'auto') {
			args.push('--model', request.model);
		}
		if (request.effort && request.effort !== 'auto') {
			// `claude --help` lists --effort as (low, medium, high, xhigh, max) natively — no
			// downgrade needed (gap found in code review, 2026-11-22: this used to silently send
			// 'high' whenever the user picked 'xhigh' in the Reasoning Effort popover).
			args.push('--effort', request.effort);
		}
		// Without an explicit --permission-mode, `claude -p` runs in its own default ("manual"):
		// with no interactive terminal and no --permission-prompt-tool configured, every file edit
		// and non-read-only Bash command is denied outright — Accept File Changes/Approve For Me
		// were previously pure UI state with no effect on the actual CLI run (gap found in code
		// review, 2026-11-22; confirmed against `claude --help`'s own --permission-mode/
		// --permission-prompts documentation). `acceptEdits` also auto-approves a few Bash
		// commands beyond file edits (mkdir/touch/mv/cp/rm/rmdir/sed) — rm is explicitly denied
		// here since "accept file changes" should not silently extend to "accept file deletion".
		let permissionBridge: ReturnType<typeof createClaudePermissionBridge> | undefined;
		if (request.mode === 'plan') {
			args.push('--permission-mode', 'plan');
		} else if (request.autonomy === 'approveForMe') {
			args.push('--permission-mode', 'auto', '--permission-prompts', 'none');
		} else if (request.autonomy === 'supervised' && this.permissionsService) {
			// M7.3: a real pre-write, per-action pause-and-ask (what Kiro's own Supervised mode
			// does), via `--permission-mode default` + `--permission-prompt-tool` naming a local
			// MCP server's one tool — a real, documented claude CLI flag (confirmed against
			// code.claude.com/docs/en/cli-reference, 2026-12-04), not a guess — see
			// `claudePermissionPromptServer.ts` for the bridge and its residual-verification
			// caveat. If starting the bridge itself throws for any reason, fall back to the
			// previous acceptEdits + post-hoc-review behavior rather than failing the whole turn
			// over an approval-plumbing error.
			try {
				permissionBridge = createClaudePermissionBridge(this.permissionsService, message => {
					onEvent({ type: 'status', content: vscode.l10n.t('[Permission bridge] {0}', message) });
				});
				args.push(
					'--permission-mode', 'default',
					'--mcp-config', permissionBridge.mcpConfigPath,
					'--permission-prompt-tool', permissionBridge.permissionPromptToolName,
				);
			} catch (err) {
				permissionBridge = undefined;
				onEvent({ type: 'status', content: vscode.l10n.t('Could not start the permission-prompt bridge ({0}); falling back to Accept File Changes behavior for this turn.', err instanceof Error ? err.message : String(err)) });
				args.push('--permission-mode', 'acceptEdits', '--disallowedTools', 'Bash(rm *)');
			}
		} else {
			// Accept File Changes (and Supervised when no permission bridge dependency was wired
			// in, e.g. the TD-42 contract tests): apply edits via acceptEdits. Tarot's own
			// post-hoc fs_write approval gate (reviewFileWritesForTurn) is what actually reviews
			// here — it shows a real Keep/Revert card for every file in Supervised, vs. only for
			// explicit policy rules in Accept File Changes. `rm` is explicitly denied since
			// "accept file changes" should not silently extend to "accept file deletion".
			args.push('--permission-mode', 'acceptEdits', '--disallowedTools', 'Bash(rm *)');
		}
		if (request.disallowedMcpTools && request.disallowedMcpTools.length > 0) {
			// KI-16: Enforce MCP `disabledTools` directly in Claude CLI regardless of autonomy mode.
			for (const mcpTool of request.disallowedMcpTools) {
				args.push('--disallowedTools', mcpTool);
			}
		}
		let emittedText = false;
		const stderrLines: string[] = [];
		const pendingToolUses = new Map<string, string>();

		onEvent({ type: 'status', content: vscode.l10n.t('Running Claude Code...') });

		try {
			const exitCode = await spawnStreaming(resolvedPath, args, {
				cwd: request.cwd,
				timeoutMs: request.timeoutMs,
				token,
				stdinText: prompt,
				onStdoutLine: line => {
					const trimmed = line.trim();
					if (!trimmed) {
						return;
					}
					if (parseClaudeStreamJsonLine(trimmed, onEvent, pendingToolUses, emittedText)) {
						emittedText = true;
						return;
					}
					if (!trimmed.startsWith('{')) {
						emittedText = true;
						onEvent({ type: 'text', content: `${line}\n` });
					}
				},
				onStderrLine: line => {
					if (line.trim()) {
						stderrLines.push(line);
					}
				},
			});

			if (token.isCancellationRequested) {
				onEvent({ type: 'status', content: vscode.l10n.t('Execution cancelled.') });
			} else if (exitCode !== 0 && !emittedText) {
				onEvent({
					type: 'error',
					content: stderrLines.join('\n') || vscode.l10n.t('Claude Code exited with code {0}.', exitCode ?? vscode.l10n.t('unknown')),
				});
			}
		} catch (err) {
			onEvent({ type: 'error', content: err instanceof Error ? err.message : String(err) });
		} finally {
			permissionBridge?.dispose();
			onEvent({ type: 'done' });
		}
	}
}
