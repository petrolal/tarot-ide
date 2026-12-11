/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { parseCopilotInstructionsFrontmatter, parseCursorMdcFrontmatter, TarotSteeringService } from '../steering/steeringService';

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

	it('discovers .kiro/steering/ and ~/.kiro/steering/ with all 4 inclusion modes and .tarot/ > .kiro/ precedence (KI-03)', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-kiro-steering-'));
		try {
			const fakeGlobalTarot = path.join(tmp, 'home-tarot-steering');
			const fakeGlobalKiro = path.join(tmp, 'home-kiro-steering');
			const ws = path.join(tmp, 'ws');
			await fs.mkdir(fakeGlobalTarot, { recursive: true });
			await fs.mkdir(fakeGlobalKiro, { recursive: true });
			await fs.mkdir(path.join(ws, '.tarot', 'steering'), { recursive: true });
			await fs.mkdir(path.join(ws, '.kiro', 'steering'), { recursive: true });

			await fs.writeFile(path.join(fakeGlobalKiro, 'global-kiro.md'), 'Global Kiro guideline.', 'utf8');
			await fs.writeFile(path.join(ws, '.tarot', 'steering', 'tech.md'), 'Tarot tech stack wins.', 'utf8');
			await fs.writeFile(path.join(ws, '.kiro', 'steering', 'tech.md'), 'Kiro tech stack overridden.', 'utf8');
			await fs.writeFile(
				path.join(ws, '.kiro', 'steering', 'react.md'),
				'---\ninclusion: fileMatch\nfileMatchPattern: "src/**/*.tsx"\n---\nUse functional React components.\n',
				'utf8',
			);
			await fs.writeFile(
				path.join(ws, '.kiro', 'steering', 'deploy.md'),
				'---\ninclusion: manual\ndescription: Production deploy runbook\n---\nRun smoke tests before deploy.\n',
				'utf8',
			);
			await fs.writeFile(path.join(ws, 'api.txt'), 'endpoint=/v1/health', 'utf8');
			await fs.writeFile(
				path.join(ws, '.kiro', 'steering', 'live.md'),
				'Check #[[file:api.txt]] before editing.\n',
				'utf8',
			);

			class IsolatedSteeringService extends TarotSteeringService {
				override getGlobalSteeringDir(): string { return fakeGlobalTarot; }
				override getGlobalKiroSteeringDir(): string { return fakeGlobalKiro; }
			}
			const svc = new IsolatedSteeringService();

			const docs = await svc.discover(ws, { trusted: true, includeKiro: true });
			assert.equal(docs.some(d => d.scope === 'global' && d.id === 'global-kiro'), true);
			const techDocs = docs.filter(d => d.id === 'tech');
			assert.equal(techDocs.length, 1);
			assert.match(techDocs[0].body, /Tarot tech stack wins/);

			const reactDoc = docs.find(d => d.id === 'react' && d.scope === 'workspace');
			assert.equal(reactDoc?.inclusion, 'fileMatch');
			assert.equal(reactDoc?.fileMatchPattern, 'src/**/*.tsx');

			const deployDoc = docs.find(d => d.id === 'deploy' && d.scope === 'workspace');
			assert.equal(deployDoc?.inclusion, 'manual');

			// `#[[file:...]]` expands for Kiro steering docs during turn resolution
			const turn = await svc.resolveForTurn({
				workspaceRoot: ws,
				prompt: 'Update UI',
				activeFiles: ['src/App.tsx'],
				attachments: [],
				trusted: true,
			});
			assert.match(turn.formattedContext ?? '', /endpoint=\/v1\/health/);
			assert.match(turn.formattedContext ?? '', /Use functional React components/);

			// Untrusted workspace skips `.kiro/steering/`
			const untrusted = await svc.discover(ws, { trusted: false, includeKiro: true });
			assert.equal(untrusted.some(d => d.scope === 'workspace'), false);

			// includeKiro: false skips both global and workspace Kiro steering
			const tarotOnly = await svc.discover(ws, { trusted: true, includeKiro: false });
			assert.equal(tarotOnly.some(d => d.id === 'global-kiro' || d.id === 'react'), false);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('parses GitHub Copilot .github/instructions/*.instructions.md frontmatter (EXT-02, EXT-03)', () => {
		const scoped = parseCopilotInstructionsFrontmatter([
			'---',
			'applyTo: "**/*.ts"',
			'description: TS rules',
			'---',
			'Use strict TypeScript.',
		].join('\n'));
		assert.equal(scoped.inclusion, 'fileMatch');
		assert.equal(scoped.fileMatchPattern, '**/*.ts');
		assert.equal(scoped.description, 'TS rules');
		assert.equal(scoped.body, 'Use strict TypeScript.');

		const wildcard = parseCopilotInstructionsFrontmatter([
			'---',
			'applyTo: "**"',
			'---',
			'General workspace rule.',
		].join('\n'));
		assert.equal(wildcard.inclusion, 'always');
		assert.equal(wildcard.fileMatchPattern, undefined);

		const singleStar = parseCopilotInstructionsFrontmatter([
			'---',
			'applyTo: "*"',
			'---',
			'Single star rule.',
		].join('\n'));
		assert.equal(singleStar.inclusion, 'always');
		assert.equal(singleStar.fileMatchPattern, undefined);

		const descOnly = parseCopilotInstructionsFrontmatter([
			'---',
			'description: API design guidelines',
			'---',
			'Keep endpoints RESTful.',
		].join('\n'));
		assert.equal(descOnly.inclusion, 'auto');
		assert.equal(descOnly.description, 'API design guidelines');

		const arrayGlobs = parseCopilotInstructionsFrontmatter([
			'---',
			'applyTo: ["src/**/*.ts", "src/**/*.tsx"]',
			'---',
			'Frontend TS.',
		].join('\n'));
		assert.equal(arrayGlobs.inclusion, 'fileMatch');
		assert.equal(arrayGlobs.fileMatchPattern, 'src/**/*.ts,src/**/*.tsx');
	});

	it('discovers .github/instructions/*.instructions.md and skips empty/untrusted (EXT-02, EXT-03, EXT-04)', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-copilot-instr-'));
		try {
			const instrDir = path.join(tmp, '.github', 'instructions');
			await fs.mkdir(instrDir, { recursive: true });
			await fs.writeFile(
				path.join(instrDir, 'ts.instructions.md'),
				'---\napplyTo: "**/*.ts"\ndescription: TS rules\n---\nPrefer readonly.',
				'utf8',
			);
			await fs.writeFile(
				path.join(instrDir, 'general.instructions.md'),
				'---\napplyTo: "**"\n---\nGeneral conventions.',
				'utf8',
			);
			await fs.writeFile(
				path.join(instrDir, 'auto.instructions.md'),
				'---\ndescription: Testing guide\n---\nWrite unit tests.',
				'utf8',
			);
			await fs.writeFile(path.join(instrDir, 'empty.instructions.md'), '   \n  ', 'utf8');
			await fs.writeFile(path.join(instrDir, 'ignored.md'), 'Not an instructions.md file', 'utf8');

			const svc = new TarotSteeringService();
			const docs = await svc.discover(tmp, { trusted: true });
			const extDocs = docs.filter(d => d.scope === 'external');

			const tsDoc = extDocs.find(d => d.fileName === '.github/instructions/ts.instructions.md');
			assert.ok(tsDoc);
			assert.equal(tsDoc.externalSource, 'copilot');
			assert.equal(tsDoc.inclusion, 'fileMatch');
			assert.equal(tsDoc.fileMatchPattern, '**/*.ts');
			assert.equal(tsDoc.description, 'TS rules');

			const genDoc = extDocs.find(d => d.fileName === '.github/instructions/general.instructions.md');
			assert.ok(genDoc);
			assert.equal(genDoc.externalSource, 'copilot');
			assert.equal(genDoc.inclusion, 'always');

			const autoDoc = extDocs.find(d => d.fileName === '.github/instructions/auto.instructions.md');
			assert.ok(autoDoc);
			assert.equal(autoDoc.externalSource, 'copilot');
			assert.equal(autoDoc.inclusion, 'auto');

			assert.equal(extDocs.some(d => d.fileName.includes('empty.instructions.md')), false);
			assert.equal(extDocs.some(d => d.fileName.includes('ignored.md')), false);

			const untrusted = await svc.discover(tmp, { trusted: false });
			assert.equal(untrusted.filter(d => d.scope === 'external').length, 0);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});
