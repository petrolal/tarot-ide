/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { handleAgentOnboardingRedetect, shouldShowAgentOnboarding } from '../views/onboardingState';
import { AgentStatus } from '../agents/types';

function status(id: string, available: boolean): AgentStatus {
	return { id, displayName: id, binary: id, available };
}

describe('views.onboardingState.shouldShowAgentOnboarding (TD-46)', () => {
	it('shows onboarding when 0 agents are available', () => {
		assert.equal(shouldShowAgentOnboarding([status('claude', false), status('codex', false), status('agy', false)]), true);
	});

	it('hides onboarding once at least one agent is available', () => {
		assert.equal(shouldShowAgentOnboarding([status('claude', true), status('codex', false), status('agy', false)]), false);
	});

	it('hides onboarding before detection has run at all (empty statuses list)', () => {
		// `agents` starts as [] in the webview and in `AgentRuntimeManager` before the first
		// `refresh()` resolves — must not flash the "no CLI found" screen during that window.
		assert.equal(shouldShowAgentOnboarding([]), false);
	});
});

describe('views.onboardingState.handleAgentOnboardingRedetect (TD-46)', () => {
	it('Re-detect calls refresh()', async () => {
		let callCount = 0;
		const refresh = async () => {
			callCount += 1;
			return [];
		};
		await handleAgentOnboardingRedetect(refresh);
		assert.equal(callCount, 1);
	});

	it('propagates a rejected refresh() instead of swallowing it', async () => {
		const refresh = async () => { throw new Error('detect failed'); };
		await assert.rejects(() => handleAgentOnboardingRedetect(refresh), /detect failed/);
	});
});
