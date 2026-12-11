/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import './vscodeViewTestShim';
import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HooksTreeProvider, LocalAgentsTreeProvider, McpServersTreeProvider, SteeringTreeProvider } from '../views/tarotSidebarViews';
import { resetVscodeMockTracking, trackedWatchers, vscodeMock } from './vscodeViewTestShim';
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

describe('SteeringTreeProvider external rules & trust gates (EXT-01, EXT-04)', () => {
	it('surfaces external rules under an External group with externalSource and watches external globs', async () => {
		resetVscodeMockTracking();
		const watchedGlobs: string[] = [];
		const origCreateWatcher = vscodeMock.workspace.createFileSystemWatcher;
		vscodeMock.workspace.createFileSystemWatcher = ((glob: string) => {
			watchedGlobs.push(glob);
			return origCreateWatcher();
		}) as unknown as typeof origCreateWatcher;

		const fakeDocs = [
			{
				id: 'agents-root',
				name: 'AGENTS.md',
				fileName: 'AGENTS.md',
				filePath: '/ws/AGENTS.md',
				scope: 'agentsMd' as const,
				inclusion: 'always' as const,
				body: 'Root agents',
				raw: 'Root agents',
			},
			{
				id: 'external-claude',
				name: 'external-claude',
				fileName: 'CLAUDE.md',
				filePath: '/ws/CLAUDE.md',
				scope: 'external' as const,
				externalSource: 'claude' as const,
				inclusion: 'always' as const,
				body: 'Claude rules',
				raw: 'Claude rules',
			},
			{
				id: 'copilot-ts',
				name: 'ts',
				fileName: '.github/instructions/ts.instructions.md',
				filePath: '/ws/.github/instructions/ts.instructions.md',
				scope: 'external' as const,
				externalSource: 'copilot' as const,
				inclusion: 'fileMatch' as const,
				fileMatchPattern: '**/*.ts',
				body: 'TS rules',
				raw: 'TS rules',
			},
		];
		const fakeSteeringService = {
			discover: async () => fakeDocs,
		} as unknown as import('../steering/steeringService').TarotSteeringService;

		const prevTrusted = vscodeMock.workspace.isTrusted;
		const prevFolders = vscodeMock.workspace.workspaceFolders;
		vscodeMock.workspace.isTrusted = true;
		vscodeMock.workspace.workspaceFolders = [{ uri: { fsPath: '/ws' } }];

		const provider = new SteeringTreeProvider(fakeSteeringService, fakeExtensionUri);
		try {
			assert.ok(watchedGlobs.includes('**/CLAUDE.md'));
			assert.ok(watchedGlobs.includes('**/.github/instructions/*.instructions.md'));
			assert.ok(watchedGlobs.includes('**/.cursor/rules/*.{mdc,md}'));

			const groups = await provider.getChildren();
			assert.deepEqual(groups.map(g => g.label), ['AGENTS.md', 'External']);

			const externalGroup = groups[1];
			assert.equal(externalGroup.children?.length, 2);
			assert.equal(externalGroup.children?.[0].description, 'claude · always');
			assert.equal(externalGroup.children?.[1].description, 'copilot · fileMatch · **/*.ts');
			assert.match(String(externalGroup.children?.[1].tooltip), /\(external: copilot\)/);
		} finally {
			provider.dispose();
			vscodeMock.workspace.isTrusted = prevTrusted;
			vscodeMock.workspace.workspaceFolders = prevFolders;
			vscodeMock.workspace.createFileSystemWatcher = origCreateWatcher;
		}
	});

	it('omits External group when there are no external rules and returns [] when untrusted or in Safe Mode', async () => {
		resetVscodeMockTracking();
		const fakeSteeringService = {
			discover: async () => [
				{
					id: 'agents-root',
					name: 'AGENTS.md',
					fileName: 'AGENTS.md',
					filePath: '/ws/AGENTS.md',
					scope: 'agentsMd' as const,
					inclusion: 'always' as const,
					body: 'Root agents',
					raw: 'Root agents',
				},
			],
		} as unknown as import('../steering/steeringService').TarotSteeringService;

		const prevTrusted = vscodeMock.workspace.isTrusted;
		const prevSafe = process.env.TAROT_SAFE_MODE;
		const provider = new SteeringTreeProvider(fakeSteeringService, fakeExtensionUri);
		try {
			vscodeMock.workspace.isTrusted = true;
			delete process.env.TAROT_SAFE_MODE;
			const groups = await provider.getChildren();
			assert.deepEqual(groups.map(g => g.label), ['AGENTS.md']);

			vscodeMock.workspace.isTrusted = false;
			assert.deepEqual(await provider.getChildren(), []);

			vscodeMock.workspace.isTrusted = true;
			process.env.TAROT_SAFE_MODE = '1';
			assert.deepEqual(await provider.getChildren(), []);
		} finally {
			provider.dispose();
			vscodeMock.workspace.isTrusted = prevTrusted;
			if (prevSafe === undefined) {
				delete process.env.TAROT_SAFE_MODE;
			} else {
				process.env.TAROT_SAFE_MODE = prevSafe;
			}
		}
	});
});
