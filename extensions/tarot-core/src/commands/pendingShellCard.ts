/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as cp from 'node:child_process';

export type PendingShellCommandStatus = 'pending' | 'running' | 'completed' | 'denied' | 'failed';

export interface PendingShellCommand {
	readonly id: string;
	readonly command: string;
	readonly reason?: string;
	status?: PendingShellCommandStatus;
	exitCode?: number | null;
	outputPreview?: string;
}

export interface ShellPolicyEvaluation {
	readonly effect: 'allow' | 'ask' | 'deny';
	readonly reason?: string;
}

export interface PendingShellExecutionOptions {
	readonly timeoutMs?: number;
	readonly maxOutputChars?: number;
	readonly confirmAsk?: (command: string, reason?: string) => Promise<boolean>;
}

export interface PendingShellExecutionResult {
	readonly status: 'completed' | 'denied' | 'failed';
	readonly exitCode: number | null;
	readonly stdout: string;
	readonly stderr: string;
	readonly truncated: boolean;
	readonly reason?: string;
}

const MAX_CARDS_PER_MESSAGE = 4;
const MAX_COMMAND_LENGTH = 500;
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_OUTPUT_CHARS = 12_000;

const SHELL_FENCE_RE = /```(?:bash|sh|zsh|shell|console|cmd|powershell|pwsh)\s*\r?\n([\s\S]*?)```/gi;
const EXPLICIT_MARKER_RE = /\[RUN_COMMAND:\s*([^\]]+)\]/g;
const INLINE_RUN_HINT_RE = /(?:run|execute|rode|rodar|execute o comando|rode o comando|permission(?:s)?\s+(?:denied|blocked|required)[^`\n]{0,60}|bloqueado[^`\n]{0,60})\s*[:\-–]?\s*`([^`\n]{2,240})`/gi;

function normalizeCandidateLine(raw: string): string {
	let line = raw.trim();
	// Strip common shell prompt prefixes (`$ `, `> `, `% `)
	if (/^[$>%]\s+/.test(line)) {
		line = line.replace(/^[$>%]\s+/, '').trim();
	}
	return line;
}

function isRunnableCommand(cmd: string): boolean {
	if (!cmd || cmd.length < 2 || cmd.length > MAX_COMMAND_LENGTH) {
		return false;
	}
	if (cmd.startsWith('#') || cmd.startsWith('//')) {
		return false;
	}
	// Reject multiline prose or obvious non-commands (e.g. JSON/HTML)
	if (cmd.startsWith('{') || cmd.startsWith('<') || cmd.startsWith('[')) {
		return false;
	}
	return true;
}

/**
 * Extracts runnable shell commands suggested by a headless agent in its assistant message
 * (fenced shell blocks, explicit `[RUN_COMMAND: ...]` markers, or inline run/permission hints).
 */
export function extractPendingShellCommands(assistantText: string): readonly PendingShellCommand[] {
	if (!assistantText || assistantText.trim().length === 0) {
		return [];
	}

	const seen = new Set<string>();
	const commands: PendingShellCommand[] = [];

	const addCommand = (raw: string, reason?: string) => {
		if (commands.length >= MAX_CARDS_PER_MESSAGE) {
			return;
		}
		const normalized = normalizeCandidateLine(raw);
		if (!isRunnableCommand(normalized) || seen.has(normalized)) {
			return;
		}
		seen.add(normalized);
		commands.push({
			id: `cmd-${commands.length + 1}`,
			command: normalized,
			reason,
			status: 'pending',
		});
	};

	// 1. Explicit [RUN_COMMAND: ...] markers
	for (const match of assistantText.matchAll(EXPLICIT_MARKER_RE)) {
		addCommand(match[1], 'Suggested by agent');
	}

	// 2. Fenced shell code blocks (```bash, ```sh, etc.)
	for (const match of assistantText.matchAll(SHELL_FENCE_RE)) {
		const block = match[1];
		const lines = block
			.split(/\r?\n/)
			.map(l => normalizeCandidateLine(l))
			.filter(l => l.length > 0 && !l.startsWith('#'));

		if (lines.length === 0) {
			continue;
		}
		// If the block is a short sequence of 1-3 lines, treat each line (or joined continuation) as a command
		if (lines.length <= 3) {
			for (const line of lines) {
				addCommand(line);
			}
		}
	}

	// 3. Inline run/permission-blocked hints when no fenced block already captured them
	for (const match of assistantText.matchAll(INLINE_RUN_HINT_RE)) {
		addCommand(match[1]);
	}

	return commands;
}

/**
 * Validates a pending shell command against the permissions policy and executes it safely
 * using `spawn(shellBin, shellArgs, { shell: false })`. Never executes `deny` commands.
 */
export async function executePendingShellCommand(
	command: string,
	cwd: string,
	evaluatePolicy: (cmd: string) => Promise<ShellPolicyEvaluation>,
	options?: PendingShellExecutionOptions,
): Promise<PendingShellExecutionResult> {
	const trimmed = command.trim();
	if (!trimmed) {
		return {
			status: 'denied',
			exitCode: null,
			stdout: '',
			stderr: '',
			truncated: false,
			reason: 'Empty command.',
		};
	}

	const evaluation = await evaluatePolicy(trimmed);
	if (evaluation.effect === 'deny') {
		return {
			status: 'denied',
			exitCode: null,
			stdout: '',
			stderr: '',
			truncated: false,
			reason: evaluation.reason ?? 'Blocked by permissions policy.',
		};
	}

	if (evaluation.effect === 'ask') {
		if (!options?.confirmAsk) {
			return {
				status: 'denied',
				exitCode: null,
				stdout: '',
				stderr: '',
				truncated: false,
				reason: evaluation.reason ?? 'Confirmation required by permissions policy.',
			};
		}
		const confirmed = await options.confirmAsk(trimmed, evaluation.reason);
		if (!confirmed) {
			return {
				status: 'denied',
				exitCode: null,
				stdout: '',
				stderr: '',
				truncated: false,
				reason: 'Cancelled by user.',
			};
		}
	}

	const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const maxOutputChars = options?.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS;

	return new Promise<PendingShellExecutionResult>(resolve => {
		const isWindows = process.platform === 'win32';
		const shellBin = isWindows ? (process.env.ComSpec || 'cmd.exe') : '/bin/sh';
		const shellArgs = isWindows ? ['/d', '/s', '/c', trimmed] : ['-c', trimmed];

		const child = cp.spawn(shellBin, shellArgs, {
			cwd,
			shell: false,
			stdio: ['ignore', 'pipe', 'pipe'],
			env: process.env,
		});

		let stdout = '';
		let stderr = '';
		let truncated = false;
		let settled = false;
		let timer: NodeJS.Timeout | undefined;

		const finish = (result: PendingShellExecutionResult) => {
			if (settled) {
				return;
			}
			settled = true;
			if (timer) {
				clearTimeout(timer);
			}
			resolve(result);
		};

		const appendCapped = (current: string, chunk: string): string => {
			const remaining = maxOutputChars - (stdout.length + stderr.length);
			if (remaining <= 0) {
				truncated = true;
				return current;
			}
			if (chunk.length > remaining) {
				truncated = true;
				return current + chunk.slice(0, remaining);
			}
			return current + chunk;
		};

		if (timeoutMs > 0) {
			timer = setTimeout(() => {
				try {
					child.kill('SIGTERM');
				} catch {
					// Already exited
				}
				finish({
					status: 'failed',
					exitCode: null,
					stdout: stdout.trimEnd(),
					stderr: (stderr.trimEnd() + '\nCommand timed out.').trim(),
					truncated,
					reason: 'Command timed out.',
				});
			}, timeoutMs);
		}

		child.stdout.on('data', (chunk: Buffer) => {
			stdout = appendCapped(stdout, chunk.toString('utf8'));
		});
		child.stderr.on('data', (chunk: Buffer) => {
			stderr = appendCapped(stderr, chunk.toString('utf8'));
		});

		child.on('error', err => {
			finish({
				status: 'failed',
				exitCode: null,
				stdout: stdout.trimEnd(),
				stderr: err.message,
				truncated,
				reason: err.message,
			});
		});

		child.on('close', exitCode => {
			finish({
				status: exitCode === 0 ? 'completed' : 'failed',
				exitCode,
				stdout: stdout.trimEnd(),
				stderr: stderr.trimEnd(),
				truncated,
			});
		});
	});
}

/**
 * Formats the execution output as a PT-BR follow-up prompt (AGENTS.md §2e) to feed back into
 * the next agent turn.
 */
export function buildShellOutputFollowUpPrompt(command: string, result: PendingShellExecutionResult): string {
	const lines: string[] = [
		`Executei o comando solicitado no workspace:`,
		'',
		'```bash',
		command,
		'```',
		'',
		`**Código de saída:** \`${result.exitCode ?? 'desconhecido'}\``,
	];

	if (result.stdout.length > 0) {
		lines.push('', '**stdout:**', '```', result.stdout, '```');
	}
	if (result.stderr.length > 0) {
		lines.push('', '**stderr:**', '```', result.stderr, '```');
	}
	if (result.stdout.length === 0 && result.stderr.length === 0) {
		lines.push('', '*(sem saída em stdout/stderr)*');
	}
	if (result.truncated) {
		lines.push('', '*(saída truncada por limite de tamanho)*');
	}

	lines.push('', 'Por favor, analise a saída acima e continue a tarefa.');
	return lines.join('\n');
}
