/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { TurnDiscoveryCache } from '../views/turnDiscoveryCache';

describe('views.TurnDiscoveryCache (TD-21)', () => {
	it('reuses cached discovery results across consecutive turns until invalidated', async () => {
		const cache = new TurnDiscoveryCache();
		let powersCalls = 0;
		let skillsCalls = 0;
		let mcpCalls = 0;

		const powersService = {
			discover: async () => {
				powersCalls++;
				return [];
			},
		};
		const skillsService = {
			discover: async () => {
				skillsCalls++;
				return [];
			},
		};
		const mcpService = {
			discover: async () => {
				mcpCalls++;
				return { servers: [], errors: [] };
			},
		};

		// Turn 1
		await cache.getPowers(powersService, '/ws', true);
		await cache.getSkills(skillsService, '/ws', true);
		await cache.getMcp(mcpService, '/ws', true);

		// Turn 2 (no file changes) — must reuse cached results
		await cache.getPowers(powersService, '/ws', true);
		await cache.getSkills(skillsService, '/ws', true);
		await cache.getMcp(mcpService, '/ws', true);

		assert.equal(powersCalls, 1);
		assert.equal(skillsCalls, 1);
		assert.equal(mcpCalls, 1);

		// Skills file changes — only skills cache is invalidated
		cache.invalidateForPath('/ws/.tarot/skills/my-skill/SKILL.md');
		await cache.getPowers(powersService, '/ws', true);
		await cache.getSkills(skillsService, '/ws', true);
		await cache.getMcp(mcpService, '/ws', true);

		assert.equal(powersCalls, 1);
		assert.equal(skillsCalls, 2);
		assert.equal(mcpCalls, 1);

		// Powers file changes — invalidates powers, skills, and mcp (powers bundle both)
		cache.invalidateForPath('/ws/.tarot/powers/demo/plugin.json');
		await cache.getPowers(powersService, '/ws', true);
		await cache.getSkills(skillsService, '/ws', true);
		await cache.getMcp(mcpService, '/ws', true);

		assert.equal(powersCalls, 2);
		assert.equal(skillsCalls, 3);
		assert.equal(mcpCalls, 2);
	});

	it('separates cache keys by workspace root and trust state', async () => {
		const cache = new TurnDiscoveryCache();
		let calls = 0;
		const powersService = {
			discover: async () => {
				calls++;
				return [];
			},
		};

		await cache.getPowers(powersService, '/ws-a', false);
		await cache.getPowers(powersService, '/ws-a', true);
		await cache.getPowers(powersService, '/ws-b', true);
		await cache.getPowers(powersService, '/ws-a', true); // hit

		assert.equal(calls, 3);
	});
});
