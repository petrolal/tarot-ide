/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import './vscodeTestShim';

import * as assert from 'node:assert/strict';
import * as os from 'node:os';
import { describe, it } from 'node:test';
import { CodexAdapter } from '../agents/adapters/codexAdapter';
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

describe('agents.adapters.CodexAdapter (TD-42 contract tests)', () => {
	it('always passes exec --json --skip-git-repo-check with "-" as the last arg and delivers prompt via stdin', async () => {
		const scenario = setupFakeCliScenario();
		try {
			const adapter = new CodexAdapter(() => FAKE_CLI_PATH);
			await adapter.run(baseRequest(), () => { }, makeTestCancellationToken().token);
			const argv = scenario.readCapturedArgv();
			assert.deepEqual(argv.slice(0, 3), ['exec', '--json', '--skip-git-repo-check']);
			assert.equal(argv[argv.length - 1], '-');
			assert.ok(!argv.includes('say hi'), 'prompt should be delivered via stdin, not argv');
			assert.equal(scenario.readCapturedStdin(), 'say hi');
		} finally {
			scenario.cleanup();
		}
	});

	it('adds no sandbox flag in plan mode, --approve-for-me for approveForMe, --sandbox workspace-write otherwise', async () => {
		const cases: Array<[Partial<AgentRunRequest>, string[]]> = [
			[{ mode: 'plan' }, []],
			[{ autonomy: 'approveForMe' }, ['--approve-for-me']],
			[{ autonomy: 'acceptFileChanges' }, ['--sandbox', 'workspace-write']],
		];
		for (const [overrides, expected] of cases) {
			const scenario = setupFakeCliScenario();
			try {
				const adapter = new CodexAdapter(() => FAKE_CLI_PATH);
				await adapter.run(baseRequest(overrides), () => { }, makeTestCancellationToken().token);
				const argv = scenario.readCapturedArgv();
				assert.ok(!argv.includes('--approve-for-me') || expected.includes('--approve-for-me'));
				assert.ok(!argv.includes('--sandbox') || expected.includes('--sandbox'));
				for (const flag of expected) {
					assert.ok(argv.includes(flag), `expected ${flag} for ${JSON.stringify(overrides)}: ${JSON.stringify(argv)}`);
				}
			} finally {
				scenario.cleanup();
			}
		}
	});

	it('maps reasoning effort to model_reasoning_effort, with "max" downgraded to "xhigh" (codex has no "max")', async () => {
		const scenario = setupFakeCliScenario();
		try {
			const adapter = new CodexAdapter(() => FAKE_CLI_PATH);
			await adapter.run(baseRequest({ effort: 'max', model: 'gpt-5-codex' }), () => { }, makeTestCancellationToken().token);
			const argv = scenario.readCapturedArgv();
			assert.ok(argv.includes('--config') && argv[argv.indexOf('--config') + 1] === 'model_reasoning_effort=xhigh');
			assert.ok(argv.includes('-m') && argv[argv.indexOf('-m') + 1] === 'gpt-5-codex');
		} finally {
			scenario.cleanup();
		}

		const scenarioHigh = setupFakeCliScenario();
		try {
			const adapter = new CodexAdapter(() => FAKE_CLI_PATH);
			await adapter.run(baseRequest({ effort: 'high' }), () => { }, makeTestCancellationToken().token);
			const argv = scenarioHigh.readCapturedArgv();
			assert.ok(argv.includes('model_reasoning_effort=high'));
		} finally {
			scenarioHigh.cleanup();
		}
	});

	it('parses item.completed (agent_message, command_execution) and turn.completed events', async () => {
		const scenario = setupFakeCliScenario({
			stdoutLines: [
				JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Hello from fake codex' } }),
				JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'ls' } }),
				JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5, cached_input_tokens: 0 } }),
			],
			exitCode: 0,
		});
		try {
			const adapter = new CodexAdapter(() => FAKE_CLI_PATH);
			const events: AgentEvent[] = [];
			await adapter.run(baseRequest(), e => events.push(e), makeTestCancellationToken().token);

			assert.ok(events.some(e => e.type === 'text' && e.content === 'Hello from fake codex'));
			assert.ok(events.some(e => e.type === 'tool_start' && e.toolName === 'shell: ls'));
			assert.ok(events.some(e => e.type === 'tool_end' && e.toolName === 'shell: ls'));
			assert.ok(events.some(e => e.type === 'status' && (e.metadata?.turnUsage as { totalTokens?: number } | undefined)?.totalTokens === 15));
			assert.ok(!events.some(e => e.type === 'error'));
		} finally {
			scenario.cleanup();
		}
	});

	it('emits an error and never spawns when the binary cannot be resolved', async () => {
		await withClearedPath(async () => {
			const adapter = new CodexAdapter(() => '/nonexistent/path/to/codex');
			const events: AgentEvent[] = [];
			await adapter.run(baseRequest(), e => events.push(e), makeTestCancellationToken().token);

			assert.equal(events.length, 2);
			assert.equal(events[0].type, 'error');
			assert.equal(events[1].type, 'done');
		});
	});

	it('delivers prompts exceeding 131,072 bytes via stdin without E2BIG', async () => {
		const largePrompt = 'x'.repeat(140_000);
		const scenario = setupFakeCliScenario({
			stdoutLines: [
				JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'ok' } }),
			],
			exitCode: 0,
		});
		try {
			const adapter = new CodexAdapter(() => FAKE_CLI_PATH);
			const events: AgentEvent[] = [];
			await adapter.run(baseRequest({ prompt: largePrompt }), e => events.push(e), makeTestCancellationToken().token);

			const argv = scenario.readCapturedArgv();
			assert.equal(argv[argv.length - 1], '-');
			assert.ok(!argv.includes(largePrompt), 'large prompt must not appear in argv');
			assert.equal(scenario.readCapturedStdin(), largePrompt);
			assert.ok(!events.some(e => e.type === 'error'));
			assert.ok(events.some(e => e.type === 'text' && e.content === 'ok'));
		} finally {
			scenario.cleanup();
		}
	});

	it('TAROT_REAL_CLI=1: the real "codex exec --help" still documents every flag this adapter emits', async t => {
		const result = await checkRealCliFlags(
			'codex',
			['--skip-git-repo-check', '--json', '--approve-for-me', '--sandbox', '--config', '--model'],
			['exec', '--help'],
		);
		if (!result.shouldRun) {
			t.skip(result.skipReason);
			return;
		}
		assert.deepEqual(result.missingFlags, [], `missing from 'codex exec --help' (${result.resolvedPath}): ${JSON.stringify(result.missingFlags)}`);
	});
});
