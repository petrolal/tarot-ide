/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import {
	buildEvidenceSummary,
	detectEvidenceCommands,
	EvidenceCommandRun,
	EvidenceSummaryInput,
	formatEvidenceSummaryMarkdown,
	truncateOutputExcerpt,
} from '../specs/evidenceSummary';
import { PrReviewFinding } from '../agents/types';
import { analyzeSpecDrift } from '../specs/specDriftCheck';
import { parseTasksMarkdown } from '../specs/taskParser';
import { runTaskWaves } from '../specs/taskRunner';

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-evidence-'));
	try {
		await fn(dir);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
}

describe('evidenceSummary (M6.16b)', () => {
	it('is ready for PR when there are no failed tasks, no failed commands and no drift', () => {
		const input: EvidenceSummaryInput = {
			specSlug: 'auth-oauth',
			generatedAt: '2026-12-03T00:00:00.000Z',
			changedFiles: [{ relativePath: 'src/auth.ts', status: 'M', added: 10, removed: 2 }],
			commandRuns: [{ command: 'pnpm run test', ok: true, exitCode: 0, durationMs: 1200, outputExcerpt: 'ok' }],
		};
		const report = buildEvidenceSummary(input);

		assert.equal(report.readyForPr, true);
		assert.deepEqual(report.blockers, []);
		assert.equal(report.changedFilesCount, 1);
		assert.equal(report.linesAdded, 10);
		assert.equal(report.linesRemoved, 2);
	});

	it('blocks on failed/skipped tasks, failed commands and major Spec Drift', async () => {
		const md = [
			'# Tasks',
			'- [ ] 1. Flaky setup',
			'- [ ] 2. Depends on setup',
			'  _Depends: 1_',
		].join('\n');
		const { tasks } = parseTasksMarkdown(md);
		const waveSummary = await runTaskWaves(tasks, async task => task.numberLabel !== '1');

		const input: EvidenceSummaryInput = {
			specSlug: 'risky-feature',
			waveSummary,
			changedFiles: [],
			commandRuns: [{ command: 'pnpm run lint', ok: false, exitCode: 1, durationMs: 500, outputExcerpt: 'error' }],
			driftReport: {
				specSlug: 'risky-feature',
				specDir: '/tmp/risky-feature',
				checkedAt: '2026-12-03T00:00:00.000Z',
				hasRequirementsFile: true,
				hasDesignFile: true,
				hasTasksFile: true,
				requirements: [],
				designFiles: [],
				pendingMandatoryTasks: ['1. Flaky setup'],
				completedTasksCount: 0,
				totalMandatoryTasksCount: 1,
				adherenceScore: 10,
				status: 'major-drift',
			},
		};
		const report = buildEvidenceSummary(input);

		assert.equal(report.readyForPr, false);
		assert.equal(report.tasksFailed, 1);
		assert.equal(report.tasksSkipped, 1);
		assert.equal(report.commandsFailed, 1);
		assert.ok(report.blockers.some(b => b.includes('falharam')));
		assert.ok(report.blockers.some(b => b.includes('pulada')));
		assert.ok(report.blockers.some(b => b.includes('Drift crítico')));
		assert.ok(report.blockers.some(b => b.includes('obrigatória')));
	});

	it('treats minor drift without pending mandatory tasks as a non-blocking signal', async () => {
		const workspaceRoot = path.join(os.tmpdir());
		const drift = await analyzeSpecDrift(workspaceRoot, path.join(workspaceRoot, 'does-not-exist-spec'));
		const input: EvidenceSummaryInput = {
			specSlug: drift.specSlug,
			changedFiles: [],
			commandRuns: [],
			driftReport: drift,
		};
		const report = buildEvidenceSummary(input);

		// No requirements/design/tasks files at all resolves to `aligned` (nothing to check), never a blocker.
		assert.equal(drift.status, 'aligned');
		assert.equal(report.readyForPr, true);
	});

	it('formats a Markdown report with all five sections and a blockers list when not ready', () => {
		const commandRuns: EvidenceCommandRun[] = [
			{ command: 'pnpm run build', ok: false, exitCode: 1, durationMs: 2000, outputExcerpt: 'TS2322: boom' },
		];
		const input: EvidenceSummaryInput = {
			specSlug: 'agent-hooks',
			generatedAt: '2026-12-03T00:00:00.000Z',
			changedFiles: [{ relativePath: 'extensions/tarot-core/src/hooks/hookEngine.ts', status: 'M', added: 5, removed: 1 }],
			commandRuns,
		};
		const report = buildEvidenceSummary(input);
		const markdown = formatEvidenceSummaryMarkdown(report, input);

		assert.match(markdown, /# Evidence Summary Pré-PR — `agent-hooks`/);
		assert.match(markdown, /## 1\. Run all Tasks \(Ondas\)/);
		assert.match(markdown, /## 2\. Testes, Lint & Build/);
		assert.match(markdown, /## 3\. Spec-to-Code Drift/);
		assert.match(markdown, /## 4\. Arquivos Alterados \(Diff\)/);
		assert.match(markdown, /## 5\. Revisão de PR \(M6\.24\)/);
		assert.match(markdown, /## 6\. Pendências para o PR/);
		assert.match(markdown, /❌ Bloqueado/);
		assert.match(markdown, /TS2322: boom/);
	});

	it('truncates long command output to a safe excerpt and falls back for empty output', () => {
		const long = 'x'.repeat(5000);
		const excerpt = truncateOutputExcerpt(long);
		assert.ok(excerpt.length < long.length);
		assert.match(excerpt, /saída truncada/);
		assert.equal(truncateOutputExcerpt('   '), '(sem saída)');
	});

	it('detects test/lint/build scripts and the right package manager runner from the lockfile', async () => {
		await withTempDir(async dir => {
			await fs.writeFile(
				path.join(dir, 'package.json'),
				JSON.stringify({ scripts: { test: 'node --test', build: 'tsc', dev: 'vite' } }),
			);
			await fs.writeFile(path.join(dir, 'pnpm-lock.yaml'), '');

			const detected = await detectEvidenceCommands(dir);
			assert.deepEqual(detected.map(d => d.name).sort(), ['build', 'test']);
			assert.ok(detected.every(d => d.command.startsWith('pnpm run ')));
		});
	});

	it('returns no commands when there is no package.json', async () => {
		await withTempDir(async dir => {
			const detected = await detectEvidenceCommands(dir);
			assert.deepEqual(detected, []);
		});
	});

	it('blocks on high-severity PR Review Agent findings (M6.24) but not on medium/low alone', () => {
		const makeFinding = (severity: PrReviewFinding['severity']): PrReviewFinding => ({
			id: `f-${severity}`,
			category: 'bug',
			severity,
			filePath: 'src/a.ts',
			summary: 'issue',
		});

		const withHigh: EvidenceSummaryInput = {
			specSlug: 'x',
			changedFiles: [],
			commandRuns: [],
			prReviewFindings: [makeFinding('high'), makeFinding('medium')],
		};
		const highReport = buildEvidenceSummary(withHigh);
		assert.equal(highReport.readyForPr, false);
		assert.equal(highReport.prReviewHighCount, 1);
		assert.equal(highReport.prReviewMediumCount, 1);
		assert.ok(highReport.blockers.some(b => b.includes('severidade alta')));

		const onlyLow: EvidenceSummaryInput = {
			specSlug: 'x',
			changedFiles: [],
			commandRuns: [],
			prReviewFindings: [makeFinding('low'), makeFinding('medium')],
		};
		const lowReport = buildEvidenceSummary(onlyLow);
		assert.equal(lowReport.readyForPr, true);

		const markdown = formatEvidenceSummaryMarkdown(highReport, withHigh);
		assert.match(markdown, /## 5\. Revisão de PR \(M6\.24\)/);
		assert.match(markdown, /1 alta\(s\) · 1 média\(s\) · 0 baixa\(s\)/);
	});
});
