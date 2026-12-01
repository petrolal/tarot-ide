/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildTerminalFixPrompt, extractStackTraceFiles } from '../editors/terminalQuickFixModel';

describe('M6.19 terminalQuickFixModel', () => {
	it('extracts workspace file references from TS, Node, and Python stack traces while skipping node_modules', () => {
		const lines = [
			'src/views/agentPanelView.ts(42,10): error TS2339: Property "foo" does not exist.',
			'    at runTask (src/specs/taskRunner.ts:88:12)',
			'    at Object.<anonymous> (node_modules/mocha/lib/runner.js:10:5)',
			'    at node:internal/process/task_queues:95:5',
			'  File "scripts/build.py", line 19, in main',
		];
		const refs = extractStackTraceFiles(lines);
		assert.deepEqual(refs, [
			'src/views/agentPanelView.ts:42',
			'src/specs/taskRunner.ts:88',
			'scripts/build.py:19',
		]);
	});

	it('builds a structured PT-BR fix prompt with command, error output, and stack files', () => {
		const prompt = buildTerminalFixPrompt({
			commandLine: 'pnpm test',
			outputLines: [
				'TypeError: Cannot read properties of undefined (reading "id")',
				'    at handleClick (src/app.ts:15:4)',
			],
		});
		assert.match(prompt, /O comando abaixo falhou no terminal integrado/);
		assert.match(prompt, /pnpm test/);
		assert.match(prompt, /TypeError: Cannot read properties of undefined/);
		assert.match(prompt, /`src\/app\.ts:15`/);
	});
});
