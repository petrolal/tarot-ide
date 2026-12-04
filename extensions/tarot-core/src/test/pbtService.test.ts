/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { detectPbtStack, detectPbtStackFromFiles, wrapPromptWithPbtInstructions } from '../specs/pbtService';
import { SpecTask } from '../specs/taskParser';

function makeTask(overrides: Partial<SpecTask> = {}): SpecTask {
	return {
		lineIndex: 0,
		index: 1,
		title: 'Validate discount calculation',
		completed: false,
		rawLine: '',
		optional: false,
		requirementRefs: [],
		dependsOn: [],
		validates: [],
		...overrides,
	};
}

describe('specs.pbtService (M7.1)', () => {
	it('detects fast-check for a Node project, noting whether it is already a dependency', () => {
		const notInstalled = detectPbtStackFromFiles(['package.json', 'src']);
		assert.equal(notInstalled.stack, 'typescript-fast-check');
		assert.equal(notInstalled.alreadyInstalled, false);
		assert.ok(notInstalled.installHint.length > 0);

		const installed = detectPbtStackFromFiles(['package.json'], { 'fast-check': '^3.0.0' });
		assert.equal(installed.stack, 'typescript-fast-check');
		assert.equal(installed.alreadyInstalled, true);
	});

	it('detects Hypothesis for a Python project (checked only when there is no package.json)', () => {
		for (const marker of ['pyproject.toml', 'setup.py', 'requirements.txt', 'Pipfile']) {
			const info = detectPbtStackFromFiles([marker]);
			assert.equal(info.stack, 'python-hypothesis', `expected python-hypothesis for ${marker}`);
			assert.equal(info.libraryName, 'Hypothesis');
		}
	});

	it('falls back to "unknown" when no recognizable project marker is present', () => {
		const info = detectPbtStackFromFiles(['README.md', '.git']);
		assert.equal(info.stack, 'unknown');
	});

	it('detectPbtStack (the fs-reading wrapper) reads a real package.json\'s devDependencies', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-pbt-stack-'));
		try {
			await fs.writeFile(path.join(tmpDir, 'package.json'), JSON.stringify({ devDependencies: { 'fast-check': '^3.0.0' } }), 'utf8');
			const info = await detectPbtStack(tmpDir);
			assert.equal(info.stack, 'typescript-fast-check');
			assert.equal(info.alreadyInstalled, true);
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it('detectPbtStack degrades to "unknown" (not a throw) for an unreadable/missing workspace root', async () => {
		const info = await detectPbtStack(path.join(os.tmpdir(), 'tarot-pbt-stack-does-not-exist-xyz'));
		assert.equal(info.stack, 'unknown');
	});

	it('wrapPromptWithPbtInstructions leaves an untagged task\'s prompt completely unchanged', () => {
		const task = makeTask();
		const base = 'Execute APENAS a Tarefa #1.';
		const wrapped = wrapPromptWithPbtInstructions(base, task, detectPbtStackFromFiles(['package.json']));
		assert.equal(wrapped, base);
	});

	it('wrapPromptWithPbtInstructions adds the property, Requirements and exact Counter-example/Error reporting format for a tagged task', () => {
		const task = makeTask({
			property: { number: '1', description: 'O desconto nunca excede o total' },
			validates: ['2.1', '2.2'],
		});
		const base = 'Execute APENAS a Tarefa #3.';
		const wrapped = wrapPromptWithPbtInstructions(base, task, detectPbtStackFromFiles(['package.json'], { 'fast-check': '^3.0.0' }));

		assert.match(wrapped, /^Execute APENAS a Tarefa #3\./);
		assert.match(wrapped, /Property 1/);
		assert.match(wrapped, /O desconto nunca excede o total/);
		assert.match(wrapped, /Requirements 2\.1, 2\.2/);
		assert.match(wrapped, /fast-check/);
		assert.match(wrapped, /já é uma dependência deste projeto/);
		assert.match(wrapped, /^Counter-example: .+$/m);
		assert.match(wrapped, /^Error: .+$/m);
		assert.match(wrapped, /100/);
	});

	it('suggests the install hint instead of "already a dependency" when the PBT library is missing', () => {
		const task = makeTask({ property: { number: '2', description: 'x' } });
		const wrapped = wrapPromptWithPbtInstructions('base', task, detectPbtStackFromFiles(['package.json']));
		assert.match(wrapped, /instale com: pnpm add -D fast-check/);
	});

	it('falls back to a generic "most suitable library" phrasing for an unrecognized stack', () => {
		const task = makeTask({ property: { number: '3', description: 'x' } });
		const wrapped = wrapPromptWithPbtInstructions('base', task, detectPbtStackFromFiles([]));
		assert.match(wrapped, /biblioteca de PBT mais adequada a este projeto/);
	});
});
