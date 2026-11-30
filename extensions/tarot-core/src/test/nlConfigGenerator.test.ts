/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
	buildNlHookPrompt,
	buildNlSchedulePrompt,
	validateGeneratedHookJson,
	validateGeneratedScheduleJson,
	writeValidatedHookFile,
	writeValidatedScheduleFile,
} from '../commands/nlConfigGenerator';

describe('commands.nlConfigGenerator (M6.5)', () => {
	it('builds PT-BR prompts for Hook and Schedule generation', () => {
		const hookPrompt = buildNlHookPrompt('Rodar lint ao salvar arquivos TypeScript');
		assert.match(hookPrompt, /PostFileSave/);
		assert.match(hookPrompt, /Rodar lint/);

		const schedPrompt = buildNlSchedulePrompt('Rodar testes todo dia útil às 9h');
		assert.match(schedPrompt, /cron/);
		assert.match(schedPrompt, /9h/);
	});

	it('validates and writes a well-formed Hook v1 JSON wrapped in markdown fences', async () => {
		const raw = [
			'Here is the hook:',
			'```json',
			JSON.stringify({
				version: 'v1',
				hooks: [{
					name: 'Typecheck on Save',
					description: 'Runs typecheck on TS files',
					enabled: true,
					trigger: 'PostFileSave',
					matcher: '\\.tsx?$',
					action: { type: 'command', command: 'pnpm run typecheck' },
					timeout: 45,
				}],
			}),
			'```',
		].join('\n');

		const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-nl-hook-'));
		try {
			const res = await writeValidatedHookFile(tmpRoot, raw);
			assert.equal(res.ok, true);
			if (!res.ok) { return; }
			assert.ok(res.filePath.startsWith(path.join(tmpRoot, '.tarot', 'hooks')));
			assert.equal(res.hookName, 'Typecheck on Save');
			const disk = JSON.parse(await fs.readFile(res.filePath, 'utf8'));
			assert.equal(disk.version, 'v1');
			assert.equal(disk.hooks[0].trigger, 'PostFileSave');
		} finally {
			await fs.rm(tmpRoot, { recursive: true, force: true });
		}
	});

	it('rejects invalid Hook JSON or invalid trigger without writing anything to disk', async () => {
		const invalidJson = validateGeneratedHookJson('not valid json at all');
		assert.equal(invalidJson.ok, false);

		const badTrigger = validateGeneratedHookJson(JSON.stringify({
			version: 1,
			hooks: [{
				name: 'Broken',
				trigger: 'NotARealTrigger',
				action: { type: 'command', command: 'echo hi' },
			}],
		}));
		assert.equal(badTrigger.ok, false);

		const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-nl-hook-fail-'));
		try {
			const res = await writeValidatedHookFile(tmpRoot, '{"version": 1, "hooks": []}');
			assert.equal(res.ok, false);
			await assert.rejects(fs.access(path.join(tmpRoot, '.tarot', 'hooks')));
		} finally {
			await fs.rm(tmpRoot, { recursive: true, force: true });
		}
	});

	it('validates and writes a well-formed Schedule JSON and rejects invalid cron expressions', async () => {
		const badCron = validateGeneratedScheduleJson(JSON.stringify({
			name: 'Broken Cron',
			cron: '99 99 * * *',
			action: { type: 'command', command: 'pnpm test' },
		}));
		assert.equal(badCron.ok, false);
		if (!badCron.ok) {
			assert.ok(badCron.errors.some(e => /cron/i.test(e)));
		}

		const validRaw = JSON.stringify({
			name: 'Morning Test Suite',
			description: 'Run tests every weekday at 9am',
			enabled: true,
			cron: '0 9 * * 1-5',
			timeoutSec: 180,
			action: { type: 'command', command: 'pnpm test' },
		});

		const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-nl-sched-'));
		try {
			const res = await writeValidatedScheduleFile(tmpRoot, validRaw);
			assert.equal(res.ok, true);
			if (!res.ok) { return; }
			assert.ok(res.filePath.startsWith(path.join(tmpRoot, '.tarot', 'schedules')));
			const disk = JSON.parse(await fs.readFile(res.filePath, 'utf8'));
			assert.equal(disk.cron, '0 9 * * 1-5');
			assert.equal(disk.action.command, 'pnpm test');
		} finally {
			await fs.rm(tmpRoot, { recursive: true, force: true });
		}
	});
});
