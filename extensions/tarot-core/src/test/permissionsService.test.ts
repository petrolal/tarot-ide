/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import './vscodeViewTestShim';
import * as assert from 'node:assert/strict';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { TarotPermissionsService } from '../permissions/permissionsService';
import { resetVscodeMockTracking, trackedWatchers, vscodeMock } from './vscodeViewTestShim';

function makeDisposableProbe() {
	let disposed = false;
	return {
		disposable: { dispose() { disposed = true; } },
		get disposed() { return disposed; },
	};
}

function makeFakeOutputChannel() {
	return { appendLine() { /* no-op */ } } as unknown as import('vscode').OutputChannel;
}

describe('TarotPermissionsService dispose (TD-45)', () => {
	it('disposes the user-permissions FileSystemWatcher and unsubscribes trust/safe-mode listeners', () => {
		resetVscodeMockTracking();
		const trustSub = makeDisposableProbe();
		let safeModeUnsubCalled = false;
		const fakeTrustService = {
			getUserPermissionsPath: () => path.join(os.tmpdir(), 'tarot-fake-user-permissions.yaml'),
			getWorkspacePermissionsPath: () => path.join(os.tmpdir(), 'tarot-fake-workspace-permissions.yaml'),
			onDidChangeTrust: () => trustSub.disposable,
			isWorkspaceTrusted: () => true,
		} as unknown as import('../permissions/trustService').TarotTrustService;
		const fakeSafeModeController = {
			// `TarotSafeModeController.onDidChange` returns a plain unsubscribe function, not a
			// `vscode.Disposable` — permissionsService.ts wraps it in `new vscode.Disposable(...)`.
			onDidChange: () => () => { safeModeUnsubCalled = true; },
			isActive: () => false,
		} as unknown as import('../permissions/safeMode').TarotSafeModeController;

		const service = new TarotPermissionsService(fakeTrustService, makeFakeOutputChannel(), fakeSafeModeController);
		assert.equal(trackedWatchers.length, 1, 'constructor should create exactly one user-permissions FileSystemWatcher');

		service.dispose();

		assert.equal(trackedWatchers[0].disposed, true, 'dispose() must dispose the user-permissions FileSystemWatcher');
		assert.equal(trustSub.disposed, true, 'dispose() must unsubscribe onDidChangeTrust');
		assert.equal(safeModeUnsubCalled, true, 'dispose() must call the safeModeController.onDidChange unsubscribe function');
	});

	it('also disposes the workspace-permissions watcher once one has been attached', async () => {
		resetVscodeMockTracking();
		const fakeTrustService = {
			getUserPermissionsPath: () => path.join(os.tmpdir(), 'tarot-fake-user-permissions.yaml'),
			getWorkspacePermissionsPath: (root: string) => path.join(root, '.tarot-ide', 'permissions.yaml'),
			onDidChangeTrust: () => ({ dispose() { /* no-op */ } }),
			isWorkspaceTrusted: () => true,
		} as unknown as import('../permissions/trustService').TarotTrustService;

		const service = new TarotPermissionsService(fakeTrustService, makeFakeOutputChannel());
		const originalWorkspaceFolders = vscodeMock.workspace.workspaceFolders;
		vscodeMock.workspace.workspaceFolders = [{ uri: { fsPath: os.tmpdir() } }];
		try {
			// loadScopes() attaches the workspace watcher lazily the first time it runs with a
			// trusted, non-safe-mode workspace (permissionsService.ts:172-179).
			await service.loadScopes();
		} finally {
			vscodeMock.workspace.workspaceFolders = originalWorkspaceFolders;
		}
		assert.equal(trackedWatchers.length, 2, 'loadScopes() should have attached the workspace-permissions watcher');

		service.dispose();

		for (const watcher of trackedWatchers) {
			assert.equal(watcher.disposed, true);
		}
	});
});
