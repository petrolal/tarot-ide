/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { sanitizeSlug } from '../common/ids';
import { parseHookFile } from '../hooks/hookTypes';
import { isValidCronExpression } from '../schedule/cronParser';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface ValidatedHookGeneration {
	readonly ok: true;
	readonly jsonText: string;
	readonly hookName: string;
	readonly fileStem: string;
}

export interface ValidatedScheduleGeneration {
	readonly ok: true;
	readonly jsonText: string;
	readonly jobName: string;
	readonly fileStem: string;
}

export interface GenerationFailure {
	readonly ok: false;
	readonly errors: readonly string[];
}

/**
 * Builds the PT-BR prompt sent to the BYOA agent to generate a Tarot Hook v1 JSON file (AGENTS.md §2e).
 */
export function buildNlHookPrompt(description: string): string {
	return [
		'Gere APENAS um objeto JSON válido (sem explicações extras) seguindo o schema `v1` de Agent Hook do Tarot IDE para a descrição abaixo.',
		'',
		`**Descrição solicitada:** ${description.trim()}`,
		'',
		'Schema obrigatório:',
		'```json',
		'{',
		'  "version": "v1",',
		'  "hooks": [',
		'    {',
		'      "name": "Nome curto do hook",',
		'      "description": "Resumo objetivo",',
		'      "enabled": true,',
		'      "trigger": "PostFileSave",',
		'      "matcher": "\\\\.tsx?$",',
		'      "action": {',
		'        "type": "command",',
		'        "command": "pnpm run lint"',
		'      },',
		'      "timeout": 30',
		'    }',
		'  ]',
		'}',
		'```',
		'',
		'Triggers válidos: `PostFileCreate`, `PostFileSave`, `PostFileDelete`, `on:pre-commit`, `on:push`, `on:pull_request`, `PromptSubmit`, `Stop`, `SubagentStop`, `PreToolUse`, `PostToolUse`, `PermissionRequest`, `SessionStart`, `SessionEnd`, `PreCompaction`, `PostCompaction`, `PreTaskExecution`, `PostTaskExecution`.',
		'Para triggers Git/PR (`on:pre-commit`, `on:push`, `on:pull_request`), `matcher` (opcional) é testado contra o nome da branch, upstream ou caminhos de arquivos alterados, e prompts podem usar `{{branch}}`, `{{sha}}`, `{{files}}`, `{{remote}}` e `{{pr}}`.',
		'Para `action.type: "agent"`, forneça `"prompt"` (em PT-BR) em vez de `"command"`.',
		'Retorne somente o JSON.',
	].join('\n');
}

/**
 * Builds the PT-BR prompt sent to the BYOA agent to generate a Tarot Schedule JSON file (AGENTS.md §2e).
 */
export function buildNlSchedulePrompt(description: string): string {
	return [
		'Gere APENAS um objeto JSON válido (sem explicações extras) seguindo o schema de Scheduled Job do Tarot IDE para a descrição abaixo.',
		'',
		`**Descrição solicitada:** ${description.trim()}`,
		'',
		'Schema obrigatório:',
		'```json',
		'{',
		'  "name": "Nome curto do agendamento",',
		'  "description": "Resumo objetivo",',
		'  "enabled": true,',
		'  "cron": "0 9 * * 1-5",',
		'  "timeoutSec": 120,',
		'  "jitterSec": 0,',
		'  "excludeDates": [],',
		'  "action": {',
		'    "type": "command",',
		'    "command": "pnpm test"',
		'  }',
		'}',
		'```',
		'',
		'Regras:',
		'- `cron` deve ser uma expressão cron padrão de 5 campos (`minuto hora dia-do-mês mês dia-da-semana`).',
		'- Para `action.type: "agent"`, forneça `"prompt"` (em PT-BR) em vez de `"command"`.',
		'- Retorne somente o JSON.',
	].join('\n');
}

/**
 * Extracts and parses a JSON object from raw agent output (supporting fenced ```json blocks
 * or a standalone JSON object embedded in prose).
 */
export function extractJsonObjectFromOutput(
	rawOutput: string,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string } {
	const trimmed = (rawOutput || '').trim();
	if (!trimmed) {
		return { ok: false, error: 'Agent returned an empty response.' };
	}

	// 1. Prefer fenced ```json ... ``` or ``` ... ``` block
	const fencedMatch = /```(?:json)?\s*\n?([\s\S]*?)```/i.exec(trimmed);
	const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

	try {
		const parsed = JSON.parse(candidate);
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			return { ok: true, value: parsed };
		}
		return { ok: false, error: 'Generated JSON must be a top-level object.' };
	} catch {
		// 2. Fallback: find first '{' to last '}' in case the agent wrapped JSON in prose
		const firstBrace = trimmed.indexOf('{');
		const lastBrace = trimmed.lastIndexOf('}');
		if (firstBrace !== -1 && lastBrace > firstBrace) {
			try {
				const slice = trimmed.slice(firstBrace, lastBrace + 1);
				const parsed = JSON.parse(slice);
				if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
					return { ok: true, value: parsed };
				}
			} catch {
				// Fall through to error
			}
		}
		return { ok: false, error: 'Could not parse a valid JSON object from agent output.' };
	}
}

/**
 * Validates raw agent output against Tarot's Hook `v1` schema (`parseHookFile`) before writing to disk.
 */
export function validateGeneratedHookJson(
	rawOutput: string,
	virtualSourcePath = '.tarot/hooks/generated.json',
): ValidatedHookGeneration | GenerationFailure {
	const extracted = extractJsonObjectFromOutput(rawOutput);
	if (!extracted.ok) {
		return { ok: false, errors: [extracted.error] };
	}

	const parsed = parseHookFile(extracted.value, virtualSourcePath, 'workspace');
	if (parsed.errors.length > 0) {
		return { ok: false, errors: parsed.errors };
	}
	if (parsed.hooks.length === 0) {
		return { ok: false, errors: ['Generated hook JSON contains no valid hooks.'] };
	}

	const firstHook = parsed.hooks[0];
	const normalized = {
		version: 'v1' as const,
		hooks: parsed.hooks.map(h => ({
			name: h.name,
			...(h.description ? { description: h.description } : {}),
			enabled: h.enabled,
			trigger: h.trigger,
			...(h.matcher ? { matcher: h.matcher } : {}),
			action: h.action.type === 'command'
				? { type: 'command', command: h.action.command }
				: { type: 'agent', prompt: h.action.prompt },
			timeout: h.timeout,
		})),
	};

	const fileStem = sanitizeSlug(firstHook.name).slice(0, 40) || `hook-${Date.now()}`;
	return {
		ok: true,
		jsonText: JSON.stringify(normalized, null, 2) + '\n',
		hookName: firstHook.name,
		fileStem,
	};
}

/**
 * Validates raw agent output against Tarot's Scheduled Job schema (`isValidCronExpression` + action check)
 * before writing to disk.
 */
export function validateGeneratedScheduleJson(
	rawOutput: string,
): ValidatedScheduleGeneration | GenerationFailure {
	const extracted = extractJsonObjectFromOutput(rawOutput);
	if (!extracted.ok) {
		return { ok: false, errors: [extracted.error] };
	}

	const obj = extracted.value as Record<string, unknown>;
	const errors: string[] = [];

	const name = typeof obj.name === 'string' ? obj.name.trim() : '';
	if (!name) {
		errors.push('Schedule "name" must be a non-empty string.');
	}

	const cron = typeof obj.cron === 'string' ? obj.cron.trim() : '';
	if (!cron || !isValidCronExpression(cron)) {
		errors.push(`Invalid 5-field cron expression: "${cron || '(empty)'}".`);
	}

	const actionRaw = obj.action && typeof obj.action === 'object' && !Array.isArray(obj.action)
		? obj.action as Record<string, unknown>
		: undefined;
	if (!actionRaw) {
		errors.push('Schedule "action" object is required.');
	} else if (actionRaw.type === 'command') {
		if (typeof actionRaw.command !== 'string' || !actionRaw.command.trim()) {
			errors.push('Schedule command action requires a non-empty "command" string.');
		}
	} else if (actionRaw.type === 'agent') {
		if (typeof actionRaw.prompt !== 'string' || !actionRaw.prompt.trim()) {
			errors.push('Schedule agent action requires a non-empty "prompt" string.');
		}
	} else {
		errors.push('Schedule "action.type" must be either "command" or "agent".');
	}

	const excludeDates: string[] = [];
	if (Array.isArray(obj.excludeDates)) {
		for (const item of obj.excludeDates) {
			if (typeof item === 'string' && DATE_RE.test(item.trim())) {
				excludeDates.push(item.trim());
			}
		}
	}

	if (errors.length > 0) {
		return { ok: false, errors };
	}

	const timeoutRaw = typeof obj.timeoutSec === 'number' && Number.isFinite(obj.timeoutSec) ? obj.timeoutSec : 120;
	const timeoutSec = Math.max(5, Math.min(3600, Math.round(timeoutRaw)));
	const jitterRaw = typeof obj.jitterSec === 'number' && Number.isFinite(obj.jitterSec) ? obj.jitterSec : 0;
	const jitterSec = Math.max(0, Math.min(300, Math.round(jitterRaw)));

	const act = actionRaw!;
	const normalized = {
		name,
		...(typeof obj.description === 'string' && obj.description.trim() ? { description: obj.description.trim() } : {}),
		enabled: obj.enabled !== false,
		cron,
		...(typeof obj.timezone === 'string' && obj.timezone.trim() ? { timezone: obj.timezone.trim() } : {}),
		timeoutSec,
		jitterSec,
		excludeDates,
		action: act.type === 'command'
			? { type: 'command', command: String(act.command).trim() }
			: {
				type: 'agent',
				prompt: String(act.prompt).trim(),
				...(typeof act.agent === 'string' && act.agent.trim() ? { agent: act.agent.trim() } : {}),
			},
	};

	const fileStem = sanitizeSlug(name).slice(0, 40) || `schedule-${Date.now()}`;
	return {
		ok: true,
		jsonText: JSON.stringify(normalized, null, 2) + '\n',
		jobName: name,
		fileStem,
	};
}

/**
 * Validates and writes a generated Hook JSON file into `<workspaceRoot>/.tarot/hooks/<slug>.json`.
 * Never touches disk if validation fails.
 */
export async function writeValidatedHookFile(
	workspaceRoot: string,
	rawOutput: string,
): Promise<{ readonly ok: true; readonly filePath: string; readonly hookName: string } | GenerationFailure> {
	const validated = validateGeneratedHookJson(rawOutput);
	if (!validated.ok) {
		return validated;
	}

	const hooksDir = path.join(workspaceRoot, '.tarot', 'hooks');
	await fs.mkdir(hooksDir, { recursive: true });
	const filePath = path.resolve(hooksDir, `${validated.fileStem}.json`);
	const dirResolved = path.resolve(hooksDir);
	if (!filePath.startsWith(dirResolved + path.sep)) {
		return { ok: false, errors: ['Invalid hook destination path.'] };
	}

	await fs.writeFile(filePath, validated.jsonText, 'utf8');
	return { ok: true, filePath, hookName: validated.hookName };
}

/**
 * Validates and writes a generated Schedule JSON file into `<workspaceRoot>/.tarot/schedules/<slug>.json`.
 * Never touches disk if validation fails.
 */
export async function writeValidatedScheduleFile(
	workspaceRoot: string,
	rawOutput: string,
): Promise<{ readonly ok: true; readonly filePath: string; readonly jobName: string } | GenerationFailure> {
	const validated = validateGeneratedScheduleJson(rawOutput);
	if (!validated.ok) {
		return validated;
	}

	const schedulesDir = path.join(workspaceRoot, '.tarot', 'schedules');
	await fs.mkdir(schedulesDir, { recursive: true });
	const filePath = path.resolve(schedulesDir, `${validated.fileStem}.json`);
	const dirResolved = path.resolve(schedulesDir);
	if (!filePath.startsWith(dirResolved + path.sep)) {
		return { ok: false, errors: ['Invalid schedule destination path.'] };
	}

	await fs.writeFile(filePath, validated.jsonText, 'utf8');
	return { ok: true, filePath, jobName: validated.jobName };
}
