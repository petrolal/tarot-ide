/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TarotHeartbeatService } from '../crew/heartbeatService';
import { spyOnTimers } from './timerSpy';

describe('TarotHeartbeatService dispose (TD-45)', () => {
	it('clears the running setInterval when dispose() is called', () => {
		const timers = spyOnTimers();
		try {
			const service = new TarotHeartbeatService();
			service.start('/tmp/does-not-matter', 30);
			assert.equal(service.isRunning(), true);
			assert.equal(timers.activeCount, 1, 'start() should have scheduled exactly one interval');

			service.dispose();

			assert.equal(service.isRunning(), false);
			assert.equal(timers.activeCount, 0, 'dispose() must clear the heartbeat interval');
		} finally {
			timers.restore();
		}
	});

	it('is safe to dispose() a service that was never started', () => {
		const timers = spyOnTimers();
		try {
			const service = new TarotHeartbeatService();
			assert.doesNotThrow(() => service.dispose());
			assert.equal(timers.activeCount, 0);
		} finally {
			timers.restore();
		}
	});

	it('stop() (called transitively by dispose) clears the timer even after a restart', () => {
		const timers = spyOnTimers();
		try {
			const service = new TarotHeartbeatService();
			service.start('/tmp/does-not-matter', 30);
			service.start('/tmp/does-not-matter', 60); // start() internally calls stop() first
			assert.equal(timers.activeCount, 1, 'restarting must not leak the previous interval');

			service.dispose();
			assert.equal(timers.activeCount, 0);
		} finally {
			timers.restore();
		}
	});
});
