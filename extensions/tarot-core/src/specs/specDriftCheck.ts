/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isPathInsideRoot } from '../checkpoints/pathGuard';
import { parseTasksMarkdown } from './taskParser';

export interface SpecRequirementEntry {
	readonly id: string;
	readonly text: string;
}

export interface RequirementCoverageItem {
	readonly id: string;
	readonly text: string;
	readonly status: 'covered' | 'pending-task' | 'unmapped';
	readonly taskLabels: readonly string[];
}

export interface DesignFileCheck {
	readonly relativePath: string;
	readonly exists: boolean;
}

export type DriftSeverity = 'aligned' | 'minor-drift' | 'major-drift';

export interface SpecDriftReport {
	readonly specSlug: string;
	readonly specDir: string;
	readonly checkedAt: string;
	readonly hasRequirementsFile: boolean;
	readonly hasDesignFile: boolean;
	readonly hasTasksFile: boolean;
	readonly requirements: readonly RequirementCoverageItem[];
	readonly designFiles: readonly DesignFileCheck[];
	readonly pendingMandatoryTasks: readonly string[];
	readonly completedTasksCount: number;
	readonly totalMandatoryTasksCount: number;
	readonly adherenceScore: number;
	readonly status: DriftSeverity;
}

const CODE_FILE_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts|py|go|rs|java|kt|cs|rb|php|css|scss|html|json|yaml|yml|toml|sql|sh|md)$/i;

/**
 * Extracts requirement IDs and summaries from a `requirements.md` or `bugfix.md` file
 * (supports numbered EARS items like `1.1`, `2.3`, `REQ-1`, `R1`, or `### Requirement N`).
 */
export function extractSpecRequirements(markdown: string): SpecRequirementEntry[] {
	const results: SpecRequirementEntry[] = [];
	const seen = new Set<string>();
	const lines = markdown.split(/\r?\n/);

	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (!line) {
			continue;
		}
		// Match explicit requirement IDs at start of bullets/headings: "- **1.1**: ...", "1.2 WHEN ...", "### REQ-1 ..."
		const explicit = /^(?:[-*+]\s+|#{2,4}\s+)?(?:\*\*)?(?:Requirement\s+)?([A-Z]{1,4}-\d+(?:\.\d+)?|\d+\.\d+)(?:\*\*)?[\s:.\-–—]+(.+)$/i.exec(line);
		if (explicit) {
			const id = explicit[1].toUpperCase();
			const text = explicit[2].trim().slice(0, 140);
			if (!seen.has(id)) {
				seen.add(id);
				results.push({ id, text });
			}
			continue;
		}
		// Fallback: standalone EARS statements without an explicit ID
		if (/\b(?:WHEN|WHILE|IF)\b.+\bTHE SYSTEM SHALL\b/i.test(line)) {
			const id = `EARS-${results.length + 1}`;
			if (!seen.has(id)) {
				seen.add(id);
				results.push({ id, text: line.replace(/^[-*+\d.)\s]+/, '').slice(0, 140) });
			}
		}
	}

	return results;
}

/**
 * Extracts workspace-relative file paths referenced in `design.md` (inside backticks or
 * Markdown links), filtering out external URLs, globs, and non-file tokens.
 */
export function extractDesignFilePaths(designMarkdown: string): string[] {
	const found = new Set<string>();

	const consider = (raw: string) => {
		const cleaned = raw.trim().replace(/^['"`]|['"`]$/g, '').replace(/#L\d+(?:-L?\d+)?$/i, '').replace(/^\.\//, '');
		if (!cleaned || cleaned.includes('://') || cleaned.includes('*') || cleaned.includes('<') || cleaned.includes('>') || cleaned.includes(' ')) {
			return;
		}
		if (cleaned.startsWith('/') || cleaned.startsWith('..') || cleaned.includes('/../')) {
			return;
		}
		if (!cleaned.includes('/') || !CODE_FILE_EXT.test(cleaned)) {
			return;
		}
		found.add(cleaned.replace(/\\/g, '/'));
	};

	// Backtick-enclosed paths: `src/foo/bar.ts`
	for (const match of designMarkdown.matchAll(/`([^`\r\n]{3,160})`/g)) {
		consider(match[1]);
	}
	// Markdown links: [label](src/foo/bar.ts)
	for (const match of designMarkdown.matchAll(/\]\(([^)\r\n]{3,160})\)/g)) {
		consider(match[1]);
	}

	return [...found].sort();
}

async function readTextIfExists(filePath: string): Promise<string | undefined> {
	try {
		return await fs.readFile(filePath, 'utf8');
	} catch {
		return undefined;
	}
}

async function fileExistsInsideWorkspace(workspaceRoot: string, relativePath: string): Promise<boolean> {
	const abs = path.resolve(workspaceRoot, relativePath);
	if (!isPathInsideRoot(abs, workspaceRoot)) {
		return false;
	}
	try {
		const stat = await fs.stat(abs);
		return stat.isFile();
	} catch {
		return false;
	}
}

/**
 * Compares a Spec directory (`.tarot/specs/<slug>/`) against the current workspace files
 * and task completion state to detect Spec-to-Code drift (`M6.10b`).
 */
export async function analyzeSpecDrift(workspaceRoot: string, specDir: string): Promise<SpecDriftReport> {
	const specSlug = path.basename(specDir);
	const [reqMd, bugfixMd, designMd, tasksMd] = await Promise.all([
		readTextIfExists(path.join(specDir, 'requirements.md')),
		readTextIfExists(path.join(specDir, 'bugfix.md')),
		readTextIfExists(path.join(specDir, 'design.md')),
		readTextIfExists(path.join(specDir, 'tasks.md')),
	]);

	const primaryReqMd = reqMd ?? bugfixMd;
	const rawRequirements = primaryReqMd ? extractSpecRequirements(primaryReqMd) : [];
	const parsedTasks = tasksMd ? parseTasksMarkdown(tasksMd).tasks : [];

	const requirements: RequirementCoverageItem[] = rawRequirements.map(req => {
		const idUpper = req.id.toUpperCase();
		const matchingTasks = parsedTasks.filter(t =>
			t.requirementRefs.some(r => r.trim().toUpperCase() === idUpper),
		);
		const taskLabels = matchingTasks.map(t => t.numberLabel || t.title.slice(0, 40));
		if (matchingTasks.some(t => t.completed)) {
			return { id: req.id, text: req.text, status: 'covered', taskLabels };
		}
		if (matchingTasks.length > 0) {
			return { id: req.id, text: req.text, status: 'pending-task', taskLabels };
		}
		return { id: req.id, text: req.text, status: 'unmapped', taskLabels: [] };
	});

	const designPaths = designMd ? extractDesignFilePaths(designMd) : [];
	const designFiles: DesignFileCheck[] = await Promise.all(
		designPaths.map(async relativePath => ({
			relativePath,
			exists: await fileExistsInsideWorkspace(workspaceRoot, relativePath),
		})),
	);

	const mandatoryTasks = parsedTasks.filter(t => !t.optional);
	const completedMandatory = mandatoryTasks.filter(t => t.completed);
	const pendingMandatoryTasks = mandatoryTasks
		.filter(t => !t.completed)
		.map(t => (t.numberLabel ? `${t.numberLabel} ${t.title}` : t.title));

	const totalChecks = requirements.length + designFiles.length + mandatoryTasks.length;
	const passedChecks =
		requirements.filter(r => r.status === 'covered').length +
		designFiles.filter(f => f.exists).length +
		completedMandatory.length;

	const adherenceScore = totalChecks > 0 ? Math.round((passedChecks / totalChecks) * 100) : 100;
	const missingDesignCount = designFiles.filter(f => !f.exists).length;
	const uncoveredReqCount = requirements.filter(r => r.status !== 'covered').length;

	let status: DriftSeverity = 'aligned';
	if (adherenceScore < 60 || (missingDesignCount > 0 && uncoveredReqCount > 0)) {
		status = 'major-drift';
	} else if (missingDesignCount > 0 || uncoveredReqCount > 0 || pendingMandatoryTasks.length > 0) {
		status = 'minor-drift';
	}

	return {
		specSlug,
		specDir,
		checkedAt: new Date().toISOString(),
		hasRequirementsFile: Boolean(primaryReqMd),
		hasDesignFile: Boolean(designMd),
		hasTasksFile: Boolean(tasksMd),
		requirements,
		designFiles,
		pendingMandatoryTasks,
		completedTasksCount: completedMandatory.length,
		totalMandatoryTasksCount: mandatoryTasks.length,
		adherenceScore,
		status,
	};
}

/** Formats a `SpecDriftReport` as a clean PT-BR Markdown report for editor preview or Pre-PR evidence. */
export function formatDriftReportMarkdown(report: SpecDriftReport): string {
	const badge = report.status === 'aligned'
		? '✅ Alinhado'
		: report.status === 'minor-drift'
			? '⚠️ Drift Moderado'
			: '❌ Drift Crítico';

	const missingFiles = report.designFiles.filter(f => !f.exists);
	const presentFiles = report.designFiles.filter(f => f.exists);
	const uncoveredReqs = report.requirements.filter(r => r.status !== 'covered');

	const lines: string[] = [
		`# Spec-to-Code Drift Report — \`${report.specSlug}\``,
		'',
		`- **Status:** ${badge} (**${report.adherenceScore}%** de aderência)`,
		`- **Verificado em:** ${report.checkedAt}`,
		`- **Documentos:** requirements/bugfix: ${report.hasRequirementsFile ? '✅' : '❌'} · design.md: ${report.hasDesignFile ? '✅' : '❌'} · tasks.md: ${report.hasTasksFile ? '✅' : '❌'}`,
		`- **Tarefas obrigatórias:** ${report.completedTasksCount}/${report.totalMandatoryTasksCount} concluídas`,
		'',
	];

	lines.push('## 1. Arquivos Referenciados em `design.md`', '');
	if (report.designFiles.length === 0) {
		lines.push('_Nenhum caminho de arquivo de código foi identificado em `design.md`._', '');
	} else {
		if (missingFiles.length > 0) {
			lines.push(`### Ausentes no workspace (${missingFiles.length})`, '');
			for (const f of missingFiles) {
				lines.push(`- ❌ \`${f.relativePath}\``);
			}
			lines.push('');
		}
		if (presentFiles.length > 0) {
			lines.push(`### Presentes no workspace (${presentFiles.length})`, '');
			for (const f of presentFiles) {
				lines.push(`- ✅ \`${f.relativePath}\``);
			}
			lines.push('');
		}
	}

	lines.push('## 2. Cobertura de Requisitos (`requirements.md` / `bugfix.md`)', '');
	if (report.requirements.length === 0) {
		lines.push('_Nenhum requisito EARS ou numerado encontrado._', '');
	} else if (uncoveredReqs.length === 0) {
		lines.push(`✅ Todos os **${report.requirements.length}** requisitos possuem tarefas concluídas em \`tasks.md\`.`, '');
	} else {
		lines.push('| ID | Status | Tarefas | Resumo |');
		lines.push('| :--- | :--- | :--- | :--- |');
		for (const req of report.requirements) {
			const st = req.status === 'covered'
				? '✅ Coberto'
				: req.status === 'pending-task'
					? '🟡 Tarefa pendente'
					: '❌ Sem tarefa';
			const tasksStr = req.taskLabels.length > 0 ? req.taskLabels.join(', ') : '—';
			lines.push(`| \`${req.id}\` | ${st} | ${tasksStr} | ${req.text.replace(/\|/g, '\\|')} |`);
		}
		lines.push('');
	}

	lines.push('## 3. Tarefas Obrigatórias Pendentes', '');
	if (report.pendingMandatoryTasks.length === 0) {
		lines.push('✅ Nenhuma tarefa obrigatória pendente.', '');
	} else {
		for (const t of report.pendingMandatoryTasks) {
			lines.push(`- [ ] ${t}`);
		}
		lines.push('');
	}

	return lines.join('\n');
}

/** Builds a PT-BR agent prompt to semantically audit and reconcile detected spec drift. */
export function buildDriftAgentPrompt(report: SpecDriftReport): string {
	const missingFiles = report.designFiles.filter(f => !f.exists).map(f => f.relativePath);
	const uncoveredReqs = report.requirements.filter(r => r.status !== 'covered').map(r => `${r.id}: ${r.text}`);

	return [
		`Execute uma auditoria de Spec-to-Code Drift para a spec \`${report.specSlug}\` (\`.tarot/specs/${report.specSlug}/\`).`,
		`Aderência estática atual: **${report.adherenceScore}%** (${report.status}).`,
		missingFiles.length > 0
			? `Arquivos citados em \`design.md\` mas ausentes no código:\n${missingFiles.map(f => `- ${f}`).join('\n')}`
			: 'Todos os arquivos citados em `design.md` existem no workspace.',
		uncoveredReqs.length > 0
			? `Requisitos sem tarefa concluída:\n${uncoveredReqs.map(r => `- ${r}`).join('\n')}`
			: 'Todos os requisitos mapeados possuem tarefas concluídas.',
		'Compare a implementação real no código contra `requirements.md`/`bugfix.md` e `design.md`, aponte divergências comportamentais e proponha se devemos atualizar o código ou sincronizar a Spec.',
	].join('\n\n');
}
