/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import './vscodeViewTestShim';
import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TarotAgentPanelProvider } from '../views/agentPanelView';
import { makeFakeWebviewView, resetVscodeMockTracking, trackedDisposables } from './vscodeViewTestShim';

function makeFakeContext() {
	return {
		globalState: { get: () => undefined, update: async () => undefined },
	} as unknown as import('vscode').ExtensionContext;
}

function makeProvider(): TarotAgentPanelProvider {
	const fakeExtensionUri = { fsPath: '/fake/ext', scheme: 'file' } as unknown as import('vscode').Uri;
	const fakeRuntimeManager = {
		onDidChangeAgents: () => ({ dispose() { /* no-op */ } }),
		onDidChangeActiveAgent: () => ({ dispose() { /* no-op */ } }),
		getActiveAgentId: () => 'claude',
		getStatuses: () => [],
		getAdapter: () => undefined,
	} as unknown as import('../agents/runtimeManager').AgentRuntimeManager;
	const fakeSessionStore = {
		onDidSyncChange: () => ({ dispose() { /* no-op */ } }),
		getActiveSession: () => ({ id: 'session-1', messages: [], mode: 'vibe', autonomy: 'acceptFileChanges' }),
		getSyncedPromptQueues: () => [],
		reconcileSyncNow: async () => undefined,
		getRemoteRunningSessionIds: () => [],
		isRunningRemotely: () => false,
	} as unknown as import('../agents/sessionStore').TarotSessionStore;
	const fakePermissionsService = {
		createGatedRunCommand: () => async () => ({ kind: 'ok', stdout: '', stderr: '' }),
	} as unknown as import('../permissions/permissionsService').TarotPermissionsService;
	const fakeOutputChannel = { appendLine() { /* no-op */ } } as unknown as import('vscode').OutputChannel;

	return new TarotAgentPanelProvider(
		makeFakeContext(),
		fakeExtensionUri,
		fakeRuntimeManager,
		fakeSessionStore,
		{} as unknown as import('../checkpoints/checkpointService').TarotCheckpointService,
		{} as unknown as import('../steering/steeringService').TarotSteeringService,
		{} as unknown as import('../specs/specService').TarotSpecService,
		{} as unknown as import('../git/gitReviewService').TarotGitReviewService,
		{} as unknown as import('../hooks/hookEngine').TarotHookEngine,
		fakePermissionsService,
		{} as unknown as import('../git/worktreeManager').TarotWorktreeManager,
		{} as unknown as import('../skills/skillsService').TarotSkillsService,
		{} as unknown as import('../agents/customAgentService').TarotCustomAgentService,
		{} as unknown as import('../powers/powersService').TarotPowersService,
		{} as unknown as import('../mcp/mcpConfigService').TarotMcpConfigService,
		fakeOutputChannel,
	);
}

describe('TarotAgentPanelProvider dispose (TD-45)', () => {
	it('dispose() releases every constructor-level watcher/listener subscription', () => {
		resetVscodeMockTracking();
		const provider = makeProvider();
		const createdByConstructor = [...trackedDisposables];
		assert.ok(createdByConstructor.length > 0, 'constructor should have registered at least one disposable');
		assert.ok(createdByConstructor.every(d => !d.disposed));

		provider.dispose();

		for (const d of createdByConstructor) {
			assert.equal(d.disposed, true, 'dispose() must release every disposable the constructor registered');
		}
	});

	it('dispose() also releases the main webview\'s onDidReceiveMessage/onDidDispose subscriptions (regression for the TD-45 leak)', () => {
		resetVscodeMockTracking();
		const provider = makeProvider();
		const beforeResolve = trackedDisposables.length;

		const fakeView = makeFakeWebviewView();
		provider.resolveWebviewView(fakeView as unknown as import('vscode').WebviewView);

		const subscriptionsFromResolve = trackedDisposables.slice(beforeResolve);
		assert.equal(subscriptionsFromResolve.length, 2, 'resolveWebviewView() should register exactly msgSub and disposeSub');
		assert.ok(subscriptionsFromResolve.every(d => !d.disposed));

		// Previously these two were only cleaned up when the webview itself fired onDidDispose —
		// never when the PROVIDER's own dispose() ran first (e.g. extension deactivation while
		// the sidebar view was still open). Confirm they are now part of `this.disposables`.
		provider.dispose();

		for (const d of subscriptionsFromResolve) {
			assert.equal(d.disposed, true, 'provider.dispose() must release the main webview message/dispose subscriptions');
		}
	});

	it('is safe to dispose() a provider whose webview view was never resolved', () => {
		resetVscodeMockTracking();
		const provider = makeProvider();
		assert.doesNotThrow(() => provider.dispose());
	});
});
