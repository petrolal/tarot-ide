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
	isValidSessionId,
	MultiWindowSessionSync,
	MultiWindowSyncState,
	SessionFilesDiff,
} from '../agents/sessionSync';
import { AgentSession } from '../agents/types';
import { PromptQueueStore, QueuedPromptItem } from '../views/promptQueue';

function makeSession(id: string, messages: AgentSession['messages'] = [], title = 'Session'): AgentSession {
	const now = new Date().toISOString();
	return {
		id,
		title,
		createdAt: now,
		updatedAt: now,
		activeAgentId: 'claude',
		mode: 'vibe',
		autonomy: 'acceptFileChanges',
		messages,
	};
}

function makeQueueItem(id: string, sessionId: string, prompt: string): QueuedPromptItem {
	return {
		id,
		sessionId,
		prompt,
		attachments: [],
		createdAt: new Date().toISOString(),
	};
}

function waitForEvent<T>(register: (cb: (val: T) => void) => () => void, predicate: (val: T) => boolean, timeoutMs = 950): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => {
			unsub();
			reject(new Error(`Timed out after ${timeoutMs}ms waiting for cross-window sync event`));
		}, timeoutMs);
		const unsub = register(val => {
			if (predicate(val)) {
				clearTimeout(timer);
				unsub();
				resolve(val);
			}
		});
	});
}

describe('M6.31 MultiWindowSessionSync', () => {
	it('syncs session history updates from Window A to Window B within 1 second', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-sync-history-'));
		const winA = new MultiWindowSessionSync(tmpDir, { windowId: 'win-A', debounceMs: 40, pollIntervalMs: 120 });
		const winB = new MultiWindowSessionSync(tmpDir, { windowId: 'win-B', debounceMs: 40, pollIntervalMs: 120 });
		try {
			const initial = makeSession('session-101', [], 'Initial');
			await winA.writeSessionAtomic(initial);
			winB.seedKnownSession(initial);
			winB.start();

			const updated: AgentSession = {
				...initial,
				title: 'Updated title',
				updatedAt: new Date(Date.now() + 1000).toISOString(),
				messages: [
					{
						id: 'msg-1',
						role: 'user',
						mode: 'vibe',
						content: 'Hello from Window A',
						timestamp: new Date().toISOString(),
					},
				],
			};

			const startedAt = Date.now();
			const eventPromise = waitForEvent<SessionFilesDiff>(
				cb => winB.onSessionsChanged(cb),
				diff => diff.updated.some(s => s.id === 'session-101' && s.messages.length === 1),
				950,
			);
			await winA.writeSessionAtomic(updated);
			const diff = await eventPromise;
			const elapsedMs = Date.now() - startedAt;

			assert.ok(elapsedMs < 1000, `Expected sync within 1000ms, got ${elapsedMs}ms`);
			const synced = diff.updated.find(s => s.id === 'session-101');
			assert.ok(synced);
			assert.equal(synced.title, 'Updated title');
			assert.equal(synced.messages[0].content, 'Hello from Window A');
		} finally {
			await winA.disposeAsync();
			await winB.disposeAsync();
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it('syncs session deletion from Window A to Window B within 1 second', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-sync-delete-'));
		const winA = new MultiWindowSessionSync(tmpDir, { windowId: 'win-A', debounceMs: 40, pollIntervalMs: 120 });
		const winB = new MultiWindowSessionSync(tmpDir, { windowId: 'win-B', debounceMs: 40, pollIntervalMs: 120 });
		try {
			const s = makeSession('session-del');
			await winA.writeSessionAtomic(s);
			winB.seedKnownSession(s);
			winB.start();

			const delPromise = waitForEvent<SessionFilesDiff>(
				cb => winB.onSessionsChanged(cb),
				diff => diff.deletedIds.includes('session-del'),
				950,
			);
			await winA.deleteSessionFile('session-del');
			const diff = await delPromise;
			assert.ok(diff.deletedIds.includes('session-del'));
		} finally {
			await winA.disposeAsync();
			await winB.disposeAsync();
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it('syncs prompt queue and active run lease across windows within 1s and prevents duplicate execution', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-sync-lease-'));
		const winA = new MultiWindowSessionSync(tmpDir, { windowId: 'win-A', debounceMs: 40, pollIntervalMs: 120 });
		const winB = new MultiWindowSessionSync(tmpDir, { windowId: 'win-B', debounceMs: 40, pollIntervalMs: 120 });
		try {
			await winA.writeSessionAtomic(makeSession('session-run'));
			winA.start();
			winB.start();

			// Window A acquires run lease; Window B sees it within < 1s.
			const leaseSeenByB = waitForEvent<MultiWindowSyncState>(
				cb => winB.onSyncStateChanged(cb),
				state => state.activeRuns['session-run']?.ownerWindowId === 'win-A',
				950,
			);
			const acqA = await winA.tryAcquireRunLease('session-run');
			assert.equal(acqA.acquired, true);
			await leaseSeenByB;
			assert.equal(winB.isRunningRemotely('session-run'), true);
			assert.deepEqual(winB.getRemoteRunningSessionIds(), ['session-run']);

			// Window B attempting to run the same session is blocked from duplicating execution.
			const acqB = await winB.tryAcquireRunLease('session-run');
			assert.equal(acqB.acquired, false);
			assert.equal(acqB.ownerWindowId, 'win-A');

			// Window B queues a follow-up prompt; Window A sees it within < 1s.
			const queueSeenByA = waitForEvent<MultiWindowSyncState>(
				cb => winA.onSyncStateChanged(cb),
				state => (state.promptQueues['session-run']?.length ?? 0) === 1,
				950,
			);
			await winB.enqueueSyncedPrompt('session-run', makeQueueItem('q-1', 'session-run', 'Follow up from Window B'));
			await queueSeenByA;

			const localQueueA = new PromptQueueStore();
			localQueueA.replaceAll(winA.getAllPromptQueues());
			assert.equal(localQueueA.size('session-run'), 1);
			assert.equal(localQueueA.list('session-run')[0].prompt, 'Follow up from Window B');

			// Window A releases its lease -> Window B observes idle state within < 1s.
			const idleSeenByB = waitForEvent<MultiWindowSyncState>(
				cb => winB.onSyncStateChanged(cb),
				state => !state.activeRuns['session-run'],
				950,
			);
			await winA.releaseRunLease('session-run');
			await idleSeenByB;
			assert.equal(winB.isRunningRemotely('session-run'), false);
		} finally {
			await winA.disposeAsync();
			await winB.disposeAsync();
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it('grants concurrent run lease acquisition and prompt queue shift to at most one window', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-sync-race-'));
		const winA = new MultiWindowSessionSync(tmpDir, { windowId: 'win-A' });
		const winB = new MultiWindowSessionSync(tmpDir, { windowId: 'win-B' });
		try {
			// Simultaneous run lease race
			const [resA, resB] = await Promise.all([
				winA.tryAcquireRunLease('session-race'),
				winB.tryAcquireRunLease('session-race'),
			]);
			const winners = [resA, resB].filter(r => r.acquired);
			assert.equal(winners.length, 1, 'Exactly one window must acquire the run lease');

			// Concurrent prompt enqueue preserves both items
			await Promise.all([
				winA.enqueueSyncedPrompt('session-race', makeQueueItem('q-a', 'session-race', 'Prompt A')),
				winB.enqueueSyncedPrompt('session-race', makeQueueItem('q-b', 'session-race', 'Prompt B')),
			]);
			await winA.reconcileNow();
			assert.equal(winA.getPromptQueue('session-race').length, 2);

			// Simultaneous shift pops each queued prompt at most once
			const [pop1, pop2, pop3] = await Promise.all([
				winA.shiftSyncedPrompt('session-race'),
				winB.shiftSyncedPrompt('session-race'),
				winA.shiftSyncedPrompt('session-race'),
			]);
			const popped = [pop1, pop2, pop3].filter((item): item is QueuedPromptItem => Boolean(item));
			assert.equal(popped.length, 2);
			assert.equal(new Set(popped.map(p => p.id)).size, 2);
		} finally {
			await winA.disposeAsync();
			await winB.disposeAsync();
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it('reclaims expired run leases after TTL when a peer window crashes', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-sync-ttl-'));
		let clock = 1_700_000_000_000;
		const winA = new MultiWindowSessionSync(tmpDir, { windowId: 'win-A', leaseTtlMs: 500, now: () => clock });
		const winB = new MultiWindowSessionSync(tmpDir, { windowId: 'win-B', leaseTtlMs: 500, now: () => clock });
		try {
			const acqA = await winA.tryAcquireRunLease('session-ttl');
			assert.equal(acqA.acquired, true);

			// Before TTL expires, Window B cannot take over
			clock += 200;
			const blocked = await winB.tryAcquireRunLease('session-ttl');
			assert.equal(blocked.acquired, false);

			// After TTL expires without heartbeat, Window B cleanly reclaims the lease
			clock += 600;
			const reclaimed = await winB.tryAcquireRunLease('session-ttl');
			assert.equal(reclaimed.acquired, true);
			assert.equal(reclaimed.ownerWindowId, 'win-B');
		} finally {
			winA.abortForTest();
			await winB.disposeAsync();
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it('rejects invalid or path-traversal session IDs', async () => {
		assert.equal(isValidSessionId('session-123_abc'), true);
		assert.equal(isValidSessionId('../escape'), false);
		assert.equal(isValidSessionId('foo/bar'), false);
		assert.equal(isValidSessionId('foo\\bar'), false);
		assert.equal(isValidSessionId('.sync-state'), false);
		assert.equal(isValidSessionId(''), false);

		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-sync-invalid-'));
		const win = new MultiWindowSessionSync(tmpDir, { windowId: 'win-valid' });
		try {
			await assert.rejects(() => win.writeSessionAtomic(makeSession('../evil')));
		} finally {
			win.dispose();
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});
});
