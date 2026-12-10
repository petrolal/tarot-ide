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
	detectGitPushTransition,
	expandGitHookPrompt,
	GitEventSnapshot,
	KeyedHookQueue,
	MAX_INLINE_HOOK_OUTPUT_CHARS,
	parseStructuredHookStdout,
	persistLongHookOutputIfNeeded,
	resolveHookConfirmConfig,
	runGitEventHooks,
	runHooksForTrigger,
	selectHooksForGitEvent,
	selectHooksForTrigger,
	TarotHookEngine,
} from '../hooks/hookEngine';
import { expandHookCommandTemplate, HookCommandOutcome, HookRunContext } from '../hooks/hookRunner';
import { HookDefinition, parseHookFile } from '../hooks/hookTypes';

function makeHook(overrides: Partial<HookDefinition>): HookDefinition {
	return {
		id: 'file#hook',
		name: 'hook',
		enabled: true,
		trigger: 'PostFileSave',
		timeout: 60,
		action: { type: 'command', command: 'echo noop' },
		scope: 'workspace',
		sourceFile: 'file',
		...overrides,
	};
}

describe('hookEngine.selectHooksForTrigger', () => {
	it('filters by enabled + trigger, and applies the matcher regex against matchInput', () => {
		const hooks = [
			makeHook({ name: 'a', trigger: 'PostFileSave', matcher: '\\.ts$' }),
			makeHook({ name: 'b', trigger: 'PostFileSave', matcher: '\\.md$' }),
			makeHook({ name: 'c', trigger: 'PostFileSave', enabled: false }),
			makeHook({ name: 'd', trigger: 'Stop' }),
		];
		const selected = selectHooksForTrigger(hooks, 'PostFileSave', 'src/index.ts');
		assert.deepEqual(selected.map(h => h.name), ['a']);
	});

	it('matches hooks without a matcher unconditionally', () => {
		const hooks = [makeHook({ name: 'always', matcher: undefined })];
		assert.equal(selectHooksForTrigger(hooks, 'PostFileSave').length, 1);
		assert.equal(selectHooksForTrigger(hooks, 'PostFileSave', 'anything.ts').length, 1);
	});
});

describe('hookEngine.runHooksForTrigger', () => {
	it('returns blocked with the denying hook on exit 2, without running later hooks', async () => {
		const hooks = [
			makeHook({ name: 'deny', trigger: 'PreToolUse' }),
			makeHook({ name: 'never-runs', trigger: 'PreToolUse' }),
		];
		const calls: string[] = [];
		const fakeRun = async (command: string): Promise<HookCommandOutcome> => {
			calls.push(command);
			return { kind: 'block', stderr: 'denied by policy' };
		};
		const summary = await runHooksForTrigger(hooks, 'PreToolUse', { cwd: '/ws' }, { runCommand: fakeRun });
		assert.equal(summary.blocked, true);
		assert.equal(summary.blockedBy?.name, 'deny');
		assert.equal(summary.blockReason, 'denied by policy');
		assert.deepEqual(calls, ['echo noop']);
	});

	it('collects stdout from exit-0 command hooks into contextAppend', async () => {
		const hooks = [makeHook({ name: 'ctx', trigger: 'PromptSubmit' })];
		const fakeRun = async (): Promise<HookCommandOutcome> => ({ kind: 'ok', stdout: 'extra context' });
		const summary = await runHooksForTrigger(hooks, 'PromptSubmit', { cwd: '/ws' }, { runCommand: fakeRun });
		assert.equal(summary.blocked, false);
		assert.match(summary.contextAppend[0], /extra context/);
	});

	it('inlines agent-action prompts for PromptSubmit instead of queuing them as separate turns', async () => {
		const hooks = [makeHook({ name: 'inject', trigger: 'PromptSubmit', action: { type: 'agent', prompt: 'Siga as regras X.' } })];
		const summary = await runHooksForTrigger(hooks, 'PromptSubmit', { cwd: '/ws' }, { inlineAgentPrompts: true });
		assert.equal(summary.agentActions.length, 0);
		assert.match(summary.contextAppend[0], /Siga as regras X\./);
	});

	it('queues agent-action prompts as separate turns for non-PromptSubmit triggers', async () => {
		const hooks = [makeHook({ name: 'followup', trigger: 'Stop', action: { type: 'agent', prompt: 'Rode os testes.' } })];
		const summary = await runHooksForTrigger(hooks, 'Stop', { cwd: '/ws' });
		assert.equal(summary.contextAppend.length, 0);
		assert.equal(summary.agentActions.length, 1);
		assert.equal(summary.agentActions[0].prompt, 'Rode os testes.');
	});

	it('records a warning (without blocking) on a non-zero, non-2 exit code', async () => {
		const hooks = [makeHook({ name: 'flaky', trigger: 'Stop' })];
		const fakeRun = async (): Promise<HookCommandOutcome> => ({ kind: 'warn', stderr: 'boom', exitCode: 1 });
		const summary = await runHooksForTrigger(hooks, 'Stop', { cwd: '/ws' }, { runCommand: fakeRun });
		assert.equal(summary.blocked, false);
		assert.equal(summary.warnings.length, 1);
		assert.match(summary.warnings[0].message, /boom/);
	});
});

describe('hookEngine.KeyedHookQueue', () => {
	it('coalesces rapid consecutive saves for the same key into a single run', async () => {
		const queue = new KeyedHookQueue(25);
		let runs = 0;
		const run = async () => { runs++; };
		queue.enqueue('PostFileSave:/a.ts', run);
		queue.enqueue('PostFileSave:/a.ts', run);
		queue.enqueue('PostFileSave:/a.ts', run);
		await new Promise(r => setTimeout(r, 80));
		queue.dispose();
		assert.equal(runs, 1);
	});

	it('never runs two executions for the same key concurrently and runs one trailing pass', async () => {
		const queue = new KeyedHookQueue(15);
		let active = 0;
		let maxConcurrent = 0;
		let completed = 0;
		const task = async () => {
			active++;
			maxConcurrent = Math.max(maxConcurrent, active);
			await new Promise(r => setTimeout(r, 40));
			active--;
			completed++;
		};
		queue.enqueue('PostFileSave:/a.ts', task);
		await new Promise(r => setTimeout(r, 25)); // first run is now in flight
		queue.enqueue('PostFileSave:/a.ts', task);
		queue.enqueue('PostFileSave:/a.ts', task);
		await new Promise(r => setTimeout(r, 150));
		queue.dispose();
		assert.equal(maxConcurrent, 1);
		assert.equal(completed, 2);
	});
});

describe('hookEngine.TarotHookEngine load error reporting', () => {
	it('reports malformed hook files once per error set and clears once fixed', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-hooks-err-'));
		const hooksDir = path.join(tmp, '.tarot', 'hooks');
		await fs.mkdir(hooksDir, { recursive: true });
		const badFile = path.join(hooksDir, 'broken.json');
		await fs.writeFile(badFile, '{ not valid json', 'utf8');

		const reported: Array<{ filePath: string; count: number }> = [];
		const engine = new TarotHookEngine((filePath, errors) => {
			if (filePath === badFile) {
				reported.push({ filePath, count: errors.length });
			}
		});

		try {
			await engine.discoverFiles(tmp, true);
			await engine.discoverFiles(tmp, true); // unchanged error set -> deduplicated
			assert.equal(reported.length, 1);

			// Fix the file -> clears tracked error state
			await fs.writeFile(badFile, JSON.stringify({ version: 'v1', hooks: [] }), 'utf8');
			await engine.discoverFiles(tmp, true);
			assert.equal(reported.length, 1);

			// Break again -> reported again
			await fs.writeFile(badFile, '{ broken again', 'utf8');
			await engine.discoverFiles(tmp, true);
			assert.equal(reported.length, 2);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('skips workspace hooks when trusted is false even if workspaceRoot is provided (TD-16)', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-hooks-trust-'));
		const hooksDir = path.join(tmp, '.tarot', 'hooks');
		await fs.mkdir(hooksDir, { recursive: true });
		const hookFile = path.join(hooksDir, 'ws.json');
		await fs.writeFile(
			hookFile,
			JSON.stringify({
				version: 'v1',
				hooks: [{
					name: 'ws-trust-test-hook',
					enabled: true,
					trigger: 'PromptSubmit',
					action: { type: 'agent', prompt: 'hello' },
				}],
			}),
			'utf8',
		);

		try {
			const engine = new TarotHookEngine();
			const untrustedFiles = await engine.discoverFiles(tmp, false);
			assert.equal(untrustedFiles.some(f => f.scope === 'workspace'), false);
			const untrustedHooks = await engine.discover(tmp, false);
			assert.equal(untrustedHooks.some(h => h.name === 'ws-trust-test-hook'), false);

			const trustedHooks = await engine.discover(tmp, true);
			assert.equal(trustedHooks.some(h => h.name === 'ws-trust-test-hook' && h.scope === 'workspace'), true);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});

describe('hookEngine M6.14 (long output offload) & M6.14b (SubagentStop)', () => {
	it('offloads stdout > 3,000 chars to .tarot/hooks/output/<timestamp>-<hook>.log and returns path + truncated tail', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-hooks-out-'));
		try {
			const header = 'HEAD_MARKER_'.repeat(300); // 3,600 chars
			const tailMarker = 'FINAL_TAIL_SUMMARY_OK';
			const longStdout = `${header}\n${tailMarker}`;
			assert.ok(longStdout.length > MAX_INLINE_HOOK_OUTPUT_CHARS);

			const hooks = [makeHook({ name: 'Run Lint Suite', trigger: 'Stop' })];
			const fakeRun = async (): Promise<HookCommandOutcome> => ({ kind: 'ok', stdout: longStdout });
			const summary = await runHooksForTrigger(hooks, 'Stop', { cwd: tmp }, { runCommand: fakeRun });

			assert.equal(summary.blocked, false);
			assert.equal(summary.contextAppend.length, 1);
			const appended = summary.contextAppend[0];
			assert.ok(appended.includes('.tarot/hooks/output/'), 'expected relative log path in context');
			assert.ok(appended.includes(tailMarker), 'expected truncated tail in context');
			assert.ok(appended.length < longStdout.length, 'expected inline context to be shorter than raw stdout');

			const outDir = path.join(tmp, '.tarot', 'hooks', 'output');
			const files = await fs.readdir(outDir);
			assert.equal(files.length, 1);
			assert.match(files[0], /-run-lint-suite\.log$/);
			const saved = await fs.readFile(path.join(outDir, files[0]), 'utf8');
			assert.equal(saved, longStdout);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('keeps stdout <= 3,000 chars inline without creating .tarot/hooks/output/', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-hooks-short-'));
		try {
			const exact = 'x'.repeat(MAX_INLINE_HOOK_OUTPUT_CHARS);
			const res = await persistLongHookOutputIfNeeded(tmp, 'short-hook', exact);
			assert.equal(res.truncated, false);
			assert.equal(res.savedFilePath, undefined);
			assert.equal(res.text, exact);
			await assert.rejects(() => fs.access(path.join(tmp, '.tarot', 'hooks', 'output')));
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('parses and runs SubagentStop hooks matching the sub-agent ID (M6.14b)', async () => {
		const raw = {
			version: 'v1',
			hooks: [
				{
					name: 'validate-impl',
					enabled: true,
					trigger: 'SubagentStop',
					matcher: '^impl$',
					action: { type: 'command', command: 'echo ok' },
				},
			],
		};
		const parsed = parseHookFile(raw, '/ws/.tarot/hooks/subagent.json', 'workspace');
		assert.equal(parsed.errors.length, 0);
		assert.equal(parsed.hooks.length, 1);
		assert.equal(parsed.hooks[0].trigger, 'SubagentStop');

		const nonMatching = await runHooksForTrigger(
			parsed.hooks,
			'SubagentStop',
			{ cwd: '/ws', tool_name: 'gather' },
			{ matchInput: 'gather', runCommand: async () => ({ kind: 'ok', stdout: 'should not run' }) },
		);
		assert.equal(nonMatching.contextAppend.length, 0);

		const matching = await runHooksForTrigger(
			parsed.hooks,
			'SubagentStop',
			{ cwd: '/ws', tool_name: 'impl' },
			{ matchInput: 'impl', runCommand: async () => ({ kind: 'ok', stdout: 'validated-by-hook' }) },
		);
		assert.equal(matching.contextAppend.length, 1);
		assert.match(matching.contextAppend[0], /validated-by-hook/);
	});

	it('resolves confirmCommand JSON overrides (skip, dynamic question/options, block, fallback) (M7.8)', async () => {
		const baseHook = makeHook({
			name: 'stop-confirm',
			trigger: 'Stop',
			action: {
				type: 'command',
				command: 'echo fallback',
				confirm: {
					question: 'Static question?',
					options: [{ id: 'run', label: 'Run', run: 'echo static' }],
					confirmCommand: 'node check.js',
				},
			},
		});

		const skipped = await resolveHookConfirmConfig(
			baseHook,
			{ cwd: '/ws', hook_event_name: 'Stop' },
			async () => ({ kind: 'ok', stdout: JSON.stringify({ skip: true }) }),
		);
		assert.equal(skipped.skip, true);

		const dynamic = await resolveHookConfirmConfig(
			baseHook,
			{ cwd: '/ws', hook_event_name: 'Stop' },
			async () => ({
				kind: 'ok',
				stdout: JSON.stringify({ question: 'Dynamic deploy?', options: [{ id: 'deploy', label: 'Deploy now', run: 'pnpm deploy' }] }),
			}),
		);
		assert.equal(dynamic.skip, false);
		if (!dynamic.skip) {
			assert.equal(dynamic.confirm.question, 'Dynamic deploy?');
			assert.deepEqual(dynamic.confirm.options, [{ id: 'deploy', label: 'Deploy now', run: 'pnpm deploy' }]);
		}

		const blocked = await resolveHookConfirmConfig(
			baseHook,
			{ cwd: '/ws', hook_event_name: 'Stop' },
			async () => ({ kind: 'block', stdout: '', stderr: 'blocked by policy' }),
		);
		assert.equal(blocked.skip, true);

		const badJson = await resolveHookConfirmConfig(
			baseHook,
			{ cwd: '/ws', hook_event_name: 'Stop' },
			async () => ({ kind: 'ok', stdout: 'not-json' }),
		);
		assert.equal(badJson.skip, false);
		if (!badJson.skip) {
			assert.equal(badJson.confirm.question, 'Static question?');
			assert.ok(badJson.warning);
		}
	});

	it('executes SessionStart, SessionEnd, and PermissionRequest hooks through runHooksForTrigger (M7.8)', async () => {
		const hooks = [
			makeHook({ name: 'on-start', trigger: 'SessionStart', action: { type: 'command', command: 'echo started' } }),
			makeHook({ name: 'on-end', trigger: 'SessionEnd', action: { type: 'command', command: 'echo ended' } }),
			makeHook({ name: 'perm-guard', trigger: 'PermissionRequest', matcher: '^write_', action: { type: 'command', command: 'exit 2' } }),
		];

		const start = await runHooksForTrigger(hooks, 'SessionStart', { cwd: '/ws', session_id: 's1' }, {
			runCommand: async () => ({ kind: 'ok', stdout: 'env=staging' }),
		});
		assert.equal(start.blocked, false);
		assert.match(start.contextAppend[0], /env=staging/);

		let endCalled = false;
		const end = await runHooksForTrigger(hooks, 'SessionEnd', { cwd: '/ws', session_id: 's1' }, {
			runCommand: async () => { endCalled = true; return { kind: 'ok', stdout: '' }; },
		});
		assert.equal(end.blocked, false);
		assert.equal(endCalled, true);

		const permBlocked = await runHooksForTrigger(hooks, 'PermissionRequest', { cwd: '/ws', tool_name: 'write_file' }, {
			matchInput: 'write_file',
			runCommand: async () => ({ kind: 'block', stdout: '', stderr: 'Blocked by org hook' }),
		});
		assert.equal(permBlocked.blocked, true);
		assert.match(permBlocked.blockReason ?? '', /Blocked by org hook/);
	});
});

describe('hookEngine M6.26 (Git/PR event automations: on:pre-commit, on:push, on:pull_request)', () => {
	const baseSnapshot: GitEventSnapshot = {
		branch: 'release/v2',
		headSha: 'abc1234',
		upstream: 'origin/release/v2',
		upstreamSha: 'abc1234',
		changedFiles: ['src/app.ts', 'README.md'],
		stagedFiles: ['src/staged.ts'],
		prNumber: 42,
		prBaseBranch: 'tarot-main',
	};

	it('parses spaced and canonical Git/PR triggers and matches against branch, upstream, or changed/staged files', () => {
		const raw = {
			version: 'v1',
			hooks: [
				{ name: 'release-push', trigger: 'on: push', matcher: '^release/', action: { type: 'command', command: 'echo release' } },
				{ name: 'main-only-push', trigger: 'on:push', matcher: '^main$', action: { type: 'command', command: 'echo main' } },
				{ name: 'staged-ts-precommit', trigger: 'on: pre-commit', matcher: 'staged\\.ts$', action: { type: 'command', command: 'pnpm test' } },
				{ name: 'pr-review', trigger: 'on: pull_request', action: { type: 'agent', prompt: 'Revise PR #{{pr}} na branch {{branch}} ({{sha}}): {{files}}' } },
			],
		};
		const parsed = parseHookFile(raw, '/ws/.tarot/hooks/git.json', 'workspace');
		assert.equal(parsed.errors.length, 0);
		assert.equal(parsed.hooks.length, 4);
		assert.deepEqual(parsed.hooks.map(h => h.trigger), ['on:push', 'on:push', 'on:pre-commit', 'on:pull_request']);

		assert.deepEqual(selectHooksForGitEvent(parsed.hooks, 'on:push', baseSnapshot).map(h => h.name), ['release-push']);
		assert.deepEqual(selectHooksForGitEvent(parsed.hooks, 'on:pre-commit', baseSnapshot).map(h => h.name), ['staged-ts-precommit']);
		assert.deepEqual(selectHooksForGitEvent(parsed.hooks, 'on:pull_request', baseSnapshot).map(h => h.name), ['pr-review']);
	});

	it('never executes Git/PR hooks in untrusted workspaces or non-Git directories', async () => {
		const hooks = [makeHook({ name: 'push-gate', trigger: 'on:push' })];
		let calls = 0;
		const spy = async (): Promise<HookCommandOutcome> => { calls++; return { kind: 'ok', stdout: 'ran' }; };

		const untrusted = await runGitEventHooks(hooks, 'on:push', '/ws', baseSnapshot, { trusted: false, isGitRepo: true, runCommand: spy });
		assert.equal(untrusted.blocked, false);
		assert.equal(untrusted.contextAppend.length, 0);
		assert.equal(calls, 0);

		const nonGit = await runGitEventHooks(hooks, 'on:push', '/ws', baseSnapshot, { trusted: true, isGitRepo: false, runCommand: spy });
		assert.equal(nonGit.blocked, false);
		assert.equal(nonGit.contextAppend.length, 0);
		assert.equal(calls, 0);
	});

	it('passes Git/PR metadata on HookRunContext, blocks on exit 2, and expands agent prompt templates safely', async () => {
		const hooks = [
			makeHook({ name: 'pr-cmd', trigger: 'on:pull_request', action: { type: 'command', command: 'pnpm test' } }),
			makeHook({ name: 'pr-agent', trigger: 'on:pull_request', action: { type: 'agent', prompt: 'PR #{{pr}} em {{branch}} ({{sha}}) arquivos={{files}}' } }),
		];
		const seenContexts: HookRunContext[] = [];
		const okSummary = await runGitEventHooks(hooks, 'on:pull_request', '/ws', baseSnapshot, {
			trusted: true,
			isGitRepo: true,
			runCommand: async (_cmd, ctx) => {
				seenContexts.push(ctx);
				return { kind: 'ok', stdout: 'tests green' };
			},
		});
		assert.equal(okSummary.blocked, false);
		assert.equal(seenContexts.length, 1);
		assert.equal(seenContexts[0].hook_event_name, 'on:pull_request');
		assert.equal(seenContexts[0].git_branch, 'release/v2');
		assert.equal(seenContexts[0].git_head_sha, 'abc1234');
		assert.equal(seenContexts[0].pr_number, 42);
		assert.deepEqual(seenContexts[0].git_changed_files, ['src/app.ts', 'README.md']);
		assert.equal(okSummary.agentActions.length, 1);
		assert.equal(okSummary.agentActions[0].prompt, 'PR #42 em release/v2 (abc1234) arquivos=src/app.ts, README.md');

		// Special `$` characters in branch/file names are preserved literally (no regex replacement corruption).
		const dollarPrompt = expandGitHookPrompt('Branch {{branch}}', 'on:push', { ...baseSnapshot, branch: 'feat/$&_test' });
		assert.equal(dollarPrompt, 'Branch feat/$&_test');

		// Exit 2 blocks and prevents later hooks from running.
		const blocked = await runGitEventHooks(hooks, 'on:pull_request', '/ws', baseSnapshot, {
			trusted: true,
			isGitRepo: true,
			runCommand: async () => ({ kind: 'block', stderr: 'lint failed' }),
		});
		assert.equal(blocked.blocked, true);
		assert.equal(blocked.blockedBy?.name, 'pr-cmd');
		assert.equal(blocked.agentActions.length, 0);
	});

	it('detects a Git push transition only when upstreamSha advances to match headSha', () => {
		const beforePush: GitEventSnapshot = { ...baseSnapshot, headSha: 'new111', upstreamSha: 'old000' };
		const afterPush: GitEventSnapshot = { ...baseSnapshot, headSha: 'new111', upstreamSha: 'new111' };
		const stillBehind: GitEventSnapshot = { ...baseSnapshot, headSha: 'new222', upstreamSha: 'old000' };

		assert.equal(detectGitPushTransition(undefined, afterPush), false);
		assert.equal(detectGitPushTransition(beforePush, afterPush), true);
		assert.equal(detectGitPushTransition(afterPush, afterPush), false);
		assert.equal(detectGitPushTransition(beforePush, stillBehind), false);
	});
});

describe('hookEngine KI-04 & KI-07 (Kiro hooks discovery, legacy .kiro.hook, aliases & {{filePath}})', () => {
	it('normalizes PreTaskExec/PostTaskExec aliases, parses legacy .kiro.hook, and shell-quotes {{filePath}}/{{file}}', () => {
		const v1Alias = parseHookFile({
			version: 'v1',
			hooks: [
				{ name: 'pre-task', trigger: 'PreTaskExec', action: { type: 'command', command: 'echo pre' } },
				{ name: 'post-task', trigger: 'PostTaskExec', action: { type: 'command', command: 'echo post' } },
			],
		}, '/ws/.kiro/hooks/tasks.json', 'workspace');
		assert.equal(v1Alias.errors.length, 0);
		assert.deepEqual(v1Alias.hooks.map(h => h.trigger), ['PreTaskExecution', 'PostTaskExecution']);

		const legacyKiro = parseHookFile({
			name: 'Lint TS on save',
			version: '1',
			enabled: true,
			when: { type: 'fileEdited', patterns: ['src/**/*.ts', '*.tsx'] },
			then: { type: 'runCommand', command: 'prettier --write {{filePath}}' },
		}, '/ws/.kiro/hooks/lint.kiro.hook', 'workspace');
		assert.equal(legacyKiro.errors.length, 0);
		assert.equal(legacyKiro.migrated, true);
		assert.equal(legacyKiro.hooks.length, 1);
		assert.equal(legacyKiro.hooks[0].trigger, 'PostFileSave');
		assert.equal(legacyKiro.hooks[0].action.type, 'command');
		assert.equal(selectHooksForTrigger(legacyKiro.hooks, 'PostFileSave', 'src/a/b.ts').length, 1);
		assert.equal(selectHooksForTrigger(legacyKiro.hooks, 'PostFileSave', 'README.md').length, 0);

		// Safe shell-quoting prevents metacharacter injection in {{filePath}} / {{file}}
		const expanded = expandHookCommandTemplate('prettier --write "{{filePath}}" && echo {{file}}', { file_path: "src/it's;rm -rf.ts" }, false);
		assert.equal(expanded, `prettier --write 'src/it'\\''s;rm -rf.ts' && echo 'src/it'\\''s;rm -rf.ts'`);
	});

	it('discovers .kiro/hooks/ and ~/.kiro/hooks/ (*.json + *.kiro.hook) with .tarot/ > .kiro/ precedence and Workspace Trust', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-kiro-hooks-'));
		try {
			const globalTarot = path.join(tmp, 'home-tarot-hooks');
			const globalKiro = path.join(tmp, 'home-kiro-hooks');
			const ws = path.join(tmp, 'ws');
			await fs.mkdir(globalTarot, { recursive: true });
			await fs.mkdir(globalKiro, { recursive: true });
			await fs.mkdir(path.join(ws, '.tarot', 'hooks'), { recursive: true });
			await fs.mkdir(path.join(ws, '.kiro', 'hooks'), { recursive: true });

			await fs.writeFile(
				path.join(globalKiro, 'global.json'),
				JSON.stringify({ version: 'v1', hooks: [{ name: 'global-kiro-hook', trigger: 'Stop', action: { type: 'command', command: 'echo g' } }] }),
				'utf8',
			);
			await fs.writeFile(
				path.join(ws, '.tarot', 'hooks', 'shared.json'),
				JSON.stringify({ version: 'v1', hooks: [{ name: 'Shared Lint', trigger: 'PostFileSave', action: { type: 'command', command: 'echo tarot' } }] }),
				'utf8',
			);
			await fs.writeFile(
				path.join(ws, '.kiro', 'hooks', 'shared.json'),
				JSON.stringify({ version: 'v1', hooks: [{ name: 'Shared Lint', trigger: 'PostFileSave', action: { type: 'command', command: 'echo kiro' } }] }),
				'utf8',
			);
			await fs.writeFile(
				path.join(ws, '.kiro', 'hooks', 'legacy.kiro.hook'),
				JSON.stringify({ name: 'Legacy Kiro', version: '1', when: { type: 'fileCreated', patterns: ['*.ts'] }, then: { type: 'askAgent', prompt: 'Check header' } }),
				'utf8',
			);

			class IsolatedHookEngine extends TarotHookEngine {
				override getGlobalHooksDir(): string { return globalTarot; }
				override getGlobalKiroHooksDir(): string { return globalKiro; }
			}
			const engine = new IsolatedHookEngine();

			const hooks = await engine.discover(ws, true, { includeKiro: true });
			assert.equal(hooks.some(h => h.name === 'global-kiro-hook' && h.scope === 'global'), true);
			assert.equal(hooks.some(h => h.name === 'Legacy Kiro' && h.trigger === 'PostFileCreate'), true);
			const shared = hooks.filter(h => h.name === 'Shared Lint');
			assert.equal(shared.length, 1);
			assert.equal(shared[0].action.command, 'echo tarot');

			// Untrusted skips workspace .kiro/hooks/
			const untrusted = await engine.discover(ws, false, { includeKiro: true });
			assert.equal(untrusted.some(h => h.scope === 'workspace'), false);

			// includeKiro: false skips all Kiro hooks
			const tarotOnly = await engine.discover(ws, true, { includeKiro: false });
			assert.equal(tarotOnly.some(h => h.name === 'global-kiro-hook' || h.name === 'Legacy Kiro'), false);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});

describe('KI-23 — Structured JSON stdout for command hooks', () => {
	it('parses structured hook JSON (continue, suppressOutput, systemMessage, additionalContext, hookSpecificOutput) and ignores plain JSON', () => {
		assert.equal(parseStructuredHookStdout('plain text'), undefined);
		assert.equal(parseStructuredHookStdout('{"version":"1.0.0"}'), undefined);

		const parsed = parseStructuredHookStdout(JSON.stringify({
			continue: true,
			suppressOutput: false,
			systemMessage: 'Lint passed with 0 warnings.',
			hookSpecificOutput: { additionalContext: 'Target env: staging' },
		}));
		assert.deepEqual(parsed, {
			continue: true,
			stopReason: undefined,
			suppressOutput: false,
			systemMessage: 'Lint passed with 0 warnings.',
			additionalContext: 'Target env: staging',
		});

		const blocked = parseStructuredHookStdout(JSON.stringify({ decision: 'block', reason: 'Missing ticket ID' }));
		assert.equal(blocked?.continue, false);
		assert.equal(blocked?.stopReason, 'Missing ticket ID');
	});

	it('honors continue:false blocking, suppressOutput, systemMessage & additionalContext in runHooksForTrigger', async () => {
		const hooks = [
			makeHook({ name: 'ctx-hook', trigger: 'PromptSubmit', action: { type: 'command', command: 'echo json' } }),
			makeHook({ name: 'quiet-hook', trigger: 'PromptSubmit', action: { type: 'command', command: 'echo quiet' } }),
		];
		let idx = 0;
		const res = await runHooksForTrigger(hooks, 'PromptSubmit', { cwd: '/ws' }, {
			runCommand: async () => {
				idx++;
				if (idx === 1) {
					return {
						kind: 'ok',
						stdout: JSON.stringify({
							continue: true,
							systemMessage: 'Context injected',
							additionalContext: 'Use strict mode.',
						}),
					};
				}
				return {
					kind: 'ok',
					stdout: JSON.stringify({
						suppressOutput: true,
						additionalContext: 'Should be suppressed',
						systemMessage: 'Quiet check ok',
					}),
				};
			},
		});
		assert.equal(res.blocked, false);
		assert.deepEqual(res.systemMessages, ['Context injected', 'Quiet check ok']);
		assert.equal(res.contextAppend.length, 1);
		assert.match(res.contextAppend[0], /Use strict mode\./);

		// continue: false blocks immediately
		const blockRes = await runHooksForTrigger(
			[makeHook({ name: 'gate', trigger: 'PromptSubmit', action: { type: 'command', command: 'echo block' } })],
			'PromptSubmit',
			{ cwd: '/ws' },
			{
				runCommand: async () => ({
					kind: 'ok',
					stdout: JSON.stringify({ continue: false, stopReason: 'Policy gate rejected prompt', systemMessage: 'Blocked' }),
				}),
			},
		);
		assert.equal(blockRes.blocked, true);
		assert.equal(blockRes.blockReason, 'Policy gate rejected prompt');
		assert.deepEqual(blockRes.systemMessages, ['Blocked']);
	});
});
