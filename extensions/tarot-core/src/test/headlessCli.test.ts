/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { execSimple } from '../agents/processRunner';
import {
	buildHeadlessCliArgs,
	extractHeadlessCliOutput,
	getHeadlessUserPermissionsPath,
	runTarotCli,
	TAROT_CLI_EXIT_CODES,
} from '../cli/headlessRunner';

async function writeUserPermissions(homeDir: string, yamlContent: string): Promise<void> {
	const filePath = getHeadlessUserPermissionsPath(homeDir);
	await fs.mkdir(path.dirname(filePath), { recursive: true });
	await fs.writeFile(filePath, yamlContent, 'utf8');
}

describe('cli.headlessRunner (M7.6 — Headless / CI Mode)', () => {
	it('converts every ask verdict (default or explicit rule) into deny and returns exit code 3', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-cli-perm-'));
		try {
			const ws = path.join(tmp, 'ws');
			const home = path.join(tmp, 'home');
			await fs.mkdir(path.join(ws, '.tarot', 'workflows'), { recursive: true });

			await fs.writeFile(
				path.join(ws, '.tarot', 'workflows', 'hello.workflow.json'),
				JSON.stringify({
					name: 'hello',
					steps: [{ id: 'step1', type: 'step', agent: 'wf-planner', prompt: 'Say hello' }],
				}),
				'utf8',
			);

			// Explicit `ask` rule for subagent must STILL be denied in headless mode.
			await writeUserPermissions(home, [
				'version: 1',
				'rules:',
				'  - capability: subagent',
				'    effect: ask',
				'    reason: Require manual approval',
			].join('\n'));

			const stdoutLines: string[] = [];
			const stderrLines: string[] = [];
			const code = await runTarotCli(
				['workflow', 'run', 'hello', '--workspace', ws, '--trust', '--json'],
				{
					homeDir: home,
					stdout: l => stdoutLines.push(l),
					stderr: l => stderrLines.push(l),
					executeStep: async () => {
						throw new Error('executeStep must NOT be called when permission is denied');
					},
				},
			);

			assert.equal(code, TAROT_CLI_EXIT_CODES.PERMISSION_DENIED);
			const payload = JSON.parse(stdoutLines.join('\n'));
			assert.equal(payload.ok, false);
			assert.equal(payload.exitCode, TAROT_CLI_EXIT_CODES.PERMISSION_DENIED);
			assert.match(payload.error, /headless: ask → deny/i);

			// policy check on mutating shell command also denies (ask -> deny) with exit code 3
			const policyOut: string[] = [];
			const policyCode = await runTarotCli(
				['policy', 'check', 'shell', 'npm publish', '--workspace', ws, '--json'],
				{ homeDir: home, stdout: l => policyOut.push(l), stderr: () => { } },
			);
			assert.equal(policyCode, TAROT_CLI_EXIT_CODES.PERMISSION_DENIED);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('requires --trust for workspace .tarot/ recipes and specs (exit code 5)', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-cli-trust-'));
		try {
			const ws = path.join(tmp, 'ws');
			const home = path.join(tmp, 'home');
			await fs.mkdir(path.join(ws, '.tarot', 'workflows'), { recursive: true });
			await fs.writeFile(
				path.join(ws, '.tarot', 'workflows', 'ci.workflow.json'),
				JSON.stringify({
					name: 'ci',
					steps: [{ id: 'build', type: 'step', agent: 'wf-coder', prompt: 'Run build' }],
				}),
				'utf8',
			);

			const wfCode = await runTarotCli(
				['workflow', 'run', 'ci', '--workspace', ws],
				{ homeDir: home, stdout: () => { }, stderr: () => { } },
			);
			assert.equal(wfCode, TAROT_CLI_EXIT_CODES.UNTRUSTED_WORKSPACE);

			const specCode = await runTarotCli(
				['spec', 'list', '--workspace', ws],
				{ homeDir: home, stdout: () => { }, stderr: () => { } },
			);
			assert.equal(specCode, TAROT_CLI_EXIT_CODES.UNTRUSTED_WORKSPACE);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('executes a workflow end-to-end without UI and maps completed/paused/failed/watch-denied exit codes', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-cli-run-'));
		try {
			const ws = path.join(tmp, 'ws');
			const home = path.join(tmp, 'home');
			await fs.mkdir(path.join(ws, '.tarot', 'workflows'), { recursive: true });

			await writeUserPermissions(home, [
				'version: 1',
				'rules:',
				'  - capability: subagent',
				'    effect: allow',
				'    reason: CI workflow runner allowed',
			].join('\n'));

			await fs.writeFile(
				path.join(ws, '.tarot', 'workflows', 'pipeline.workflow.json'),
				JSON.stringify({
					name: 'pipeline',
					steps: [
						{ id: 'plan', type: 'step', agent: 'wf-planner', prompt: 'Analyze repo', captureOutput: true },
						{ id: 'verify', type: 'step', agent: 'wf-coder', prompt: 'Verify {{steps.plan.output}}', captureOutput: true },
					],
				}),
				'utf8',
			);

			const outCompleted: string[] = [];
			const okCode = await runTarotCli(
				['workflow', 'run', 'pipeline', '--workspace', ws, '--trust', '--json'],
				{
					homeDir: home,
					stdout: l => outCompleted.push(l),
					stderr: () => { },
					executeStep: async (req) => ({ ok: true, output: `done:${req.step.id}` }),
				},
			);
			assert.equal(okCode, TAROT_CLI_EXIT_CODES.OK);
			const okJson = JSON.parse(outCompleted.join('\n'));
			assert.equal(okJson.status, 'completed');
			assert.equal(okJson.outputs.plan, 'done:plan');
			assert.equal(okJson.outputs.verify, 'done:verify');

			// Paused workflow -> exit code 4 (PAUSED_NEEDS_INPUT)
			const pauseCode = await runTarotCli(
				['workflow', 'run', 'pipeline', '--workspace', ws, '--trust'],
				{
					homeDir: home,
					stdout: () => { },
					stderr: () => { },
					executeStep: async () => ({
						ok: true,
						output: '[SEND_MESSAGE:warning] Need human approval',
						signal: { severity: 'warning', message: 'Need human approval' },
					}),
				},
			);
			assert.equal(pauseCode, TAROT_CLI_EXIT_CODES.PAUSED_NEEDS_INPUT);

			// Failed step -> exit code 1 (RUNTIME_ERROR)
			const failCode = await runTarotCli(
				['workflow', 'run', 'pipeline', '--workspace', ws, '--trust'],
				{
					homeDir: home,
					stdout: () => { },
					stderr: () => { },
					executeStep: async () => ({ ok: false, output: 'build failed' }),
				},
			);
			assert.equal(failCode, TAROT_CLI_EXIT_CODES.RUNTIME_ERROR);

			// Watch command handler denied by headless shell policy -> exit code 3 (PERMISSION_DENIED)
			await fs.writeFile(
				path.join(ws, '.tarot', 'workflows', 'watch-deny.workflow.json'),
				JSON.stringify({
					name: 'watch-deny',
					steps: [
						{
							id: 'watch-step',
							type: 'watch',
							handler: 'command',
							config: { command: 'rm -rf /tmp/should-never-run' },
							idleTimeoutSec: 5,
						},
					],
				}),
				'utf8',
			);
			const watchDenyCode = await runTarotCli(
				['workflow', 'run', 'watch-deny', '--workspace', ws, '--trust'],
				{ homeDir: home, watchPollDelayMs: 1, stdout: () => { }, stderr: () => { } },
			);
			assert.equal(watchDenyCode, TAROT_CLI_EXIT_CODES.PERMISSION_DENIED);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('runs Spec tasks headlessly and marks tasks.md only when fs_write is explicitly allowed', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-cli-spec-'));
		try {
			const ws = path.join(tmp, 'ws');
			const home = path.join(tmp, 'home');
			const specDir = path.join(ws, '.tarot', 'specs', 'demo-feature');
			await fs.mkdir(specDir, { recursive: true });
			await fs.writeFile(path.join(specDir, 'requirements.md'), '# Requirements\n', 'utf8');
			await fs.writeFile(path.join(specDir, 'tasks.md'), '- [ ] 1. First task\n- [ ] 2. Second task\n  _Depends:_ 1\n', 'utf8');

			await writeUserPermissions(home, [
				'version: 1',
				'rules:',
				'  - capability: subagent',
				'    effect: allow',
				'  - capability: fs_write',
				'    effect: allow',
				'    match:',
				'      - ".tarot/specs/**"',
			].join('\n'));

			const executedPrompts: string[] = [];
			const out: string[] = [];
			const code = await runTarotCli(
				['spec', 'run', 'demo-feature', '--task', '1', '--workspace', ws, '--trust', '--json'],
				{
					homeDir: home,
					stdout: l => out.push(l),
					stderr: () => { },
					executeStep: async req => {
						executedPrompts.push(req.resolvedPrompt);
						return { ok: true, output: 'implemented task 1' };
					},
				},
			);

			assert.equal(code, TAROT_CLI_EXIT_CODES.OK);
			assert.equal(executedPrompts.length, 1);
			const payload = JSON.parse(out.join('\n'));
			assert.deepEqual(payload.executed, ['1']);
			assert.equal(payload.markedTasksFile, true);

			const updatedTasks = await fs.readFile(path.join(specDir, 'tasks.md'), 'utf8');
			assert.match(updatedTasks, /- \[x\] 1\. First task/);
			assert.match(updatedTasks, /- \[ \] 2\. Second task/);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('builds safe argv per agent (plan/read-only when fs_write is denied) and parses stream-json output', () => {
		const claudeReadOnly = buildHeadlessCliArgs('claude', 'audit repo', { allowFsWrite: false });
		assert.ok(claudeReadOnly.includes('plan'));
		assert.ok(claudeReadOnly.includes('--permission-prompts'));
		assert.ok(!claudeReadOnly.includes('--dangerously-skip-permissions'));

		const codexWrite = buildHeadlessCliArgs('codex', 'fix bug', { allowFsWrite: true, effort: 'max' });
		assert.ok(codexWrite.includes('workspace-write'));
		assert.ok(codexWrite.includes('model_reasoning_effort=xhigh'));

		const agyReadOnly = buildHeadlessCliArgs('agy', 'review', { allowFsWrite: false });
		assert.ok(agyReadOnly.includes('plan'));

		const extracted = extractHeadlessCliOutput([
			JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hello CI' }] } }),
			JSON.stringify({ result: 'Final summary' }),
		].join('\n'));
		assert.match(extracted, /Hello CI/);
		assert.match(extracted, /Final summary/);
	});

	it('executes bin/tarot-cli.mts as a real Node subprocess with documented exit codes', async () => {
		const cliScript = path.resolve(__dirname, '..', '..', 'bin', 'tarot-cli.mts');

		const helpRes = await execSimple(process.execPath, [cliScript, '--help'], 10_000);
		assert.equal(helpRes.exitCode, TAROT_CLI_EXIT_CODES.OK);
		assert.match(helpRes.stdout, /Exit Codes:/);
		assert.match(helpRes.stdout, /PERMISSION_DENIED/);

		const listRes = await execSimple(process.execPath, [cliScript, 'workflow', 'list', '--json'], 10_000);
		assert.equal(listRes.exitCode, TAROT_CLI_EXIT_CODES.OK);
		const listPayload = JSON.parse(listRes.stdout);
		assert.equal(listPayload.ok, true);
		assert.ok(Array.isArray(listPayload.recipes) && listPayload.recipes.length > 0, 'should discover bundled recipes');

		const denyRes = await execSimple(process.execPath, [cliScript, 'policy', 'check', 'shell', 'rm -rf /tmp/x'], 10_000);
		assert.equal(denyRes.exitCode, TAROT_CLI_EXIT_CODES.PERMISSION_DENIED);
	});
});
