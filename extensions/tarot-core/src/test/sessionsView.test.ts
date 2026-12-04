/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import './vscodeViewTestShim';
import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SessionsTreeProvider } from '../views/sessionsView';
import { resetVscodeMockTracking, trackedWatchers } from './vscodeViewTestShim';
import { spyOnTimers } from './timerSpy';

const fakeSessionStore = {} as unknown as import('../agents/sessionStore').TarotSessionStore;
const fakeExtensionUri = { fsPath: '/fake/ext', scheme: 'file' } as unknown as import('vscode').Uri;

describe('SessionsTreeProvider dispose (TD-45)', () => {
	it('clears the pending debounce refreshTimer and disposes its FileSystemWatcher', () => {
		resetVscodeMockTracking();
		const timers = spyOnTimers();
		try {
			const provider = new SessionsTreeProvider(fakeSessionStore, fakeExtensionUri, () => []);
			assert.equal(trackedWatchers.length, 1);

			// Simulate a file-watcher event scheduling the debounced refresh (sessionsView.ts:66-69).
			(provider as unknown as { scheduleRefresh(): void }).scheduleRefresh();
			assert.equal(timers.activeCount, 1, 'scheduleRefresh() should have started the debounce timer');

			provider.dispose();

			assert.equal(timers.activeCount, 0, 'dispose() must clear the pending refreshTimer');
			assert.equal(trackedWatchers[0].disposed, true, 'dispose() must dispose the FileSystemWatcher');
		} finally {
			timers.restore();
		}
	});

	it('is safe to dispose() with no pending refresh scheduled', () => {
		resetVscodeMockTracking();
		const provider = new SessionsTreeProvider(fakeSessionStore, fakeExtensionUri, () => []);
		assert.doesNotThrow(() => provider.dispose());
	});
});
