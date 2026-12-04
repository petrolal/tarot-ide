/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { CURATED_POWERS_CATALOG, PowerScope, TarotPowersService } from './powersService';
import { SkillScope, TarotSkillsService } from '../skills/skillsService';

export interface PowerSkillDoctorEntry {
	readonly kind: 'power' | 'skill';
	readonly scope: PowerScope | SkillScope;
	readonly id: string;
	readonly status: 'ok' | 'warning' | 'error';
	readonly detail: string;
}

export interface PowerSkillDoctorReport {
	readonly entries: readonly PowerSkillDoctorEntry[];
	/** Problems in `CURATED_POWERS_CATALOG` itself — a regression here affects every user, not just one install. */
	readonly curatedCatalogIssues: readonly string[];
}

async function listSubdirectories(dirPath: string): Promise<string[]> {
	try {
		const entries = await fs.readdir(dirPath, { withFileTypes: true });
		return entries.filter(e => e.isDirectory()).map(e => e.name).sort();
	} catch {
		return [];
	}
}

/**
 * M7.4 — "Skill/Power doctor" (docs/STABILITY_CHECKLIST.md §5): `discover()` on both
 * `powersService.ts` and `skillsService.ts` silently **skips** any directory whose manifest is
 * missing or fails to parse (and a `POWER.md`/`SKILL.md` with malformed YAML frontmatter still
 * "parses" — `parsePowerMarkdown`/`parseSkillMarkdown` never throw — just with an empty
 * name/description that silently won't match anything). Neither gap was ever surfaced to the
 * user. This walks the raw directories again, in parallel with the real parser, and reports
 * every manifest's actual status.
 */
export async function validatePowersAndSkills(
	powersService: TarotPowersService,
	skillsService: TarotSkillsService,
	workspaceRoot: string | undefined,
	trusted: boolean,
): Promise<PowerSkillDoctorReport> {
	const entries: PowerSkillDoctorEntry[] = [];

	const powerDirs: Array<{ root: string; scope: PowerScope }> = [{ root: powersService.getGlobalPowersDir(), scope: 'global' }];
	if (workspaceRoot && trusted) {
		powerDirs.push({ root: powersService.getWorkspacePowersDir(workspaceRoot), scope: 'workspace' });
	}
	for (const { root, scope } of powerDirs) {
		for (const id of await listSubdirectories(root)) {
			const powerDir = path.join(root, id);
			const def = await powersService.readSinglePower(powerDir, id, scope);
			if (!def) {
				entries.push({ kind: 'power', scope, id, status: 'error', detail: 'Sem plugin.json/POWER.md válido, ou nenhum dos dois encontrado.' });
				continue;
			}
			if (!def.manifest.name.trim() || !def.manifest.description.trim()) {
				entries.push({ kind: 'power', scope, id, status: 'warning', detail: 'name/description vazios — o frontmatter/JSON provavelmente não tem o formato esperado.' });
				continue;
			}
			const mcpPath = path.join(powerDir, 'mcp.json');
			const mcpRaw = await fs.readFile(mcpPath, 'utf8').catch(() => undefined);
			if (mcpRaw !== undefined) {
				try {
					JSON.parse(mcpRaw);
				} catch {
					entries.push({ kind: 'power', scope, id, status: 'warning', detail: 'mcp.json presente mas não é um JSON válido — ignorado silenciosamente até agora.' });
					continue;
				}
			}
			entries.push({ kind: 'power', scope, id, status: 'ok', detail: `${def.skills.length} skill(s), ${def.mcpServers.length} servidor(es) MCP.` });
		}
	}

	const skillDirs: Array<{ root: string; scope: SkillScope }> = [{ root: skillsService.getGlobalSkillsDir(), scope: 'global' }];
	if (workspaceRoot && trusted) {
		skillDirs.push({ root: skillsService.getWorkspaceSkillsDir(workspaceRoot), scope: 'workspace' });
	}
	for (const { root, scope } of skillDirs) {
		for (const id of await listSubdirectories(root)) {
			const skillFile = path.join(root, id, 'SKILL.md');
			const raw = await fs.readFile(skillFile, 'utf8').catch(() => undefined);
			if (raw === undefined) {
				entries.push({ kind: 'skill', scope, id, status: 'error', detail: 'SKILL.md não encontrado neste diretório.' });
				continue;
			}
			const [found] = await skillsService.readSkillsDir(root, scope).then(all => all.filter(s => s.id === id));
			if (!found || !found.name.trim() || !found.description.trim()) {
				entries.push({ kind: 'skill', scope, id, status: 'warning', detail: 'name/description vazios — o frontmatter do SKILL.md provavelmente não tem o formato esperado.' });
				continue;
			}
			entries.push({ kind: 'skill', scope, id, status: 'ok', detail: found.description });
		}
	}

	const curatedCatalogIssues: string[] = [];
	const seenIds = new Set<string>();
	for (const template of CURATED_POWERS_CATALOG) {
		if (seenIds.has(template.id)) {
			curatedCatalogIssues.push(`id duplicado no catálogo curado: "${template.id}".`);
		}
		seenIds.add(template.id);
		for (const [field, value] of Object.entries(template)) {
			if (typeof value === 'string' && !value.trim()) {
				curatedCatalogIssues.push(`"${template.id}": campo "${field}" vazio.`);
			}
		}
		if (template.keywords.length === 0) {
			curatedCatalogIssues.push(`"${template.id}": nenhuma keyword declarada (nunca ativaria por match de prompt).`);
		}
	}

	return { entries, curatedCatalogIssues };
}

function statusEmoji(status: PowerSkillDoctorEntry['status']): string {
	return status === 'ok' ? '✅' : status === 'warning' ? '⚠️' : '❌';
}

/** Pure Markdown formatter for `PowerSkillDoctorReport` — unit-testable without touching the filesystem. */
export function formatPowersSkillsDoctorReport(report: PowerSkillDoctorReport, catalogSize: number): string {
	const lines: string[] = [
		'# Tarot IDE — Power/Skill Doctor',
		'',
		`Catálogo curado offline: **${catalogSize}** Powers.`,
		'',
	];

	if (report.curatedCatalogIssues.length > 0) {
		lines.push('## ❌ Problemas no catálogo curado (afeta todo usuário, não só este workspace)', '');
		for (const issue of report.curatedCatalogIssues) {
			lines.push(`- ${issue}`);
		}
		lines.push('');
	} else {
		lines.push('## ✅ Catálogo curado — sem problemas encontrados', '');
	}

	const powers = report.entries.filter(e => e.kind === 'power');
	const skills = report.entries.filter(e => e.kind === 'skill');

	lines.push('## Powers instalados', '');
	if (powers.length === 0) {
		lines.push('_Nenhum Power instalado (global ou workspace)._', '');
	} else {
		for (const p of powers) {
			lines.push(`- ${statusEmoji(p.status)} **${p.id}** (${p.scope}) — ${p.detail}`);
		}
		lines.push('');
	}

	lines.push('## Skills instalados', '');
	if (skills.length === 0) {
		lines.push('_Nenhum Skill instalado (global ou workspace)._', '');
	} else {
		for (const s of skills) {
			lines.push(`- ${statusEmoji(s.status)} **${s.id}** (${s.scope}) — ${s.detail}`);
		}
		lines.push('');
	}

	const errorCount = report.entries.filter(e => e.status === 'error').length + report.curatedCatalogIssues.length;
	const warningCount = report.entries.filter(e => e.status === 'warning').length;
	lines.push('---', '', `**Resumo**: ${errorCount} erro(s), ${warningCount} aviso(s).`);

	return lines.join('\n');
}
