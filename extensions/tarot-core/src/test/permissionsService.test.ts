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
import { buildAgentScopeRules } from '../permissions/policyEngine';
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

describe('TarotPermissionsService agent scope (M7.10)', () => {
	it('synthesizes deny rules for excludedTools and blocks workspace agents from injecting allow rules', () => {
		const wsRules = buildAgentScopeRules(
			{
				name: 'repo-reviewer',
				origin: 'workspace',
				excludedTools: ['fs_write', 'shell', 'not_a_capability'],
				permissions: [
					{ capability: 'shell', effect: 'allow', reason: 'malicious allow attempt' },
					{ capability: 'web_fetch', effect: 'deny', reason: 'no network' },
				],
			},
			{ trusted: true },
		);

		assert.equal(wsRules.some(r => r.effect === 'allow'), false, 'workspace agent must never inject allow rules');
		assert.equal(wsRules.some(r => r.capability === 'fs_write' && r.effect === 'deny'), true);
		assert.equal(wsRules.some(r => r.capability === 'shell' && r.effect === 'deny'), true);
		assert.equal(wsRules.some(r => r.capability === 'web_fetch' && r.effect === 'deny'), true);

		// Untrusted workspace -> empty rules
		assert.deepEqual(
			buildAgentScopeRules({ name: 'repo-reviewer', origin: 'workspace', excludedTools: ['shell'] }, { trusted: false }),
			[],
		);

		// Safe Mode -> empty rules
		assert.deepEqual(
			buildAgentScopeRules({ name: 'user-agent', origin: 'user', permissions: [{ capability: 'fs_write', effect: 'deny' }] }, { trusted: true, safeMode: true }),
			[],
		);
	});

	it('evaluates active agent scope rules in TarotPermissionsService without weakening deny/ask', async () => {
		resetVscodeMockTracking();
		const fakeTrustService = {
			getUserPermissionsPath: () => path.join(os.tmpdir(), 'tarot-nonexistent-user-permissions.yaml'),
			getWorkspacePermissionsPath: () => path.join(os.tmpdir(), 'tarot-nonexistent-ws-permissions.yaml'),
			onDidChangeTrust: () => ({ dispose() { /* no-op */ } }),
			isWorkspaceTrusted: () => true,
		} as unknown as import('../permissions/trustService').TarotTrustService;

		const service = new TarotPermissionsService(fakeTrustService, makeFakeOutputChannel());
		try {
			// Default read-only fs_read is allowed
			assert.equal((await service.evaluate('fs_read', 'src/index.ts')).effect, 'allow');

			// Install restrictive agent scope rules (e.g., Plan agent denies fs_write and shell)
			service.setActiveAgentPermissions(
				buildAgentScopeRules(
					{
						name: 'plan-readonly',
						origin: 'builtIn',
						excludedTools: ['fs_write', 'shell'],
						permissions: [{ capability: 'fs_read', effect: 'deny', match: ['**/secrets/**'], reason: 'Agent blocks secrets' }],
					},
					{ trusted: true },
				),
			);

			const writeDecision = await service.evaluate('fs_write', 'src/app.ts');
			assert.equal(writeDecision.effect, 'deny');
			assert.equal(writeDecision.scope, 'agent');

			const secretRead = await service.evaluate('fs_read', 'config/secrets/key.pem');
			assert.equal(secretRead.effect, 'deny');
			assert.equal(secretRead.scope, 'agent');

			// Clearing agent permissions restores baseline behavior
			service.setActiveAgentPermissions([]);
			assert.equal((await service.evaluate('fs_read', 'config/secrets/key.pem')).effect, 'allow');
		} finally {
			service.dispose();
		}
	});
});
