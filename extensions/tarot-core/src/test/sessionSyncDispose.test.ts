/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { MultiWindowSessionSync } from '../agents/sessionSync';
import { spyOnTimers } from './timerSpy';

/**
 * TD-45: focused coverage for `MultiWindowSessionSync`'s OWN timer disposal (`pollTimer` /
 * `heartbeatTimer`) — not its reconcile/backoff scheduling logic, which `sessionStoreSync.test.ts`
 * (TD-43/TD-44) owns. Uses a real timer spy so "dispose() clears the timer" is asserted directly,
 * not inferred from the absence of a crash.
 */
describe('MultiWindowSessionSync timer disposal (TD-45)', () => {
	it('dispose() clears both pollTimer and heartbeatTimer', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-sync-dispose-'));
		const timers = spyOnTimers();
		try {
			const sync = new MultiWindowSessionSync(tmpDir, { windowId: 'win-dispose-test', pollIntervalMs: 50_000, heartbeatIntervalMs: 50_000 });
			sync.start();
			assert.equal(timers.activeCount, 1, 'start() should schedule only the poll timer initially');

			const acquired = await sync.tryAcquireRunLease('session-a');
			assert.equal(acquired.acquired, true);
			assert.equal(timers.activeCount, 2, 'acquiring a lease should additionally schedule the heartbeat timer');

			sync.dispose();

			assert.equal(timers.activeCount, 0, 'dispose() must clear both pollTimer and heartbeatTimer');
		} finally {
			timers.restore();
			// TD-43/44's start() fires off ensureSessionsGitignore() without awaiting it, so right
			// after dispose() that write can still be landing — retry past the resulting ENOTEMPTY
			// instead of racing it.
			await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	});

	it('disposeAsync() also clears both timers', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-sync-dispose-async-'));
		const timers = spyOnTimers();
		try {
			const sync = new MultiWindowSessionSync(tmpDir, { windowId: 'win-dispose-async-test', pollIntervalMs: 50_000, heartbeatIntervalMs: 50_000 });
			sync.start();
			await sync.tryAcquireRunLease('session-b');
			assert.equal(timers.activeCount, 2);

			await sync.disposeAsync();

			assert.equal(timers.activeCount, 0, 'disposeAsync() must clear both pollTimer and heartbeatTimer');
		} finally {
			timers.restore();
			await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	});

	it('calling dispose() twice does not throw and stays fully cleared', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-sync-dispose-twice-'));
		const timers = spyOnTimers();
		try {
			const sync = new MultiWindowSessionSync(tmpDir, { windowId: 'win-dispose-twice-test', pollIntervalMs: 50_000 });
			sync.start();
			assert.equal(timers.activeCount, 1);

			sync.dispose();
			assert.doesNotThrow(() => sync.dispose());
			assert.equal(timers.activeCount, 0);
		} finally {
			timers.restore();
			await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
		}
	});
});
