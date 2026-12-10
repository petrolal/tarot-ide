/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as cp from 'node:child_process';
import { buildBwrapSpawnSpec } from '../permissions/sandboxRunner';

export interface HookRunContext {
	readonly hook_event_name: string;
	readonly cwd: string;
	readonly session_id?: string;
	readonly file_path?: string;
	readonly tool_name?: string;
	readonly user_prompt?: string;
	/** Git / PR automation metadata populated for `on:pre-commit`, `on:push` and `on:pull_request` (M6.26). */
	readonly git_branch?: string;
	readonly git_remote?: string;
	readonly git_head_sha?: string;
	readonly git_changed_files?: readonly string[];
	readonly pr_number?: number;
	readonly pr_base_branch?: string;
	/** Extra trigger-specific fields (e.g. Spec task info) merged into the STDIN JSON verbatim. */
	readonly extra?: Readonly<Record<string, unknown>>;
}

export type HookCommandOutcome =
	| { readonly kind: 'ok'; readonly stdout: string }
	| { readonly kind: 'block'; readonly stderr: string }
	| { readonly kind: 'warn'; readonly stderr: string; readonly exitCode: number | null }
	| { readonly kind: 'timeout' };

/**
 * Runs one hook `command` action: the context (`hook_event_name`, `cwd`, session/file/tool info)
 * is piped as JSON on STDIN, following the exit-code contract from `AGENTS.md`/`MIGRATION_PLAN.md`:
 * `exit 0` → stdout feeds the agent's context, `exit 2` → blocks (PreToolUse/PromptSubmit) or
 * cancels (PreCompaction), any other code → a warning. The command runs through the platform
 * shell (`sh -c` / `cmd.exe /c`) rather than Node's shell-true spawn option, since hook authors
 * write ordinary shell one-liners (pipes, env vars) — this is distinct from, and does not relax,
 * the `spawn(bin, args, { shell: false })` rule for the BYOA agent CLIs themselves (AGENTS.md §2d).
 */
const MAX_HOOK_BUFFER_BYTES = 2 * 1024 * 1024;

function appendCapped(current: string, chunk: string): string {
	if (current.length >= MAX_HOOK_BUFFER_BYTES) {
		return current;
	}
	return current.length + chunk.length > MAX_HOOK_BUFFER_BYTES
		? current + chunk.slice(0, MAX_HOOK_BUFFER_BYTES - current.length)
		: current + chunk;
}

function killProcessTree(child: cp.ChildProcess, signal: NodeJS.Signals, isWindows: boolean): void {
	try {
		if (!isWindows && child.pid) {
			process.kill(-child.pid, signal);
		} else {
			child.kill(signal);
		}
	} catch {
		try { child.kill(signal); } catch { /* Already exited */ }
	}
}

function shellQuotePath(filePath: string, isWindows: boolean): string {
	if (isWindows) {
		return `"${filePath.replace(/"/g, '\\"')}"`;
	}
	return `'${filePath.replace(/'/g, `'\\''`)}'`;
}

/**
 * KI-07 — Safely expands Kiro/Tarot file template tokens (`{{file}}` and `{{filePath}}`) inside a
 * hook shell command using shell-quoted functional replacers to prevent metacharacter injection.
 */
export function expandHookCommandTemplate(
	command: string,
	context: Pick<HookRunContext, 'file_path'>,
	isWindows = process.platform === 'win32',
): string {
	if (!context.file_path || !/\{\{(?:file|filePath)\}\}/.test(command)) {
		return command;
	}
	const quoted = shellQuotePath(context.file_path, isWindows);
	return command.replace(/["']?\{\{(?:file|filePath)\}\}["']?/g, () => quoted);
}

export function runHookCommand(command: string, context: HookRunContext, timeoutSeconds: number): Promise<HookCommandOutcome> {
	return new Promise(resolve => {
		const isWindows = process.platform === 'win32';
		const expandedCommand = expandHookCommandTemplate(command, context, isWindows);
		const shellBin = isWindows ? (process.env.ComSpec || 'cmd.exe') : '/bin/sh';
		const shellArgs = isWindows ? ['/d', '/s', '/c', expandedCommand] : ['-c', expandedCommand];
		const wrapped = buildBwrapSpawnSpec(shellBin, shellArgs, { cwd: context.cwd });
		if (wrapped.blocked) {
			resolve({ kind: 'block', stderr: wrapped.reason });
			return;
		}

		const child = cp.spawn(wrapped.bin, [...wrapped.args], {
			cwd: context.cwd,
			shell: false,
			detached: !isWindows,
			stdio: ['pipe', 'pipe', 'pipe'],
			env: process.env,
		});

		let stdout = '';
		let stderr = '';
		let settled = false;
		let timer: NodeJS.Timeout | undefined;
		let killTimer: NodeJS.Timeout | undefined;

		const clearKillTimer = () => {
			if (killTimer) {
				clearTimeout(killTimer);
				killTimer = undefined;
			}
		};

		const finish = (outcome: HookCommandOutcome) => {
			if (settled) {
				return;
			}
			settled = true;
			if (timer) {
				clearTimeout(timer);
				timer = undefined;
			}
			resolve(outcome);
		};

		if (timeoutSeconds > 0) {
			timer = setTimeout(() => {
				killProcessTree(child, 'SIGTERM', isWindows);
				killTimer = setTimeout(() => killProcessTree(child, 'SIGKILL', isWindows), 2500);
				killTimer.unref?.();
				finish({ kind: 'timeout' });
			}, timeoutSeconds * 1000);
		}

		child.stdout.on('data', (chunk: Buffer) => { stdout = appendCapped(stdout, chunk.toString('utf8')); });
		child.stderr.on('data', (chunk: Buffer) => { stderr = appendCapped(stderr, chunk.toString('utf8')); });

		child.on('error', err => {
			clearKillTimer();
			finish({ kind: 'warn', stderr: err.message, exitCode: null });
		});

		child.on('close', exitCode => {
			clearKillTimer();
			if (exitCode === 0) {
				finish({ kind: 'ok', stdout: stdout.trim() });
			} else if (exitCode === 2) {
				finish({ kind: 'block', stderr: stderr.trim() });
			} else {
				finish({ kind: 'warn', stderr: stderr.trim(), exitCode });
			}
		});

		// A fast command (e.g. `echo ok` or `exit 1`) can exit before reading STDIN, causing an
		// async EPIPE error event on `child.stdin` that `try/catch` around `.write()` cannot catch.
		child.stdin.on('error', () => { /* ignore EPIPE if process exited early */ });
		try {
			const { extra, ...rest } = context;
			child.stdin.write(JSON.stringify({ ...rest, ...extra }), 'utf8');
			child.stdin.end();
		} catch {
			// Process may have already exited
		}
	});
}
