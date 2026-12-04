/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import './vscodeTestShim';

import * as assert from 'node:assert/strict';
import * as os from 'node:os';
import { describe, it } from 'node:test';
import { AgyAdapter } from '../agents/adapters/agyAdapter';
import { AgentEvent, AgentRunRequest } from '../agents/types';
import { checkRealCliFlags, FAKE_CLI_PATH, makeTestCancellationToken, setupFakeCliScenario, withClearedPath } from './fakeCliHelper';

function baseRequest(overrides: Partial<AgentRunRequest> = {}): AgentRunRequest {
	return {
		prompt: 'say hi',
		mode: 'vibe',
		autonomy: 'acceptFileChanges',
		cwd: os.tmpdir(),
		timeoutMs: 5_000,
		...overrides,
	};
}

describe('agents.adapters.AgyAdapter (TD-42 contract tests)', () => {
	it('builds --mode/--settings per autonomy/mode and ends with --print=<prompt>', async () => {
		const cases: Array<[Partial<AgentRunRequest>, string[], string[]]> = [
			[{ mode: 'plan' }, ['--mode', 'plan'], ['--dangerously-skip-permissions']],
			[{ autonomy: 'approveForMe' }, ['--dangerously-skip-permissions'], ['--mode', 'plan']],
			[{ autonomy: 'acceptFileChanges' }, ['--mode', 'accept-edits'], ['--dangerously-skip-permissions']],
		];

		for (const [overrides, mustInclude, mustExclude] of cases) {
			const scenario = setupFakeCliScenario();
			try {
				const adapter = new AgyAdapter(() => FAKE_CLI_PATH);
				await adapter.run(baseRequest(overrides), () => { }, makeTestCancellationToken().token);

				// `buildEffectivePrompt` prefixes a mode banner onto `request.prompt` for 'plan' mode,
				// so only the structural flags (not the exact prompt text) are checked here.
				const argv = scenario.readCapturedArgv();
				assert.deepEqual(argv.slice(0, 2), ['--output-format', 'stream-json']);
				assert.ok(argv[argv.length - 1].startsWith('--print='));
				assert.ok(argv.includes('--settings') === (overrides.autonomy !== 'approveForMe'));
				for (const flag of mustInclude) {
					assert.ok(argv.includes(flag), `expected ${flag} for ${JSON.stringify(overrides)}: ${JSON.stringify(argv)}`);
				}
				for (const flag of mustExclude) {
					assert.ok(!argv.includes(flag), `did not expect ${flag} for ${JSON.stringify(overrides)}: ${JSON.stringify(argv)}`);
				}
			} finally {
				scenario.cleanup();
			}
		}
	});

	it('passes --model and --effort only when set to a concrete value', async () => {
		const scenario = setupFakeCliScenario();
		try {
			const adapter = new AgyAdapter(() => FAKE_CLI_PATH);
			await adapter.run(baseRequest({ model: 'claude-4', effort: 'low' }), () => { }, makeTestCancellationToken().token);
			const argv = scenario.readCapturedArgv();
			assert.ok(argv.includes('--model') && argv[argv.indexOf('--model') + 1] === 'claude-4');
			assert.ok(argv.includes('--effort') && argv[argv.indexOf('--effort') + 1] === 'low');
		} finally {
			scenario.cleanup();
		}
	});

	it('parses a successful "event":"result" run into a text event', async () => {
		const scenario = setupFakeCliScenario({
			stdoutLines: [JSON.stringify({ event: 'result', result: { status: 'OK', response: 'Hello from fake agy' } })],
			exitCode: 0,
		});
		try {
			const adapter = new AgyAdapter(() => FAKE_CLI_PATH);
			const events: AgentEvent[] = [];
			await adapter.run(baseRequest(), e => events.push(e), makeTestCancellationToken().token);

			assert.ok(events.some(e => e.type === 'text' && e.content === 'Hello from fake agy'));
			assert.ok(!events.some(e => e.type === 'error'));
			assert.equal(events[events.length - 1].type, 'done');
		} finally {
			scenario.cleanup();
		}
	});

	it('surfaces denied_actions as an actionable error event', async () => {
		const scenario = setupFakeCliScenario({
			stdoutLines: [JSON.stringify({ event: 'result', result: { status: 'OK', denied_actions: [{ display_name: 'run_command' }] } })],
			exitCode: 0,
		});
		try {
			const adapter = new AgyAdapter(() => FAKE_CLI_PATH);
			const events: AgentEvent[] = [];
			await adapter.run(baseRequest(), e => events.push(e), makeTestCancellationToken().token);

			const errorEvent = events.find(e => e.type === 'error');
			assert.ok(errorEvent);
			assert.match(errorEvent!.content ?? '', /run_command/);
		} finally {
			scenario.cleanup();
		}
	});

	it('emits an error and never spawns when the binary cannot be resolved', async () => {
		await withClearedPath(async () => {
			const adapter = new AgyAdapter(() => '/nonexistent/path/to/agy');
			const events: AgentEvent[] = [];
			await adapter.run(baseRequest(), e => events.push(e), makeTestCancellationToken().token);

			assert.equal(events.length, 2);
			assert.equal(events[0].type, 'error');
			assert.equal(events[1].type, 'done');
		});
	});

	it('TAROT_REAL_CLI=1: the real "agy --help" still documents every flag this adapter emits', async t => {
		const result = await checkRealCliFlags('agy', [
			'--mode', '--settings', '--dangerously-skip-permissions', '--print', '--effort', '--output-format', '--model',
		]);
		if (!result.shouldRun) {
			t.skip(result.skipReason);
			return;
		}
		assert.deepEqual(result.missingFlags, [], `missing from 'agy --help' (${result.resolvedPath}): ${JSON.stringify(result.missingFlags)}`);
	});
});
