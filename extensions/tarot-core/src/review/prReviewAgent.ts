/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { PrReviewCategory, PrReviewFinding, PrReviewSeverity } from '../agents/types';
import { DiffHunk } from './diffHunkEngine';

/** One locally-changed file's computed hunks (`checkpointService`/`gitReviewService`), used both to build the review prompt and to sanity-check the agent's reported line numbers. */
export interface ReviewFileHunkContext {
	readonly relativePath: string;
	readonly hunks: readonly DiffHunk[];
}

export interface PrReviewSource {
	readonly kind: 'local' | 'remote';
	readonly prNumber?: number;
}

const MAX_DIFF_CHARS = 40_000;
const MAX_FINDINGS = 25;
const MAX_SUMMARY_CHARS = 240;
const MAX_DETAIL_CHARS = 1_000;

/**
 * Renders a compact, hunk-only diff (file header + `@@` ranges + `-`/`+` lines) from already
 * computed `DiffHunk`s, instead of re-running `git diff` — reused directly from the same hunks
 * the Inline Diff Review (`M6.1`) engine already produces for local uncommitted changes.
 */
export function formatLocalReviewDiffText(files: readonly ReviewFileHunkContext[]): string {
	const parts: string[] = [];
	for (const file of files) {
		if (file.hunks.length === 0) {
			continue;
		}
		parts.push(`--- ${file.relativePath}`, `+++ ${file.relativePath}`);
		for (const hunk of file.hunks) {
			parts.push(`@@ -${hunk.oldStart + 1},${hunk.oldCount} +${hunk.newStart + 1},${hunk.newCount} @@`);
			for (const line of hunk.oldLines) {
				parts.push(`-${line}`);
			}
			for (const line of hunk.newLines) {
				parts.push(`+${line}`);
			}
		}
	}
	return parts.join('\n');
}

/** Builds the PT-BR review prompt (AGENTS.md §2e: prompts sent to agents stay PT-BR) asking for a strict JSON findings array. */
export function buildPrReviewPrompt(diffText: string, source: PrReviewSource): string {
	const scopeLabel = source.kind === 'remote'
		? `o Pull Request #${source.prNumber}`
		: 'as alterações locais não commitadas (working tree)';
	return [
		`Revise ${scopeLabel} abaixo e aponte apenas problemas REAIS introduzidos por este diff — nunca estilo/formatação, nunca problemas pré-existentes fora do diff.`,
		'',
		'Categorias: "bug" (comportamento incorreto ou quebra de funcionalidade), "security" (vulnerabilidade explorável: injeção, SSRF, segredo exposto, etc.) e "quality" (manutenibilidade ou duplicação significativa).',
		'Severidade: "high" (quebra funcionalidade ou é explorável), "medium" (bug sutil ou risco moderado), "low" (nit relevante, mas real).',
		'',
		'Responda SOMENTE com um bloco ```json contendo um array de objetos (array vazio `[]` se não houver achados reais):',
		'[{"category": "bug|security|quality", "severity": "high|medium|low", "filePath": "caminho/relativo.ts", "line": 42, "summary": "resumo em até 1 frase", "detail": "explicação opcional mais detalhada"}]',
		'"line" é o número da linha no arquivo **após** as mudanças (lado "+" do diff); omita quando o achado não corresponder a uma linha específica.',
		'',
		'```diff',
		diffText.slice(0, MAX_DIFF_CHARS),
		'```',
	].join('\n');
}

const VALID_CATEGORIES: ReadonlySet<string> = new Set(['bug', 'security', 'quality']);
const VALID_SEVERITIES: ReadonlySet<string> = new Set(['high', 'medium', 'low']);

/**
 * Parses the reviewing agent's own output into validated `PrReviewFinding[]`, tolerating prose
 * around the JSON block and dropping any entry missing a required field or using an
 * unrecognized category/severity — never throws, worst case returns `[]`.
 */
export function parseAgentFindingsResponse(raw: string): PrReviewFinding[] {
	const fenced = /```json\s*([\s\S]*?)```/i.exec(raw) ?? /```\s*([\s\S]*?)```/i.exec(raw);
	const jsonText = (fenced ? fenced[1] : raw).trim();
	if (!jsonText) {
		return [];
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(jsonText);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) {
		return [];
	}

	const findings: PrReviewFinding[] = [];
	let counter = 0;
	for (const entry of parsed) {
		if (!entry || typeof entry !== 'object') {
			continue;
		}
		const r = entry as Record<string, unknown>;
		const category = typeof r.category === 'string' ? r.category.trim().toLowerCase() : '';
		const severity = typeof r.severity === 'string' ? r.severity.trim().toLowerCase() : '';
		const filePath = typeof r.filePath === 'string' ? r.filePath.trim().replace(/\\/g, '/') : '';
		const summary = typeof r.summary === 'string' ? r.summary.trim() : '';
		if (!VALID_CATEGORIES.has(category) || !VALID_SEVERITIES.has(severity) || !filePath || !summary) {
			continue;
		}
		const line = typeof r.line === 'number' && Number.isInteger(r.line) && r.line > 0 ? r.line : undefined;
		const detailRaw = typeof r.detail === 'string' ? r.detail.trim() : '';

		findings.push({
			id: `pr-finding-${++counter}`,
			category: category as PrReviewCategory,
			severity: severity as PrReviewSeverity,
			filePath,
			line,
			summary: summary.slice(0, MAX_SUMMARY_CHARS),
			detail: detailRaw ? detailRaw.slice(0, MAX_DETAIL_CHARS) : undefined,
		});
		if (findings.length >= MAX_FINDINGS) {
			break;
		}
	}
	return findings;
}

/**
 * Drops findings whose reported line falls outside every changed hunk range for that file — a
 * hallucination guard for **local** reviews only (where real hunk context is available); a
 * finding for a file with no hunk context at all (e.g. a remote PR review, which only has raw
 * diff text) is always kept rather than guessed away.
 */
export function filterFindingsAgainstLocalHunks(
	findings: readonly PrReviewFinding[],
	files: readonly ReviewFileHunkContext[],
): PrReviewFinding[] {
	const rangesByFile = new Map<string, Array<readonly [start: number, endExclusive: number]>>();
	for (const file of files) {
		rangesByFile.set(
			file.relativePath,
			file.hunks.map(h => [h.newStart + 1, h.newStart + 1 + Math.max(1, h.newCount)] as const),
		);
	}
	return findings.filter(f => {
		if (typeof f.line !== 'number') {
			return true;
		}
		const ranges = rangesByFile.get(f.filePath);
		if (!ranges) {
			return true;
		}
		return ranges.some(([start, endExclusive]) => f.line! >= start && f.line! < endExclusive);
	});
}

/** Builds a PT-BR follow-up prompt focused on a single finding for the `✦ Autofix` background session (`M6.21`). */
export function buildAutofixPrompt(finding: PrReviewFinding): string {
	const location = typeof finding.line === 'number' ? `${finding.filePath}:${finding.line}` : finding.filePath;
	const lines = [
		`Corrija o seguinte achado de revisão de PR (categoria: ${finding.category}, severidade: ${finding.severity}) em \`${location}\`:`,
		'',
		finding.summary,
	];
	if (finding.detail) {
		lines.push('', finding.detail);
	}
	lines.push('', 'Aplique a correção mínima necessária para resolver exatamente esse achado, sem refatorações não relacionadas.');
	return lines.join('\n');
}

const SEVERITY_BADGE: Record<PrReviewSeverity, string> = { high: '🔴 Alta', medium: '🟡 Média', low: '🟢 Baixa' };
const CATEGORY_LABEL: Record<PrReviewCategory, string> = { bug: 'Bug', security: 'Segurança', quality: 'Qualidade' };

/** Formats the PR review findings as a PT-BR Markdown report, grouped by severity. */
export function formatPrReviewReportMarkdown(findings: readonly PrReviewFinding[], source: PrReviewSource): string {
	const title = source.kind === 'remote' ? `PR #${source.prNumber}` : 'Alterações Locais';
	const lines: string[] = [`# Revisão de PR — ${title}`, ''];

	if (findings.length === 0) {
		lines.push('✅ Nenhum achado real identificado neste diff.', '');
		return lines.join('\n');
	}

	lines.push(`**${findings.length}** achado(s): ${countBySeverity(findings, 'high')} alta(s) · ${countBySeverity(findings, 'medium')} média(s) · ${countBySeverity(findings, 'low')} baixa(s)`, '');

	for (const severity of ['high', 'medium', 'low'] as const) {
		const group = findings.filter(f => f.severity === severity);
		if (group.length === 0) {
			continue;
		}
		lines.push(`## ${SEVERITY_BADGE[severity]}`, '');
		for (const f of group) {
			const location = typeof f.line === 'number' ? `${f.filePath}:${f.line}` : f.filePath;
			lines.push(`- **[${CATEGORY_LABEL[f.category]}]** \`${location}\` — ${f.summary}`);
			if (f.detail) {
				lines.push(`  ${f.detail}`);
			}
		}
		lines.push('');
	}

	return lines.join('\n');
}

function countBySeverity(findings: readonly PrReviewFinding[], severity: PrReviewSeverity): number {
	return findings.filter(f => f.severity === severity).length;
}
