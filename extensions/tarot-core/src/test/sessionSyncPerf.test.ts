/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fsPromises from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { ensureSessionsGitignore, MultiWindowSessionSync, SYNC_LOCK_FILENAME, SYNC_STATE_FILENAME } from '../agents/sessionSync';
import { AgentSession } from '../agents/types';

const SESSION_COUNT = 500;
// Release Gate G4 targets <= 5ms in production; this test runs on shared CI hardware with
// filesystem/scheduler jitter, so it asserts a generous multiple of that budget. The zero-reads
// assertion below is the real, deterministic regression guard for TD-43.
const IDLE_TICK_BUDGET_MS = 75;

function makeSession(id: string): AgentSession {
	const now = new Date().toISOString();
	return {
		id,
		title: `Session ${id}`,
		createdAt: now,
		updatedAt: now,
		activeAgentId: 'claude',
		mode: 'vibe',
		autonomy: 'acceptFileChanges',
		messages: [
			{ id: 'm1', role: 'user', mode: 'vibe', content: 'Hello', timestamp: now },
			{ id: 'm2', role: 'assistant', mode: 'vibe', content: 'Hi there', timestamp: now },
		],
	};
}

describe('TD-43 MultiWindowSessionSync idle reconcile performance', () => {
	it('skips re-reading unchanged session files on an idle reconcileNow() tick with 500 sessions', async () => {
		const tmpDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'tarot-sync-perf-'));
		const sessionsDir = path.join(tmpDir, '.tarot', 'sessions');
		await fsPromises.mkdir(sessionsDir, { recursive: true });

		for (let i = 0; i < SESSION_COUNT; i++) {
			const session = makeSession(`session-perf-${i}`);
			await fsPromises.writeFile(path.join(sessionsDir, `${session.id}.json`), JSON.stringify(session), 'utf8');
		}

		const sync = new MultiWindowSessionSync(tmpDir, { windowId: 'win-perf' });
		try {
			// Warm-up pass: every file is new, so this reads and fingerprints all 500 sessions.
			const warm = await sync.reconcileNow();
			assert.equal(warm.diff.updated.length, SESSION_COUNT);

			// `import * as fsPromises` gives a TS-synthesized namespace object whose properties
			// are read-only getters forwarding to the real `node:fs/promises` module; patch the
			// real module (via `require`, bypassing that wrapper) so the getter's live lookup
			// picks up the spy, which is also what sessionSync.ts's own `fs.readFile(...)` calls
			// resolve through.
			// eslint-disable-next-line @typescript-eslint/no-var-requires
			const rawFsPromises: typeof fsPromises = require('node:fs/promises');
			const originalReadFile = rawFsPromises.readFile;
			// Only session files (`session-perf-*.json`) are counted: `reconcileNow()` also reads
			// the small, O(1) `.sync-state.json` lease/queue file on every tick regardless of the
			// stat cache, which is unrelated to the O(n)-over-500-sessions concern TD-43 targets.
			let sessionFileReadCalls = 0;
			rawFsPromises.readFile = ((...args: Parameters<typeof fsPromises.readFile>) => {
				const target = String(args[0]);
				if (path.basename(target).startsWith('session-perf-')) {
					sessionFileReadCalls++;
				}
				return (originalReadFile as (...a: Parameters<typeof fsPromises.readFile>) => ReturnType<typeof fsPromises.readFile>)(...args);
			}) as typeof fsPromises.readFile;

			try {
				const startedAt = performance.now();
				const idle = await sync.reconcileNow();
				const elapsedMs = performance.now() - startedAt;

				assert.equal(idle.diff.updated.length, 0, 'no session content changed, so nothing should be reported as updated');
				assert.equal(idle.diff.deletedIds.length, 0);
				assert.equal(sessionFileReadCalls, 0, 'an idle tick must not re-read any unchanged session file (TD-43 stat cache)');
				assert.ok(
					elapsedMs < IDLE_TICK_BUDGET_MS,
					`Expected an idle reconcile over ${SESSION_COUNT} sessions to stay under ${IDLE_TICK_BUDGET_MS}ms, took ${elapsedMs.toFixed(2)}ms`,
				);
			} finally {
				rawFsPromises.readFile = originalReadFile;
			}
		} finally {
			sync.dispose();
			await fsPromises.rm(tmpDir, { recursive: true, force: true });
		}
	});
});

describe('TD-44 .tarot/sessions/.gitignore hygiene', () => {
	it('creates a .gitignore covering the sync bookkeeping files when missing', async () => {
		const tmpDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'tarot-sync-gitignore-'));
		const sessionsDir = path.join(tmpDir, '.tarot', 'sessions');
		try {
			await ensureSessionsGitignore(sessionsDir);
			const content = await fsPromises.readFile(path.join(sessionsDir, '.gitignore'), 'utf8');
			const lines = content.split(/\r?\n/);
			assert.ok(lines.includes(SYNC_STATE_FILENAME));
			assert.ok(lines.includes(SYNC_LOCK_FILENAME));
		} finally {
			await fsPromises.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it('idempotently appends only missing entries to an existing .gitignore', async () => {
		const tmpDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'tarot-sync-gitignore-append-'));
		const sessionsDir = path.join(tmpDir, '.tarot', 'sessions');
		await fsPromises.mkdir(sessionsDir, { recursive: true });
		const gitignorePath = path.join(sessionsDir, '.gitignore');
		await fsPromises.writeFile(gitignorePath, `${SYNC_STATE_FILENAME}\n`, 'utf8');
		try {
			await ensureSessionsGitignore(sessionsDir);
			const content = await fsPromises.readFile(gitignorePath, 'utf8');
			const lines = content.split(/\r?\n/).filter(Boolean);
			assert.deepEqual(lines, [SYNC_STATE_FILENAME, SYNC_LOCK_FILENAME]);

			// Calling it again must not duplicate entries.
			await ensureSessionsGitignore(sessionsDir);
			const secondContent = await fsPromises.readFile(gitignorePath, 'utf8');
			assert.equal(secondContent, content);
		} finally {
			await fsPromises.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it('starting the sync engine bootstraps the .gitignore in the workspace', async () => {
		const tmpDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'tarot-sync-gitignore-start-'));
		const sync = new MultiWindowSessionSync(tmpDir, { windowId: 'win-gitignore', pollIntervalMs: 5_000 });
		try {
			sync.start();
			await sync.reconcileNow();
			// start() kicks off gitignore bootstrap fire-and-forget; give it a tick to land.
			await new Promise(resolve => setTimeout(resolve, 50));
			const content = await fsPromises.readFile(path.join(tmpDir, '.tarot', 'sessions', '.gitignore'), 'utf8');
			assert.ok(content.includes(SYNC_STATE_FILENAME));
			assert.ok(content.includes(SYNC_LOCK_FILENAME));
		} finally {
			sync.dispose();
			await fsPromises.rm(tmpDir, { recursive: true, force: true });
		}
	});
});
