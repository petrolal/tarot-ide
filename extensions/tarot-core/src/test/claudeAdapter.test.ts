/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import './vscodeTestShim';

import * as assert from 'node:assert/strict';
import * as os from 'node:os';
import { describe, it } from 'node:test';
import { ClaudeCodeAdapter } from '../agents/adapters/claudeAdapter';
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

describe('agents.adapters.ClaudeCodeAdapter (TD-42 contract tests)', () => {
	it('builds --permission-mode per autonomy/mode and always passes stream-json', async () => {
		const cases: Array<[Partial<AgentRunRequest>, string[]]> = [
			[{ mode: 'plan' }, ['--permission-mode', 'plan']],
			[{ autonomy: 'approveForMe' }, ['--permission-mode', 'auto', '--permission-prompts', 'none']],
			[{ autonomy: 'acceptFileChanges' }, ['--permission-mode', 'acceptEdits', '--disallowedTools', 'Bash(rm *)']],
			[{ autonomy: 'supervised' }, ['--permission-mode', 'acceptEdits', '--disallowedTools', 'Bash(rm *)']],
		];

		for (const [overrides, expectedTail] of cases) {
			const scenario = setupFakeCliScenario();
			try {
				const adapter = new ClaudeCodeAdapter(() => FAKE_CLI_PATH);
				const events: AgentEvent[] = [];
				await adapter.run(baseRequest(overrides), e => events.push(e), makeTestCancellationToken().token);

				// `buildEffectivePrompt` prefixes a mode banner onto `request.prompt` for 'plan' mode,
				// so only the structural flags (not the exact prompt text) are checked here.
				const argv = scenario.readCapturedArgv();
				assert.equal(argv[0], '-p');
				assert.equal(argv[argv.indexOf('--output-format') + 1], 'stream-json');
				assert.ok(argv.includes('--verbose'));
				for (const flag of expectedTail) {
					assert.ok(argv.includes(flag), `expected ${flag} in argv for ${JSON.stringify(overrides)}: ${JSON.stringify(argv)}`);
				}
				// plan mode must never also carry the auto/acceptEdits flags, and vice-versa.
				if (overrides.mode === 'plan') {
					assert.ok(!argv.includes('acceptEdits') && !argv.includes('auto'));
				}
			} finally {
				scenario.cleanup();
			}
		}
	});

	it('passes --model and --effort only when set to a concrete value', async () => {
		const scenario = setupFakeCliScenario();
		try {
			const adapter = new ClaudeCodeAdapter(() => FAKE_CLI_PATH);
			await adapter.run(baseRequest({ model: 'opus', effort: 'xhigh' }), () => { }, makeTestCancellationToken().token);
			const argv = scenario.readCapturedArgv();
			assert.ok(argv.includes('--model') && argv[argv.indexOf('--model') + 1] === 'opus');
			assert.ok(argv.includes('--effort') && argv[argv.indexOf('--effort') + 1] === 'xhigh');
		} finally {
			scenario.cleanup();
		}

		const scenarioAuto = setupFakeCliScenario();
		try {
			const adapter = new ClaudeCodeAdapter(() => FAKE_CLI_PATH);
			await adapter.run(baseRequest({ model: 'auto', effort: 'auto' }), () => { }, makeTestCancellationToken().token);
			const argv = scenarioAuto.readCapturedArgv();
			assert.ok(!argv.includes('--model'));
			assert.ok(!argv.includes('--effort'));
		} finally {
			scenarioAuto.cleanup();
		}
	});

	it('parses a successful stream-json run into text/status/done events', async () => {
		const scenario = setupFakeCliScenario({
			stdoutLines: [
				JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hello from fake claude' }] } }),
			],
			exitCode: 0,
		});
		try {
			const adapter = new ClaudeCodeAdapter(() => FAKE_CLI_PATH);
			const events: AgentEvent[] = [];
			await adapter.run(baseRequest(), e => events.push(e), makeTestCancellationToken().token);

			assert.ok(events.some(e => e.type === 'status'));
			assert.ok(events.some(e => e.type === 'text' && e.content === 'Hello from fake claude'));
			assert.ok(!events.some(e => e.type === 'error'));
			assert.equal(events[events.length - 1].type, 'done');
		} finally {
			scenario.cleanup();
		}
	});

	it('surfaces stderr as an error event on a non-zero exit with no emitted text', async () => {
		const scenario = setupFakeCliScenario({ stderrLines: ['fatal: something broke'], exitCode: 1 });
		try {
			const adapter = new ClaudeCodeAdapter(() => FAKE_CLI_PATH);
			const events: AgentEvent[] = [];
			await adapter.run(baseRequest(), e => events.push(e), makeTestCancellationToken().token);

			const errorEvent = events.find(e => e.type === 'error');
			assert.ok(errorEvent);
			assert.match(errorEvent!.content ?? '', /something broke/);
		} finally {
			scenario.cleanup();
		}
	});

	it('emits an error and never spawns when the binary cannot be resolved', async () => {
		await withClearedPath(async () => {
			const adapter = new ClaudeCodeAdapter(() => '/nonexistent/path/to/claude');
			const events: AgentEvent[] = [];
			await adapter.run(baseRequest(), e => events.push(e), makeTestCancellationToken().token);

			assert.equal(events.length, 2);
			assert.equal(events[0].type, 'error');
			assert.equal(events[1].type, 'done');
		});
	});

	it('TAROT_REAL_CLI=1: the real "claude --help" still documents every flag this adapter emits', async t => {
		const result = await checkRealCliFlags('claude', [
			'--permission-mode', '--permission-prompts', '--effort', '--output-format', '--disallowedTools', '--model',
		]);
		if (!result.shouldRun) {
			t.skip(result.skipReason);
			return;
		}
		assert.deepEqual(result.missingFlags, [], `missing from 'claude --help' (${result.resolvedPath}): ${JSON.stringify(result.missingFlags)}`);
	});
});
