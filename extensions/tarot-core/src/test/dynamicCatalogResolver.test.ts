/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { BUILT_IN_AGENT_PROFILES } from '../agents/customAgentService';
import { resolveDynamicCatalogs } from '../views/dynamicCatalogResolver';

describe('views.dynamicCatalogResolver (TD-17)', () => {
	it('returns only built-in profiles and empty commands when workspace is untrusted', async () => {
		let called = false;
		const snapshot = await resolveDynamicCatalogs(
			{
				discoverCustomAgents: async () => { called = true; return []; },
				discoverSkills: async () => { called = true; return []; },
				discoverSteering: async () => { called = true; return []; },
			},
			{ workspaceRoot: '/workspace', trusted: false },
		);
		assert.equal(called, false);
		assert.equal(snapshot.agentProfiles.length, BUILT_IN_AGENT_PROFILES.length);
		assert.deepEqual(snapshot.manualSteeringCommands, []);
	});

	it('merges skills and manual/auto steering commands, preferring skills on ID collision', async () => {
		const snapshot = await resolveDynamicCatalogs(
			{
				discoverCustomAgents: async () => [...BUILT_IN_AGENT_PROFILES],
				discoverSkills: async () => [
					{ id: 'audit', name: 'Security Audit', description: 'Run audit' },
					{ id: 'lint', name: 'Lint' },
				],
				discoverSteering: async () => [
					{ id: 'audit', inclusion: 'manual', description: 'Duplicate steering', fileName: 'audit.md' },
					{ id: 'always-rule', inclusion: 'always', description: 'Ignored', fileName: 'always.md' },
					{ id: 'guide', inclusion: 'auto', fileName: 'guide.md' },
				],
			},
			{ workspaceRoot: '/workspace', trusted: true },
		);

		assert.deepEqual(snapshot.manualSteeringCommands, [
			{ command: '/audit', id: 'audit', description: '[skill] Run audit' },
			{ command: '/lint', id: 'lint', description: '[skill] Lint' },
			{ command: '/guide', id: 'guide', description: 'guide.md' },
		]);
	});
});
