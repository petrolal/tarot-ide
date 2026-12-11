/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import { execSimple, resolveBinaryPath } from '../agents/processRunner';

/** Shared fixtures for the TD-42 adapter contract tests (claudeAdapter/agyAdapter/codexAdapter/acpAdapter.test.ts). */
export const FAKE_CLI_PATH = path.resolve(__dirname, '..', '..', 'src', 'test', 'fixtures', 'fake-cli.cjs');
export const FAKE_ACP_CLI_PATH = path.resolve(__dirname, '..', '..', 'src', 'test', 'fixtures', 'fake-acp-cli.cjs');

const FAKE_CLI_ENV_KEYS = [
	'TAROT_FAKE_CLI_ARGV_FILE',
	'TAROT_FAKE_CLI_STDIN_FILE',
	'TAROT_FAKE_CLI_STDOUT',
	'TAROT_FAKE_CLI_STDERR',
	'TAROT_FAKE_CLI_EXIT_CODE',
	'TAROT_FAKE_CLI_DELAY_MS',
] as const;

export interface FakeCliScenario {
	readonly stdoutLines?: readonly string[];
	readonly stderrLines?: readonly string[];
	readonly exitCode?: number;
	readonly delayMs?: number;
}

export interface FakeCliSession {
	readCapturedArgv(): string[];
	readCapturedStdin(): string;
	cleanup(): void;
}

/**
 * Points `fake-cli.cjs` at this scenario via env vars — `processRunner.ts::buildSafeEnv` spreads
 * `process.env` into every spawned child, so setting these here reaches the fake CLI subprocess
 * without any adapter changes. Each call gets its own temp argv-capture file; `cleanup()` restores
 * whatever the env vars held before (so sequential tests in one process don't leak into each other).
 */
export function setupFakeCliScenario(scenario: FakeCliScenario = {}): FakeCliSession {
	const id = `${process.pid}-${crypto.randomUUID()}`;
	const argvFile = path.join(os.tmpdir(), `tarot-fake-cli-argv-${id}.json`);
	const stdinFile = path.join(os.tmpdir(), `tarot-fake-cli-stdin-${id}.txt`);
	const previous = new Map<string, string | undefined>(FAKE_CLI_ENV_KEYS.map(key => [key, process.env[key]]));

	process.env.TAROT_FAKE_CLI_ARGV_FILE = argvFile;
	process.env.TAROT_FAKE_CLI_STDIN_FILE = stdinFile;
	process.env.TAROT_FAKE_CLI_STDOUT = JSON.stringify(scenario.stdoutLines ?? []);
	process.env.TAROT_FAKE_CLI_STDERR = JSON.stringify(scenario.stderrLines ?? []);
	process.env.TAROT_FAKE_CLI_EXIT_CODE = String(scenario.exitCode ?? 0);
	process.env.TAROT_FAKE_CLI_DELAY_MS = String(scenario.delayMs ?? 0);

	return {
		readCapturedArgv: () => JSON.parse(fs.readFileSync(argvFile, 'utf8')) as string[],
		readCapturedStdin: () => fs.readFileSync(stdinFile, 'utf8'),
		cleanup: () => {
			for (const [key, value] of previous) {
				if (value === undefined) {
					delete process.env[key];
				} else {
					process.env[key] = value;
				}
			}
			for (const file of [argvFile, stdinFile]) {
				try {
					fs.unlinkSync(file);
				} catch {
					// Best-effort: nothing to assert on temp-file cleanup.
				}
			}
		},
	};
}

export interface TestCancellationToken {
	readonly token: vscode.CancellationToken;
	cancel(): void;
}

/** Minimal `vscode.CancellationToken` stand-in — adapters only call `.isCancellationRequested` / `.onCancellationRequested`. */
export function makeTestCancellationToken(): TestCancellationToken {
	const listeners = new Set<() => void>();
	let cancelled = false;
	const token = {
		get isCancellationRequested() {
			return cancelled;
		},
		onCancellationRequested(listener: () => void) {
			listeners.add(listener);
			return { dispose: () => listeners.delete(listener) };
		},
	};
	return {
		token: token as unknown as vscode.CancellationToken,
		cancel: () => {
			cancelled = true;
			for (const listener of listeners) {
				listener();
			}
		},
	};
}

/**
 * Runs `fn` with `PATH` cleared, so `resolveBinaryPath`'s PATH/common-dir fallback cannot find a
 * dev machine's own `claude`/`agy`/`codex` install — without this, a "binary not found" test for
 * one of those 3 IDs would silently spawn the real CLI (and, for `claude`/`agy`, really call out)
 * since the adapters hardcode their own `binary` name and ignore any non-existent configured path.
 */
export async function withClearedPath<T>(fn: () => Promise<T>): Promise<T> {
	const previousPath = process.env.PATH;
	const previousDisableExtra = process.env.TAROT_DISABLE_EXTRA_BINARY_PATHS;
	delete process.env.PATH;
	process.env.TAROT_DISABLE_EXTRA_BINARY_PATHS = '1';
	try {
		return await fn();
	} finally {
		if (previousPath === undefined) {
			delete process.env.PATH;
		} else {
			process.env.PATH = previousPath;
		}
		if (previousDisableExtra === undefined) {
			delete process.env.TAROT_DISABLE_EXTRA_BINARY_PATHS;
		} else {
			process.env.TAROT_DISABLE_EXTRA_BINARY_PATHS = previousDisableExtra;
		}
	}
}

export interface RealCliFlagCheckResult {
	/** `false` means skip the assertion entirely — opted out, or the binary isn't on this machine. */
	readonly shouldRun: boolean;
	readonly skipReason?: string;
	readonly resolvedPath?: string;
	readonly missingFlags?: readonly string[];
}

/**
 * TD-42's `TAROT_REAL_CLI=1` mode: opt-in, no-side-effect check that every flag an adapter can
 * emit is still documented in the REAL installed CLI's own `--help` — catching an upstream flag
 * rename/removal without ever actually running a turn (no network call, no API spend, no file
 * writes). Off by default so `node --test` stays hermetic on machines without these CLIs installed.
 */
export async function checkRealCliFlags(
	binaryName: string,
	flags: readonly string[],
	helpArgs: readonly string[] = ['--help'],
): Promise<RealCliFlagCheckResult> {
	if (process.env.TAROT_REAL_CLI !== '1') {
		return { shouldRun: false, skipReason: 'set TAROT_REAL_CLI=1 to check flags against the real CLI' };
	}
	const resolvedPath = await resolveBinaryPath(binaryName);
	if (!resolvedPath) {
		return { shouldRun: false, skipReason: `'${binaryName}' not found on PATH` };
	}
	const helpResult = await execSimple(resolvedPath, [...helpArgs], 10_000);
	const helpText = `${helpResult.stdout}\n${helpResult.stderr}`;
	return {
		shouldRun: true,
		resolvedPath,
		missingFlags: flags.filter(flag => !helpText.includes(flag)),
	};
}
