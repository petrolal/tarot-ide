/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { PermissionScope } from '../permissions/permissionTypes';
import { evaluateShellCommand } from '../permissions/policyEngine';

export interface ShellGateEvaluation {
	readonly blocked: boolean;
	readonly effect: 'allow' | 'ask' | 'deny' | 'evaluate';
	readonly reason?: string;
}

/**
 * Builds the PT-BR prompt sent to the active BYOA agent to translate a natural-language
 * intent into a single safe shell command (AGENTS.md §2e, M6.6).
 */
export function buildNlToShellPrompt(
	intent: string,
	platform: NodeJS.Platform = process.platform,
	shellHint?: string,
): string {
	const osLabel = platform === 'win32' ? 'Windows' : platform === 'darwin' ? 'macOS' : 'Linux';
	const shellInfo = shellHint ? ` (${shellHint})` : '';
	return [
		`Traduza a intenção abaixo para UM único comando shell seguro compatível com ${osLabel}${shellInfo}.`,
		'',
		`**Intenção:** ${intent.trim()}`,
		'',
		'Regras:',
		'- Retorne APENAS o comando shell em uma única linha (sem explicações, sem prefixo `$`, sem comentários).',
		'- Prefira comandos portáveis, legíveis e não-destrutivos.',
		'- Se a intenção envolver remoção ou sobrescrita, use flags seguras/interativas quando aplicável.',
	].join('\n');
}

/**
 * Extracts a single executable shell command from raw agent output (stripping markdown fences,
 * comment lines, and accidental `$ ` / `> ` prompt prefixes).
 */
export function extractShellCommandFromOutput(rawOutput: string): string | undefined {
	const trimmed = (rawOutput || '').trim();
	if (!trimmed) {
		return undefined;
	}

	const fencedMatch = /```(?:bash|sh|zsh|shell|powershell|pwsh|cmd)?\s*\n?([\s\S]*?)```/i.exec(trimmed);
	const body = (fencedMatch ? fencedMatch[1] : trimmed).trim();
	if (!body) {
		return undefined;
	}

	const lines = body
		.split(/\r?\n/)
		.map(line => line.trim())
		.filter(line => line.length > 0 && !line.startsWith('#'));

	if (lines.length === 0) {
		return undefined;
	}

	const cleaned = lines[0]
		.replace(/^(?:\$|❯|>)\s+/, '')
		.replace(/^`([^`]+)`$/, '$1')
		.trim();

	return cleaned.length > 0 ? cleaned : undefined;
}

/**
 * Evaluates a generated shell command against Tarot's permission scopes before it can ever
 * be offered to or sent to a terminal (M6.6).
 */
export function evaluateGeneratedShellCommand(
	scopes: readonly PermissionScope[],
	command: string,
): ShellGateEvaluation {
	const result = evaluateShellCommand(scopes, command);
	return {
		blocked: result.decision.effect === 'deny',
		effect: result.decision.effect,
		reason: result.decision.reason,
	};
}
