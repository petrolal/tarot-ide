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
	analyzeSpecDrift,
	buildDriftAgentPrompt,
	extractDesignFilePaths,
	extractSpecRequirements,
	formatDriftReportMarkdown,
} from '../specs/specDriftCheck';

describe('specDriftCheck (M6.10b)', () => {
	it('extracts numbered and EARS requirements from requirements.md', () => {
		const md = [
			'## Requirements',
			'- **1.1**: WHEN a user submits a token THE SYSTEM SHALL validate its signature.',
			'- **1.2**: WHEN the token is expired THE SYSTEM SHALL return HTTP 401.',
			'### REQ-3 Rate Limiting',
			'WHILE under high load THE SYSTEM SHALL throttle requests above 100 req/s.',
		].join('\n');

		const reqs = extractSpecRequirements(md);
		assert.deepEqual(reqs.map(r => r.id), ['1.1', '1.2', 'REQ-3', 'EARS-4']);
	});

	it('extracts workspace-relative code file paths from design.md while ignoring URLs and traversal', () => {
		const design = [
			'Architecture touches `src/auth/tokenValidator.ts` and [middleware](src/auth/middleware.ts#L10-L20).',
			'Ignore `https://example.com/api.json`, `../../etc/passwd`, `/etc/hosts`, `src/**/*.ts`, and `plainSymbol`.',
		].join('\n');

		assert.deepEqual(extractDesignFilePaths(design), [
			'src/auth/middleware.ts',
			'src/auth/tokenValidator.ts',
		]);
	});

	it('reports aligned (100%) when all design files exist and all requirements have completed tasks', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-drift-ok-'));
		try {
			const specDir = path.join(tmp, '.tarot', 'specs', 'auth-tokens');
			await fs.mkdir(specDir, { recursive: true });
			await fs.mkdir(path.join(tmp, 'src', 'auth'), { recursive: true });
			await fs.writeFile(path.join(tmp, 'src', 'auth', 'validator.ts'), 'export const ok = true;\n', 'utf8');

			await fs.writeFile(path.join(specDir, 'requirements.md'), '- **1.1**: WHEN token arrives THE SYSTEM SHALL validate.\n', 'utf8');
			await fs.writeFile(path.join(specDir, 'design.md'), 'Implemented in `src/auth/validator.ts`.\n', 'utf8');
			await fs.writeFile(path.join(specDir, 'tasks.md'), '- [x] 1. Implement validator\n  - _Requirements: 1.1_\n', 'utf8');

			const report = await analyzeSpecDrift(tmp, specDir);
			assert.equal(report.status, 'aligned');
			assert.equal(report.adherenceScore, 100);
			assert.equal(report.designFiles.length, 1);
			assert.equal(report.designFiles[0].exists, true);
			assert.equal(report.requirements[0].status, 'covered');
			assert.equal(report.pendingMandatoryTasks.length, 0);

			const md = formatDriftReportMarkdown(report);
			assert.ok(md.includes('Alinhado'));
			assert.ok(md.includes('100%'));
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('detects major-drift when design files are missing and requirements lack completed tasks', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-drift-bad-'));
		try {
			const specDir = path.join(tmp, '.tarot', 'specs', 'billing');
			await fs.mkdir(specDir, { recursive: true });
			await fs.writeFile(
				path.join(specDir, 'requirements.md'),
				'- **1.1**: WHEN invoice is paid THE SYSTEM SHALL emit receipt.\n- **1.2**: WHEN refund occurs THE SYSTEM SHALL revert ledger.\n',
				'utf8',
			);
			await fs.writeFile(
				path.join(specDir, 'design.md'),
				'Create `src/billing/receipt.ts` and `src/billing/refund.ts`.\n',
				'utf8',
			);
			await fs.writeFile(
				path.join(specDir, 'tasks.md'),
				'- [ ] 1. Build receipt service\n  - _Requirements: 1.1_\n',
				'utf8',
			);

			const report = await analyzeSpecDrift(tmp, specDir);
			assert.equal(report.status, 'major-drift');
			assert.equal(report.adherenceScore, 0);
			assert.deepEqual(report.designFiles.filter(f => !f.exists).map(f => f.relativePath), [
				'src/billing/receipt.ts',
				'src/billing/refund.ts',
			]);
			assert.equal(report.requirements[0].status, 'pending-task');
			assert.equal(report.requirements[1].status, 'unmapped');
			assert.equal(report.pendingMandatoryTasks.length, 1);

			const md = formatDriftReportMarkdown(report);
			assert.ok(md.includes('src/billing/receipt.ts'));
			assert.ok(md.includes('Sem tarefa'));
			const prompt = buildDriftAgentPrompt(report);
			assert.ok(prompt.includes('billing'));
			assert.ok(prompt.includes('src/billing/refund.ts'));
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});
