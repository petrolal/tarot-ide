/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { PrReviewFinding } from '../agents/types';
import { readJsonSafe } from '../common/fs';
import { DriftSeverity, SpecDriftReport } from './specDriftCheck';
import { RunAllTasksSummary } from './taskRunner';

export interface EvidenceChangedFile {
	readonly relativePath: string;
	readonly status: 'M' | 'A' | 'D' | 'U';
	readonly added: number;
	readonly removed: number;
}

export interface EvidenceCommandRun {
	readonly command: string;
	readonly ok: boolean;
	readonly exitCode: number | null;
	readonly durationMs: number;
	readonly outputExcerpt: string;
}

export interface EvidenceSummaryInput {
	readonly specSlug: string;
	readonly generatedAt?: string;
	readonly driftReport?: SpecDriftReport;
	readonly waveSummary?: RunAllTasksSummary;
	readonly changedFiles: readonly EvidenceChangedFile[];
	readonly commandRuns: readonly EvidenceCommandRun[];
	/** PR Review Agent findings (`M6.24`) for the same diff, when a review was run before the summary. */
	readonly prReviewFindings?: readonly PrReviewFinding[];
}

export interface EvidenceSummaryReport {
	readonly specSlug: string;
	readonly generatedAt: string;
	readonly readyForPr: boolean;
	readonly blockers: readonly string[];
	readonly tasksSucceeded: number;
	readonly tasksFailed: number;
	readonly tasksSkipped: number;
	readonly commandsPassed: number;
	readonly commandsFailed: number;
	readonly changedFilesCount: number;
	readonly linesAdded: number;
	readonly linesRemoved: number;
	readonly driftStatus?: DriftSeverity;
	readonly driftAdherenceScore?: number;
	readonly prReviewHighCount: number;
	readonly prReviewMediumCount: number;
	readonly prReviewLowCount: number;
}

export interface DetectedEvidenceCommand {
	readonly name: 'test' | 'lint' | 'build';
	readonly command: string;
}

const MAX_OUTPUT_EXCERPT_CHARS = 600;
const EVIDENCE_SCRIPT_NAMES = ['test', 'lint', 'build'] as const;

/** Caps a command's captured output to a short excerpt safe for embedding in Markdown. */
export function truncateOutputExcerpt(raw: string): string {
	const trimmed = raw.trim();
	if (!trimmed) {
		return '(sem saída)';
	}
	if (trimmed.length <= MAX_OUTPUT_EXCERPT_CHARS) {
		return trimmed;
	}
	return `${trimmed.slice(0, MAX_OUTPUT_EXCERPT_CHARS)}\n… (saída truncada)`;
}

async function fileExists(absPath: string): Promise<boolean> {
	try {
		await fs.access(absPath);
		return true;
	} catch {
		return false;
	}
}

/** Picks the package manager runner to shell out with, based on the workspace's lockfile. */
async function detectPackageManagerRunner(workspaceRoot: string): Promise<'pnpm' | 'yarn' | 'npm'> {
	if (await fileExists(path.join(workspaceRoot, 'pnpm-lock.yaml'))) {
		return 'pnpm';
	}
	if (await fileExists(path.join(workspaceRoot, 'yarn.lock'))) {
		return 'yarn';
	}
	return 'npm';
}

/**
 * Detects `test`/`lint`/`build` scripts declared in the workspace's root `package.json`,
 * returning the exact command to run each one through the detected package manager
 * (`pnpm`/`yarn`/`npm`, based on the lockfile present). Returns an empty list when there is
 * no `package.json` or none of the three scripts exist.
 */
export async function detectEvidenceCommands(workspaceRoot: string): Promise<DetectedEvidenceCommand[]> {
	const pkg = await readJsonSafe<{ scripts?: Record<string, string> }>(path.join(workspaceRoot, 'package.json'));
	if (!pkg?.scripts) {
		return [];
	}
	const runner = await detectPackageManagerRunner(workspaceRoot);
	return EVIDENCE_SCRIPT_NAMES
		.filter(name => typeof pkg.scripts![name] === 'string' && pkg.scripts![name].trim().length > 0)
		.map(name => ({ name, command: `${runner} run ${name}` }));
}

/**
 * Consolidates Run all Tasks wave results (`M6.16`), test/lint/build command runs, the Git
 * diff (changed files) and Spec-to-Code Drift (`M6.10b`) into a single Pre-PR readiness
 * verdict (`M6.16b`). Pure aggregation — callers gather the inputs (wave summary, drift
 * report, changed files, command runs) and this function only computes the verdict.
 */
export function buildEvidenceSummary(input: EvidenceSummaryInput): EvidenceSummaryReport {
	const tasksSucceeded = input.waveSummary?.results.filter(r => r.status === 'succeeded').length ?? 0;
	const tasksFailed = input.waveSummary?.results.filter(r => r.status === 'failed').length ?? 0;
	const tasksSkipped = input.waveSummary?.results.filter(r => r.status === 'skipped').length ?? 0;

	const commandsPassed = input.commandRuns.filter(r => r.ok).length;
	const commandsFailed = input.commandRuns.filter(r => !r.ok).length;

	const linesAdded = input.changedFiles.reduce((sum, f) => sum + f.added, 0);
	const linesRemoved = input.changedFiles.reduce((sum, f) => sum + f.removed, 0);

	const blockers: string[] = [];
	if (tasksFailed > 0) {
		blockers.push(`${tasksFailed} tarefa(s) de "Run all Tasks" falharam`);
	}
	if (tasksSkipped > 0) {
		blockers.push(`${tasksSkipped} tarefa(s) pulada(s) por dependência não satisfeita`);
	}
	if (commandsFailed > 0) {
		blockers.push(`${commandsFailed} comando(s) de teste/lint/build falharam`);
	}
	if (input.driftReport) {
		if (input.driftReport.status === 'major-drift') {
			blockers.push(`Spec Drift crítico (${input.driftReport.adherenceScore}% de aderência)`);
		}
		if (input.driftReport.pendingMandatoryTasks.length > 0) {
			blockers.push(`${input.driftReport.pendingMandatoryTasks.length} tarefa(s) obrigatória(s) pendente(s) na Spec`);
		}
	}

	const prReviewFindings = input.prReviewFindings ?? [];
	const prReviewHighCount = prReviewFindings.filter(f => f.severity === 'high').length;
	const prReviewMediumCount = prReviewFindings.filter(f => f.severity === 'medium').length;
	const prReviewLowCount = prReviewFindings.filter(f => f.severity === 'low').length;
	if (prReviewHighCount > 0) {
		blockers.push(`${prReviewHighCount} achado(s) de severidade alta na Revisão de PR (M6.24)`);
	}

	return {
		specSlug: input.specSlug,
		generatedAt: input.generatedAt ?? new Date().toISOString(),
		readyForPr: blockers.length === 0,
		blockers,
		tasksSucceeded,
		tasksFailed,
		tasksSkipped,
		commandsPassed,
		commandsFailed,
		changedFilesCount: input.changedFiles.length,
		linesAdded,
		linesRemoved,
		driftStatus: input.driftReport?.status,
		driftAdherenceScore: input.driftReport?.adherenceScore,
		prReviewHighCount,
		prReviewMediumCount,
		prReviewLowCount,
	};
}

/** Formats the consolidated Pre-PR Evidence Summary (`M6.16b`) as PT-BR Markdown, copiable into a PR description or the chat. */
export function formatEvidenceSummaryMarkdown(report: EvidenceSummaryReport, input: EvidenceSummaryInput): string {
	const badge = report.readyForPr ? '✅ Pronto para PR' : `❌ Bloqueado (${report.blockers.length} pendência(s))`;

	const lines: string[] = [
		`# Evidence Summary Pré-PR — \`${report.specSlug}\``,
		'',
		`- **Status:** ${badge}`,
		`- **Gerado em:** ${report.generatedAt}`,
		'',
		'## 1. Run all Tasks (Ondas)',
		'',
	];

	if (input.waveSummary) {
		lines.push(
			`- **Ondas:** ${input.waveSummary.waveCount} (${input.waveSummary.parallelWavesCount} em paralelo)`,
			`- **Tarefas:** ✅ ${report.tasksSucceeded} concluída(s) · ❌ ${report.tasksFailed} falhou/falharam · ⏭️ ${report.tasksSkipped} pulada(s)`,
			'',
		);
	} else {
		lines.push('_Nenhuma execução de "Run all Tasks" foi fornecida para este resumo._', '');
	}

	lines.push('## 2. Testes, Lint & Build', '');
	if (input.commandRuns.length === 0) {
		lines.push('_Nenhum comando de teste/lint/build foi executado para este resumo._', '');
	} else {
		lines.push('| Comando | Status | Duração |', '| :--- | :--- | :--- |');
		for (const run of input.commandRuns) {
			lines.push(`| \`${run.command}\` | ${run.ok ? '✅' : '❌'} | ${Math.max(1, Math.round(run.durationMs / 1000))}s |`);
		}
		lines.push('');
		for (const run of input.commandRuns.filter(r => !r.ok)) {
			lines.push(
				`<details><summary>❌ Saída de <code>${run.command}</code></summary>`,
				'',
				'```',
				run.outputExcerpt,
				'```',
				'',
				'</details>',
				'',
			);
		}
	}

	lines.push('## 3. Spec-to-Code Drift', '');
	if (input.driftReport) {
		const r = input.driftReport;
		const driftBadge = r.status === 'aligned' ? '✅ Alinhado' : r.status === 'minor-drift' ? '⚠️ Drift Moderado' : '❌ Drift Crítico';
		const uncoveredCount = r.requirements.filter(req => req.status !== 'covered').length;
		lines.push(
			`- **Status:** ${driftBadge} (**${r.adherenceScore}%** de aderência)`,
			`- **Tarefas obrigatórias:** ${r.completedTasksCount}/${r.totalMandatoryTasksCount} concluídas`,
			`- **Requisitos não cobertos:** ${uncoveredCount}/${r.requirements.length}`,
			'',
		);
	} else {
		lines.push('_Nenhuma checagem de Spec-to-Code Drift (M6.10b) foi fornecida para este resumo._', '');
	}

	lines.push('## 4. Arquivos Alterados (Diff)', '');
	if (input.changedFiles.length === 0) {
		lines.push('_Nenhuma alteração de arquivo detectada no workspace._', '');
	} else {
		lines.push(`- **Total:** ${report.changedFilesCount} arquivo(s) · **+${report.linesAdded} -${report.linesRemoved}** linhas`, '');
		lines.push('| Arquivo | Status | +/- |', '| :--- | :--- | :--- |');
		for (const f of input.changedFiles) {
			lines.push(`| \`${f.relativePath}\` | ${f.status} | +${f.added} -${f.removed} |`);
		}
		lines.push('');
	}

	lines.push('## 5. Revisão de PR (M6.24)', '');
	if (input.prReviewFindings && input.prReviewFindings.length > 0) {
		lines.push(`- **Achados:** ${report.prReviewHighCount} alta(s) · ${report.prReviewMediumCount} média(s) · ${report.prReviewLowCount} baixa(s)`, '');
	} else {
		lines.push('_Nenhuma Revisão de PR (M6.24) foi executada para este resumo._', '');
	}

	if (report.blockers.length > 0) {
		lines.push('## 6. Pendências para o PR', '');
		for (const b of report.blockers) {
			lines.push(`- ❌ ${b}`);
		}
		lines.push('');
	}

	return lines.join('\n');
}
