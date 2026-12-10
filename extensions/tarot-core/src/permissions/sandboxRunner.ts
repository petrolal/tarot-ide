/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs';
import * as path from 'node:path';

export type SandboxFsMode = 'workspace-write' | 'read-only';
export type SandboxNetworkMode = 'none' | 'host';

export interface LinuxSandboxConfig {
	readonly enabled: boolean;
	readonly required: boolean;
	readonly fsMode: SandboxFsMode;
	readonly networkMode: SandboxNetworkMode;
}

export const DEFAULT_LINUX_SANDBOX_CONFIG: LinuxSandboxConfig = {
	enabled: false,
	required: false,
	fsMode: 'workspace-write',
	networkMode: 'none',
};

let sandboxConfigMirror: LinuxSandboxConfig = { ...DEFAULT_LINUX_SANDBOX_CONFIG };

/** Updates the pure process-wide mirror of `tarot.sandbox.*` settings. */
export function setLinuxSandboxConfig(config: Partial<LinuxSandboxConfig> | undefined): void {
	sandboxConfigMirror = {
		enabled: config?.enabled === true,
		required: config?.required === true,
		fsMode: config?.fsMode === 'read-only' ? 'read-only' : 'workspace-write',
		networkMode: config?.networkMode === 'host' ? 'host' : 'none',
	};
}

export function getLinuxSandboxConfig(): LinuxSandboxConfig {
	return sandboxConfigMirror;
}

const COMMON_BWRAP_PATHS = ['/usr/bin/bwrap', '/bin/bwrap', '/usr/local/bin/bwrap'];

/** Resolves `bwrap` synchronously from `PATH` or standard Linux locations. */
export function resolveBwrapPath(env: NodeJS.ProcessEnv = process.env): string | undefined {
	const pathEntries = (env.PATH ?? '').split(path.delimiter).filter(Boolean);
	for (const dir of [...pathEntries, ...COMMON_BWRAP_PATHS.map(p => path.dirname(p))]) {
		const candidate = path.join(dir, 'bwrap');
		try {
			fs.accessSync(candidate, fs.constants.X_OK);
			return candidate;
		} catch {
			// continue searching
		}
	}
	return undefined;
}

export interface SandboxWrapOptions {
	readonly cwd: string;
	readonly config?: LinuxSandboxConfig;
	/** Optional policy override from `sandbox_network` capability: `false` always forces `--unshare-net`. */
	readonly allowNetwork?: boolean;
	/** Optional platform override for pure unit tests. */
	readonly platform?: NodeJS.Platform;
	/** Optional resolved `bwrap` path override for pure unit tests (`null` simulates missing binary). */
	readonly bwrapPath?: string | null;
}

export type SandboxWrapResult =
	| {
		readonly blocked: false;
		readonly wrapped: boolean;
		readonly bin: string;
		readonly args: readonly string[];
		readonly warning?: string;
	}
	| {
		readonly blocked: true;
		readonly reason: string;
	};

/**
 * KI-19 — Wraps a child process invocation (`bin`, `args`) inside Linux Bubblewrap (`bwrap`)
 * with `{ shell: false }` when `tarot.sandbox.enabled` is active.
 *
 * Isolates hooks, workflow watch handlers, and `stdio` MCP servers without ever touching
 * the user's BYOA AI CLIs (`claude`, `codex`, `agy`).
 */
export function buildBwrapSpawnSpec(
	bin: string,
	args: readonly string[],
	options: SandboxWrapOptions,
): SandboxWrapResult {
	const cfg = options.config ?? sandboxConfigMirror;
	if (!cfg.enabled) {
		return { blocked: false, wrapped: false, bin, args };
	}

	const platform = options.platform ?? process.platform;
	if (platform !== 'linux') {
		if (cfg.required) {
			return {
				blocked: true,
				reason: `OS sandbox is required (tarot.sandbox.required), but Bubblewrap is only supported on Linux (current platform: ${platform}).`,
			};
		}
		return {
			blocked: false,
			wrapped: false,
			bin,
			args,
			warning: `Linux Bubblewrap sandbox is unavailable on ${platform}; running unsandboxed.`,
		};
	}

	const bwrapBin = options.bwrapPath === null
		? undefined
		: (options.bwrapPath ?? resolveBwrapPath());
	if (!bwrapBin) {
		if (cfg.required) {
			return {
				blocked: true,
				reason: 'OS sandbox is required (tarot.sandbox.required), but "bwrap" (Bubblewrap) was not found on PATH.',
			};
		}
		return {
			blocked: false,
			wrapped: false,
			bin,
			args,
			warning: 'Bubblewrap (bwrap) not found on PATH; running command unsandboxed.',
		};
	}

	const cwdAbs = path.resolve(options.cwd);
	const effectiveNetwork: SandboxNetworkMode = options.allowNetwork === false ? 'none' : cfg.networkMode;

	const bwrapArgs: string[] = [
		'--die-with-parent',
		'--new-session',
		'--ro-bind', '/', '/',
		'--dev', '/dev',
		'--proc', '/proc',
		'--tmpfs', '/tmp',
	];

	if (cfg.fsMode === 'workspace-write') {
		bwrapArgs.push('--bind', cwdAbs, cwdAbs);
	} else {
		bwrapArgs.push('--ro-bind', cwdAbs, cwdAbs);
	}

	if (effectiveNetwork === 'none') {
		bwrapArgs.push('--unshare-net');
	}

	bwrapArgs.push('--chdir', cwdAbs, '--', bin, ...args);

	return {
		blocked: false,
		wrapped: true,
		bin: bwrapBin,
		args: bwrapArgs,
	};
}
