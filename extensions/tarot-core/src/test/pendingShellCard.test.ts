/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as os from 'node:os';
import { describe, it } from 'node:test';
import {
	buildShellOutputFollowUpPrompt,
	executePendingShellCommand,
	extractPendingShellCommands,
} from '../commands/pendingShellCard';

describe('M6.17 pendingShellCard', () => {
	it('extracts commands from fenced shell blocks and strips prompt prefixes', () => {
		const text = [
			'I could not run tests directly due to sandbox restrictions. Please run:',
			'```bash',
			'# run unit tests',
			'$ pnpm test',
			'node --test out/test/sample.test.js',
			'```',
		].join('\n');

		const cmds = extractPendingShellCommands(text);
		assert.equal(cmds.length, 2);
		assert.equal(cmds[0].command, 'pnpm test');
		assert.equal(cmds[1].command, 'node --test out/test/sample.test.js');
		assert.equal(cmds[0].status, 'pending');
	});

	it('extracts explicit [RUN_COMMAND: ...] markers and deduplicates', () => {
		const text = [
			'[RUN_COMMAND: pnpm run compile-tarot]',
			'Or run `pnpm run compile-tarot` manually.',
		].join('\n');

		const cmds = extractPendingShellCommands(text);
		assert.equal(cmds.length, 1);
		assert.equal(cmds[0].command, 'pnpm run compile-tarot');
	});

	it('blocks denied commands before spawning any process', async () => {
		const result = await executePendingShellCommand(
			'rm -rf /',
			os.tmpdir(),
			async () => ({ effect: 'deny', reason: 'Destructive command denied' }),
		);
		assert.equal(result.status, 'denied');
		assert.equal(result.exitCode, null);
		assert.match(result.reason ?? '', /denied/i);
	});

	it('cancels ask commands when user rejects confirmation', async () => {
		const result = await executePendingShellCommand(
			'echo should-not-run',
			os.tmpdir(),
			async () => ({ effect: 'ask', reason: 'Requires approval' }),
			{ confirmAsk: async () => false },
		);
		assert.equal(result.status, 'denied');
		assert.equal(result.stdout, '');
	});

	it('fails closed on ask commands when confirmAsk callback is omitted', async () => {
		const result = await executePendingShellCommand(
			'echo should-not-run',
			os.tmpdir(),
			async () => ({ effect: 'ask', reason: 'Requires approval' }),
		);
		assert.equal(result.status, 'denied');
		assert.equal(result.stdout, '');
	});

	it('executes allowed commands safely and returns stdout/exitCode', async () => {
		const result = await executePendingShellCommand(
			'node -e "console.log(\'tarot-ok\')"',
			os.tmpdir(),
			async () => ({ effect: 'allow' }),
		);
		assert.equal(result.status, 'completed');
		assert.equal(result.exitCode, 0);
		assert.equal(result.stdout, 'tarot-ok');
	});

	it('formats follow-up prompt in PT-BR with command and output', () => {
		const prompt = buildShellOutputFollowUpPrompt('node --version', {
			status: 'completed',
			exitCode: 0,
			stdout: 'v22.0.0',
			stderr: '',
			truncated: false,
		});
		assert.match(prompt, /Executei o comando solicitado/);
		assert.match(prompt, /node --version/);
		assert.match(prompt, /v22\.0\.0/);
	});
});
