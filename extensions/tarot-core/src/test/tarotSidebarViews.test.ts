/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import './vscodeViewTestShim';
import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HooksTreeProvider, LocalAgentsTreeProvider, McpServersTreeProvider } from '../views/tarotSidebarViews';
import { resetVscodeMockTracking, trackedWatchers } from './vscodeViewTestShim';
import { spyOnTimers } from './timerSpy';

const fakeExtensionUri = { fsPath: '/fake/ext', scheme: 'file' } as unknown as import('vscode').Uri;

function makeDisposableProbe() {
	let disposed = false;
	return {
		disposable: { dispose() { disposed = true; } },
		get disposed() { return disposed; },
	};
}

describe('BaseTarotTreeProvider dispose (TD-45)', () => {
	it('(via HooksTreeProvider) clears the debounced refreshTimer and disposes its FileSystemWatcher', () => {
		resetVscodeMockTracking();
		const timers = spyOnTimers();
		try {
			const fakeHookEngine = {} as unknown as import('../hooks/hookEngine').TarotHookEngine;
			const provider = new HooksTreeProvider(fakeHookEngine, fakeExtensionUri);
			assert.equal(trackedWatchers.length, 1, 'one glob was passed to the base class constructor');

			(provider as unknown as { scheduleRefresh(): void }).scheduleRefresh();
			assert.equal(timers.activeCount, 1);

			provider.dispose();

			assert.equal(timers.activeCount, 0, 'dispose() must clear the pending refreshTimer');
			assert.equal(trackedWatchers[0].disposed, true, 'dispose() must dispose the FileSystemWatcher');
		} finally {
			timers.restore();
		}
	});
});

describe('LocalAgentsTreeProvider dispose (TD-45)', () => {
	it('unsubscribes from runtimeManager.onDidChangeAgents / onDidChangeActiveAgent', () => {
		const agentsSub = makeDisposableProbe();
		const activeAgentSub = makeDisposableProbe();
		const fakeRuntimeManager = {
			onDidChangeAgents: () => agentsSub.disposable,
			onDidChangeActiveAgent: () => activeAgentSub.disposable,
			getActiveAgentId: () => 'claude',
			getStatuses: () => [],
		} as unknown as import('../agents/runtimeManager').AgentRuntimeManager;

		const provider = new LocalAgentsTreeProvider(fakeRuntimeManager, fakeExtensionUri);
		assert.equal(agentsSub.disposed, false);
		assert.equal(activeAgentSub.disposed, false);

		provider.dispose();

		assert.equal(agentsSub.disposed, true, 'dispose() must unsubscribe onDidChangeAgents');
		assert.equal(activeAgentSub.disposed, true, 'dispose() must unsubscribe onDidChangeActiveAgent');
	});
});

describe('McpServersTreeProvider dispose (TD-45)', () => {
	it('disposes its two FileSystemWatchers and unsubscribes the OAuth status listener', () => {
		resetVscodeMockTracking();
		let oauthUnsubCalled = false;
		const fakeMcpService = {} as unknown as import('../mcp/mcpConfigService').TarotMcpConfigService;
		const fakeOauthManager = {
			onDidChangeStatus: () => () => { oauthUnsubCalled = true; },
			getStatus: () => 'none',
		} as unknown as import('../mcp/mcpConfigService').McpDeferredOAuthManager;

		const provider = new McpServersTreeProvider(fakeMcpService, fakeExtensionUri, undefined, fakeOauthManager);
		assert.equal(trackedWatchers.length, 2, 'mcp.json and mcp-catalog.json glob watchers should both be created');

		provider.dispose();

		for (const watcher of trackedWatchers) {
			assert.equal(watcher.disposed, true, 'dispose() must dispose every FileSystemWatcher');
		}
		assert.equal(oauthUnsubCalled, true, 'dispose() must call the oauthManager.onDidChangeStatus unsubscribe function');
	});

	it('is safe to dispose() without an oauthManager', () => {
		resetVscodeMockTracking();
		const fakeMcpService = {} as unknown as import('../mcp/mcpConfigService').TarotMcpConfigService;
		const provider = new McpServersTreeProvider(fakeMcpService, fakeExtensionUri);
		assert.doesNotThrow(() => provider.dispose());
	});
});
