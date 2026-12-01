/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { parseCursorMdcFrontmatter, TarotSteeringService } from '../steering/steeringService';

describe('M6.20 steeringService external rules compatibility', () => {
	it('parses Cursor .mdc frontmatter with alwaysApply, globs, and description', () => {
		const alwaysRule = parseCursorMdcFrontmatter([
			'---',
			'description: Global style rules',
			'alwaysApply: true',
			'---',
			'Always use strict TypeScript.',
		].join('\n'));
		assert.equal(alwaysRule.inclusion, 'always');
		assert.equal(alwaysRule.description, 'Global style rules');
		assert.equal(alwaysRule.body, 'Always use strict TypeScript.');

		const globRule = parseCursorMdcFrontmatter([
			'---',
			'description: React component rules',
			'globs: ["src/**/*.tsx", "src/**/*.jsx"]',
			'alwaysApply: false',
			'---',
			'Use functional components.',
		].join('\n'));
		assert.equal(globRule.inclusion, 'fileMatch');
		assert.equal(globRule.fileMatchPattern, 'src/**/*.tsx,src/**/*.jsx');

		const autoRule = parseCursorMdcFrontmatter([
			'---',
			'description: Database migration guide',
			'---',
			'Run migrations safely.',
		].join('\n'));
		assert.equal(autoRule.inclusion, 'auto');
		assert.equal(autoRule.description, 'Database migration guide');
	});

	it('discovers external rules below AGENTS.md and .tarot/steering/ precedence without duplicates', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ext-rules-'));
		try {
			await fs.mkdir(path.join(tmp, '.tarot', 'steering'), { recursive: true });
			await fs.mkdir(path.join(tmp, '.cursor', 'rules'), { recursive: true });
			await fs.mkdir(path.join(tmp, '.github'), { recursive: true });

			await fs.writeFile(path.join(tmp, 'AGENTS.md'), 'Root AGENTS instructions.', 'utf8');
			await fs.writeFile(path.join(tmp, '.tarot', 'steering', 'tech.md'), 'Tarot native tech rules.', 'utf8');
			await fs.writeFile(path.join(tmp, 'CLAUDE.md'), 'Claude workspace rules.', 'utf8');
			await fs.writeFile(path.join(tmp, '.windsurfrules'), 'Windsurf rules.', 'utf8');
			await fs.writeFile(path.join(tmp, '.cursorrules'), 'Tarot native tech rules.', 'utf8'); // duplicate of tech.md body
			await fs.writeFile(
				path.join(tmp, '.cursor', 'rules', 'ts.mdc'),
				'---\ndescription: TS conventions\nglobs: "**/*.ts"\n---\nPrefer const over let.',
				'utf8',
			);
			await fs.writeFile(path.join(tmp, '.github', 'copilot-instructions.md'), 'Copilot repo instructions.', 'utf8');

			const svc = new TarotSteeringService();
			const docs = await svc.discover(tmp, { trusted: true });
			const workspaceAndExt = docs.filter(d => d.scope !== 'global');

			const scopes = workspaceAndExt.map(d => d.scope);
			const lastNativeIdx = Math.max(scopes.lastIndexOf('agentsMd'), scopes.lastIndexOf('workspace'));
			const firstExternalIdx = scopes.indexOf('external');
			assert.ok(firstExternalIdx > lastNativeIdx, 'external rules must appear after native AGENTS.md and .tarot/steering/');

			const externalDocs = workspaceAndExt.filter(d => d.scope === 'external');
			const fileNames = externalDocs.map(d => d.fileName);
			assert.ok(fileNames.includes('CLAUDE.md'));
			assert.ok(fileNames.includes('.windsurfrules'));
			assert.ok(fileNames.includes('.cursor/rules/ts.mdc'));
			assert.ok(fileNames.includes('.github/copilot-instructions.md'));
			// Duplicate body from .cursorrules should be deduplicated
			assert.ok(!fileNames.includes('.cursorrules'));

			const tsRule = externalDocs.find(d => d.fileName === '.cursor/rules/ts.mdc');
			assert.equal(tsRule?.inclusion, 'fileMatch');
			assert.equal(tsRule?.fileMatchPattern, '**/*.ts');

			// Workspace Trust = false (and omitted options) must exclude all workspace and external rules (fail-closed)
			const untrustedDocs = await svc.discover(tmp, { trusted: false });
			assert.equal(untrustedDocs.filter(d => d.scope !== 'global').length, 0);
			const defaultUntrustedDocs = await svc.discover(tmp);
			assert.equal(defaultUntrustedDocs.filter(d => d.scope !== 'global').length, 0);

			// One-click import writes normalized steering files
			const imported = await svc.importExternalRulesToSteering(tmp);
			assert.ok(imported.length >= 4);
			const importedTs = await fs.readFile(path.join(tmp, '.tarot', 'steering', 'imported-cursor-ts.md'), 'utf8');
			assert.match(importedTs, /inclusion: fileMatch/);
			assert.match(importedTs, /fileMatchPattern: "\*\*\/\*\.ts"/);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});
