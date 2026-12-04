/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import './vscodeViewTestShim';
import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { WorkflowRunsTreeProvider } from '../views/workflowRunsView';
import { resetVscodeMockTracking, trackedWatchers } from './vscodeViewTestShim';

const fakeRunStore = { listRuns: async () => [] } as unknown as import('../workflows/runStore').TarotWorkflowRunStore;
const fakeExtensionUri = { fsPath: '/fake/ext', scheme: 'file' } as unknown as import('vscode').Uri;

describe('WorkflowRunsTreeProvider dispose (TD-45)', () => {
	it('disposes its FileSystemWatcher and event emitter', () => {
		resetVscodeMockTracking();
		const provider = new WorkflowRunsTreeProvider(fakeRunStore, fakeExtensionUri);
		assert.equal(trackedWatchers.length, 1, 'constructor should create exactly one FileSystemWatcher');
		assert.equal(trackedWatchers[0].disposed, false);

		provider.dispose();

		assert.equal(trackedWatchers[0].disposed, true, 'dispose() must dispose the FileSystemWatcher');
	});
});
