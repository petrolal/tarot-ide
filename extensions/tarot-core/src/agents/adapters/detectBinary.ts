/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { execSimple, resolveBinaryPath } from '../processRunner';
import { AgentId, AgentStatus } from '../types';

export interface DetectAdapterBinaryOptions {
	readonly id: AgentId;
	readonly displayName: string;
	readonly binary: string;
	readonly installHint: string;
	readonly configuredPath?: string;
	readonly versionArgs?: readonly string[];
	readonly formatVersion?: (rawVersion: string | undefined) => string;
}

export interface DetectBinaryDeps {
	readonly resolvePath?: typeof resolveBinaryPath;
	readonly execVersion?: (binary: string, args: readonly string[]) => Promise<{ stdout: string; stderr: string; exitCode: number }>;
}

/**
 * Shared binary & version detection routine used across all BYOA CLI/ACP adapters.
 */
export async function detectAdapterBinary(
	options: DetectAdapterBinaryOptions,
	deps: DetectBinaryDeps = {},
): Promise<AgentStatus> {
	const resolvePath = deps.resolvePath ?? resolveBinaryPath;
	const execVersion = deps.execVersion ?? ((bin, args) => execSimple(bin, args));
	const resolvedPath = await resolvePath(options.binary, options.configuredPath);
	if (!resolvedPath) {
		return {
			id: options.id,
			displayName: options.displayName,
			binary: options.binary,
			available: false,
			installHint: options.installHint,
		};
	}

	const versionArgs = options.versionArgs ?? ['--version'];
	const formatVersion = options.formatVersion ?? (v => v || 'installed');

	try {
		const res = await execVersion(resolvedPath, versionArgs);
		const rawVersion = (res.stdout || res.stderr).split('\n')[0]?.trim();
		return {
			id: options.id,
			displayName: options.displayName,
			binary: options.binary,
			available: res.exitCode === 0,
			resolvedPath,
			version: formatVersion(rawVersion),
			installHint: options.installHint,
			error: res.exitCode !== 0 ? (res.stderr || `Exited with code ${res.exitCode}`) : undefined,
		};
	} catch (err) {
		return {
			id: options.id,
			displayName: options.displayName,
			binary: options.binary,
			available: false,
			resolvedPath,
			installHint: options.installHint,
			error: err instanceof Error ? err.message : String(err),
		};
	}
}
