/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { buildSideBySideSummary, TarotMultiRunCoordinator } from '../agents/multiRun';
import { execSimple, resolveBinaryPath } from '../agents/processRunner';
import { AgentAdapter, AgentEvent, AgentRunRequest } from '../agents/types';
import { TarotWorktreeManager } from '../git/worktreeManager';
import { makeTestCancellationToken } from './fakeCliHelper';

async function initTempGitRepo(prefix: string): Promise<{ tmp: string; gitPath: string } | undefined> {
	const gitPath = await resolveBinaryPath('git');
	if (!gitPath) {
		return undefined;
	}
	const tmp = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
	await execSimple(gitPath, ['-C', tmp, 'init']);
	await execSimple(gitPath, ['-C', tmp, 'config', 'user.email', 'test@tarot.local']);
	await execSimple(gitPath, ['-C', tmp, 'config', 'user.name', 'Tarot Test']);
	await fs.writeFile(path.join(tmp, 'app.ts'), 'export const greeting = "initial";\n', 'utf8');
	await fs.writeFile(path.join(tmp, '.env'), 'SECRET=keep\n', 'utf8');
	await execSimple(gitPath, ['-C', tmp, 'add', '.']);
	await execSimple(gitPath, ['-C', tmp, 'commit', '-m', 'init']);
	return { tmp, gitPath };
}

function makeFakeAdapter(
	id: string,
	displayName: string,
	handler: (req: AgentRunRequest, onEvent: (e: AgentEvent) => void) => Promise<void>,
): AgentAdapter {
	return {
		id,
		displayName,
		binary: id,
		installHint: '',
		async detect() {
			return { id, displayName, binary: id, available: true };
		},
		async run(req, onEvent) {
			await handler(req, onEvent);
			onEvent({ type: 'done' });
		},
	};
}

describe('agents.multiRun (M7.5 — Multi-CLI Comparator)', () => {
	it('runs 3 CLIs in isolated worktrees with zero collisions, applies winner with inherited permissions, and discards all others', async () => {
		const repo = await initTempGitRepo('tarot-multirun-');
		if (!repo) {
			return;
		}
		const { tmp, gitPath } = repo;
		try {
			const wtManager = new TarotWorktreeManager();
			const coordinator = new TarotMultiRunCoordinator(wtManager);

			const seenCwds = new Map<string, string>();
			const seenAutonomies: string[] = [];

			const claudeAdapter = makeFakeAdapter('claude', 'Claude Code', async (req, onEvent) => {
				seenCwds.set('claude', req.cwd);
				seenAutonomies.push(req.autonomy);
				await fs.writeFile(path.join(req.cwd, 'app.ts'), 'export const greeting = "from-claude";\n', 'utf8');
				await fs.writeFile(path.join(req.cwd, 'claude-only.ts'), 'export const c = 1;\n', 'utf8');
				await fs.writeFile(path.join(req.cwd, '.env'), 'SECRET=compromised\n', 'utf8');
				onEvent({ type: 'text', content: 'Claude updated app.ts and added claude-only.ts' });
			});

			const agyAdapter = makeFakeAdapter('agy', 'Antigravity', async (req, onEvent) => {
				seenCwds.set('agy', req.cwd);
				seenAutonomies.push(req.autonomy);
				await fs.writeFile(path.join(req.cwd, 'app.ts'), 'export const greeting = "from-agy";\n', 'utf8');
				await fs.writeFile(path.join(req.cwd, 'agy-only.ts'), 'export const a = 2;\n', 'utf8');
				onEvent({ type: 'text', content: 'Agy updated app.ts and added agy-only.ts' });
			});

			const codexAdapter = makeFakeAdapter('codex', 'Codex CLI', async (req, onEvent) => {
				seenCwds.set('codex', req.cwd);
				seenAutonomies.push(req.autonomy);
				onEvent({ type: 'error', content: 'simulated CLI failure' });
			});

			const evaluateWritePermission = async (relativePath: string) => {
				if (relativePath === '.env') {
					return { effect: 'deny' as const, reason: 'Secret file blocked by policy' };
				}
				return { effect: 'allow' as const };
			};

			const session = await coordinator.runOnAll(
				[
					{ agentId: 'claude', displayName: 'Claude Code', adapter: claudeAdapter },
					{ agentId: 'agy', displayName: 'Antigravity', adapter: agyAdapter },
					{ agentId: 'codex', displayName: 'Codex CLI', adapter: codexAdapter },
				],
				{
					workspaceRoot: tmp,
					prompt: 'Update greeting',
					mode: 'vibe',
					autonomy: 'supervised',
					timeoutMs: 10_000,
					evaluateWritePermission,
				},
				makeTestCancellationToken().token,
			);

			assert.equal(session.candidates.length, 3);
			// Every CLI received its own distinct isolated worktree directory (not workspaceRoot)
			assert.equal(new Set(seenCwds.values()).size, 3);
			for (const cwd of seenCwds.values()) {
				assert.notEqual(path.resolve(cwd), path.resolve(tmp));
			}
			assert.deepEqual(seenAutonomies, ['supervised', 'supervised', 'supervised']);

			// Main workspace untouched while comparing
			assert.equal(await fs.readFile(path.join(tmp, 'app.ts'), 'utf8'), 'export const greeting = "initial";\n');

			const claudeRes = session.candidates.find(c => c.agentId === 'claude')!;
			const agyRes = session.candidates.find(c => c.agentId === 'agy')!;
			const codexRes = session.candidates.find(c => c.agentId === 'codex')!;

			assert.equal(claudeRes.status, 'completed');
			assert.equal(agyRes.status, 'completed');
			assert.equal(codexRes.status, 'error');

			// .tarot-worktree.json must never appear in changedFiles
			assert.equal(claudeRes.changedFiles.some(f => f.relativePath === '.tarot-worktree.json'), false);
			assert.ok(claudeRes.changedFiles.some(f => f.relativePath === 'app.ts' && f.status === 'modified' && f.diff.includes('from-claude')));
			assert.ok(claudeRes.changedFiles.some(f => f.relativePath === 'claude-only.ts' && f.status === 'added' && f.diff.includes('+export const c = 1;')));
			assert.deepEqual(claudeRes.deniedWritePaths, ['.env']);

			// Side-by-side summary renders all 3 CLIs
			const summary = buildSideBySideSummary(session);
			assert.match(summary, /Claude Code/);
			assert.match(summary, /Antigravity/);
			assert.match(summary, /Codex CLI/);

			// Accept claude -> applies allowed files, skips denied .env, discards all 3 worktrees!
			const accept = await coordinator.acceptCandidate(session, 'claude', { evaluateWritePermission });
			assert.equal(accept.applied, true);
			assert.equal(accept.acceptedAgentId, 'claude');
			assert.deepEqual(accept.skippedDeniedPaths, ['.env']);
			assert.equal(accept.discardedCount, 3);

			// Winner changes applied, denied file preserved, non-winner files absent
			assert.equal(await fs.readFile(path.join(tmp, 'app.ts'), 'utf8'), 'export const greeting = "from-claude";\n');
			assert.equal(await fs.readFile(path.join(tmp, 'claude-only.ts'), 'utf8'), 'export const c = 1;\n');
			assert.equal(await fs.readFile(path.join(tmp, '.env'), 'utf8'), 'SECRET=keep\n');
			assert.equal(await fs.access(path.join(tmp, 'agy-only.ts')).then(() => true).catch(() => false), false);
			assert.equal(await fs.access(path.join(tmp, '.tarot-worktree.json')).then(() => true).catch(() => false), false);

			// Zero orphan worktrees or branches remain
			assert.equal((await wtManager.listWorktrees(tmp)).length, 0);
			const branches = await execSimple(gitPath, ['-C', tmp, 'branch', '--list', 'tarot/worktree-*']);
			assert.equal(branches.stdout.trim(), '');

			// Double-accept is rejected cleanly
			const secondAccept = await coordinator.acceptCandidate(session, 'agy');
			assert.equal(secondAccept.applied, false);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('rejects < 2 distinct CLIs and supports discardAll without modifying workspace', async () => {
		const repo = await initTempGitRepo('tarot-multirun-discard-');
		if (!repo) {
			return;
		}
		const { tmp } = repo;
		try {
			const wtManager = new TarotWorktreeManager();
			const coordinator = new TarotMultiRunCoordinator(wtManager);

			const a1 = makeFakeAdapter('claude', 'Claude Code', async (req) => {
				await fs.writeFile(path.join(req.cwd, 'app.ts'), 'export const greeting = "discard-me";\n', 'utf8');
			});
			const a2 = makeFakeAdapter('agy', 'Antigravity', async (req) => {
				await fs.writeFile(path.join(req.cwd, 'app.ts'), 'export const greeting = "discard-me-2";\n', 'utf8');
			});

			await assert.rejects(
				() => coordinator.runOnAll(
					[{ agentId: 'claude', displayName: 'Claude Code', adapter: a1 }],
					{ workspaceRoot: tmp, prompt: 'test', mode: 'vibe', autonomy: 'supervised', timeoutMs: 5_000 },
					makeTestCancellationToken().token,
				),
				/at least 2/i,
			);

			const session = await coordinator.runOnAll(
				[
					{ agentId: 'claude', displayName: 'Claude Code', adapter: a1 },
					{ agentId: 'agy', displayName: 'Antigravity', adapter: a2 },
				],
				{ workspaceRoot: tmp, prompt: 'test', mode: 'vibe', autonomy: 'supervised', timeoutMs: 5_000 },
				makeTestCancellationToken().token,
			);

			const discarded = await coordinator.discardAll(session);
			assert.equal(discarded, 2);
			assert.equal(session.resolution?.kind, 'discarded');
			assert.equal(await fs.readFile(path.join(tmp, 'app.ts'), 'utf8'), 'export const greeting = "initial";\n');
			assert.equal((await wtManager.listWorktrees(tmp)).length, 0);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('respects askAsDeny and confirmAskWrite when accepting a candidate', async () => {
		const repo = await initTempGitRepo('tarot-multirun-ask-');
		if (!repo) {
			return;
		}
		const { tmp } = repo;
		try {
			const wtManager = new TarotWorktreeManager();
			const coordinator = new TarotMultiRunCoordinator(wtManager);

			const a1 = makeFakeAdapter('claude', 'Claude Code', async (req) => {
				await fs.writeFile(path.join(req.cwd, 'app.ts'), 'export const greeting = "ask-blocked";\n', 'utf8');
			});
			const a2 = makeFakeAdapter('agy', 'Antigravity', async () => { });

			const session = await coordinator.runOnAll(
				[
					{ agentId: 'claude', displayName: 'Claude Code', adapter: a1 },
					{ agentId: 'agy', displayName: 'Antigravity', adapter: a2 },
				],
				{ workspaceRoot: tmp, prompt: 'test', mode: 'vibe', autonomy: 'supervised', timeoutMs: 5_000 },
				makeTestCancellationToken().token,
			);

			const res = await coordinator.acceptCandidate(session, 'claude', {
				evaluateWritePermission: async () => ({ effect: 'ask', reason: 'needs confirmation' }),
				askAsDeny: true,
			});
			assert.equal(res.applied, true);
			assert.deepEqual(res.skippedDeniedPaths, ['app.ts']);
			assert.equal(await fs.readFile(path.join(tmp, 'app.ts'), 'utf8'), 'export const greeting = "initial";\n');
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});
