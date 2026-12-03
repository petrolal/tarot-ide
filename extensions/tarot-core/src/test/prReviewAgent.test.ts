/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PrReviewFinding } from '../agents/types';
import { computeDiffHunks } from '../review/diffHunkEngine';
import {
	buildAutofixPrompt,
	buildPrReviewPrompt,
	filterFindingsAgainstLocalHunks,
	formatLocalReviewDiffText,
	formatPrReviewReportMarkdown,
	parseAgentFindingsResponse,
	ReviewFileHunkContext,
} from '../review/prReviewAgent';

function makeFinding(overrides: Partial<PrReviewFinding>): PrReviewFinding {
	return {
		id: 'f-1',
		category: 'bug',
		severity: 'high',
		filePath: 'src/a.ts',
		summary: 'issue',
		...overrides,
	};
}

describe('prReviewAgent (M6.24)', () => {
	it('builds a local-review prompt with diff scope and remote-review prompt with the PR number', () => {
		const local = buildPrReviewPrompt('--- a\n+++ a\n@@ -1,1 +1,1 @@\n-old\n+new', { kind: 'local' });
		assert.match(local, /alterações locais não commitadas/);
		assert.match(local, /```diff/);
		assert.match(local, /-old/);
		assert.match(local, /\+new/);

		const remote = buildPrReviewPrompt('diff text', { kind: 'remote', prNumber: 42 });
		assert.match(remote, /Pull Request #42/);
	});

	it('parses a fenced JSON findings array, dropping malformed/unknown entries', () => {
		const raw = [
			'Here is my review:',
			'```json',
			JSON.stringify([
				{ category: 'bug', severity: 'high', filePath: 'src/a.ts', line: 10, summary: 'Null deref', detail: 'foo is never checked' },
				{ category: 'security', severity: 'medium', filePath: 'src/b.ts', summary: 'SSRF risk' },
				{ category: 'nonsense', severity: 'high', filePath: 'src/c.ts', summary: 'bad category' },
				{ category: 'quality', severity: 'low', filePath: '', summary: 'missing file path' },
				{ category: 'quality', severity: 'low', filePath: 'src/d.ts' },
				'not an object',
			]),
			'```',
		].join('\n');

		const findings = parseAgentFindingsResponse(raw);
		assert.equal(findings.length, 2);
		assert.equal(findings[0].category, 'bug');
		assert.equal(findings[0].line, 10);
		assert.equal(findings[0].detail, 'foo is never checked');
		assert.equal(findings[1].category, 'security');
		assert.equal(findings[1].line, undefined);
	});

	it('returns an empty array for unparseable or non-array JSON, never throwing', () => {
		assert.deepEqual(parseAgentFindingsResponse(''), []);
		assert.deepEqual(parseAgentFindingsResponse('not json at all'), []);
		assert.deepEqual(parseAgentFindingsResponse('```json\n{"not": "an array"}\n```'), []);
		assert.deepEqual(parseAgentFindingsResponse('```json\n[]\n```'), []);
	});

	it('caps the number of parsed findings', () => {
		const many = Array.from({ length: 40 }, (_, i) => ({ category: 'quality', severity: 'low', filePath: `f${i}.ts`, summary: `issue ${i}` }));
		const findings = parseAgentFindingsResponse(`\`\`\`json\n${JSON.stringify(many)}\n\`\`\``);
		assert.ok(findings.length <= 25);
	});

	it('formats computed hunks as a hunk-only diff for the review prompt', () => {
		const files: ReviewFileHunkContext[] = [
			{ relativePath: 'src/a.ts', hunks: computeDiffHunks('line1\nline2\nline3\n', 'line1\nCHANGED\nline3\n') },
		];
		const text = formatLocalReviewDiffText(files);
		assert.match(text, /--- src\/a\.ts/);
		assert.match(text, /@@ -2,1 \+2,1 @@/);
		assert.match(text, /-line2/);
		assert.match(text, /\+CHANGED/);
	});

	it('drops files with no hunks from the formatted diff text', () => {
		const files: ReviewFileHunkContext[] = [{ relativePath: 'src/unchanged.ts', hunks: [] }];
		assert.equal(formatLocalReviewDiffText(files), '');
	});

	it('filters out findings whose line falls outside every real changed hunk range (local hallucination guard)', () => {
		const files: ReviewFileHunkContext[] = [
			{ relativePath: 'src/a.ts', hunks: computeDiffHunks('l1\nl2\nl3\nl4\nl5\n', 'l1\nCHANGED\nl3\nl4\nl5\n') },
		];
		const findings: PrReviewFinding[] = [
			makeFinding({ id: 'f-in-range', filePath: 'src/a.ts', line: 2 }),
			makeFinding({ id: 'f-out-of-range', filePath: 'src/a.ts', line: 4 }),
			makeFinding({ id: 'f-no-line', filePath: 'src/a.ts', line: undefined }),
			makeFinding({ id: 'f-other-file', filePath: 'src/unreviewed.ts', line: 999 }),
		];

		const kept = filterFindingsAgainstLocalHunks(findings, files);
		const keptIds = kept.map(f => f.id);
		assert.ok(keptIds.includes('f-in-range'));
		assert.ok(!keptIds.includes('f-out-of-range'));
		assert.ok(keptIds.includes('f-no-line'));
		// A file with no hunk context (e.g. not part of the local diff) is never filtered — assumed remote/unknown.
		assert.ok(keptIds.includes('f-other-file'));
	});

	it('builds a focused PT-BR autofix prompt naming the exact finding location', () => {
		const prompt = buildAutofixPrompt(makeFinding({ filePath: 'src/x.ts', line: 7, summary: 'Off-by-one', detail: 'loop runs one extra iteration' }));
		assert.match(prompt, /src\/x\.ts:7/);
		assert.match(prompt, /Off-by-one/);
		assert.match(prompt, /loop runs one extra iteration/);
	});

	it('formats the Markdown report grouped by severity, and a clean report when there are no findings', () => {
		const findings: PrReviewFinding[] = [
			makeFinding({ id: 'f-high', severity: 'high', summary: 'Crash on null input' }),
			makeFinding({ id: 'f-low', severity: 'low', category: 'quality', summary: 'Duplicated logic' }),
		];
		const markdown = formatPrReviewReportMarkdown(findings, { kind: 'remote', prNumber: 7 });
		assert.match(markdown, /PR #7/);
		assert.match(markdown, /Crash on null input/);
		assert.match(markdown, /Duplicated logic/);

		const empty = formatPrReviewReportMarkdown([], { kind: 'local' });
		assert.match(empty, /Nenhum achado real/);
	});
});
