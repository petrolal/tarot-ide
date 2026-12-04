/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { execSimple, resolveBinaryPath } from '../processRunner';
import { AgentId, AgentStatus } from '../types';

/**
 * "Versão mínima testada" per `docs/STABILITY_CHECKLIST.md` §3 (TD-42) — the last version of each
 * CLI whose flags were actually confirmed against its own `--help`/contract tests. Only `claude`
 * and `agy` have a baseline yet (the only 2 installed on any dev machine so far); `codex` and the
 * ACP clients stay unchecked here until someone fills their matrix row too.
 */
const KNOWN_MINIMUM_VERSIONS: Readonly<Partial<Record<AgentId, string>>> = {
	claude: '2.1.329',
	agy: '1.5.13',
};

function parseSemverTriplet(raw: string): readonly [number, number, number] | undefined {
	const match = raw.match(/(\d+)\.(\d+)\.(\d+)/);
	if (!match) {
		return undefined;
	}
	return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function isOlderVersion(current: readonly [number, number, number], minimum: readonly [number, number, number]): boolean {
	for (let i = 0; i < 3; i++) {
		if (current[i] !== minimum[i]) {
			return current[i] < minimum[i];
		}
	}
	return false;
}

/** Warns when a detected version is older than, or cannot be compared against, the matrix baseline. */
function computeVersionWarning(id: AgentId, displayName: string, rawVersion: string | undefined): string | undefined {
	const minimumVersion = KNOWN_MINIMUM_VERSIONS[id];
	if (!minimumVersion) {
		return undefined;
	}
	const minimum = parseSemverTriplet(minimumVersion);
	const current = rawVersion ? parseSemverTriplet(rawVersion) : undefined;
	if (!current || !minimum) {
		return `Could not parse a version number from '${rawVersion ?? ''}' to compare against the ${minimumVersion} baseline validated in STABILITY_CHECKLIST.md §3.`;
	}
	if (isOlderVersion(current, minimum)) {
		return `${displayName} ${rawVersion} is older than the ${minimumVersion} baseline validated in STABILITY_CHECKLIST.md §3 — flags may have changed upstream.`;
	}
	return undefined;
}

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
			versionWarning: res.exitCode === 0 ? computeVersionWarning(options.id, options.displayName, rawVersion) : undefined,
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
