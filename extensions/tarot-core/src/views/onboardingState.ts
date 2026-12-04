/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { AgentStatus } from '../agents/types';

/**
 * TD-46: the Agent Panel's empty state (`media/webview/panel.js`'s `renderMessages`) swaps its
 * normal Vibe/Spec/Plan mode cards for a first-run onboarding block — per-CLI install hints plus
 * a Re-detect action — once detection has run at least once (`agents.length > 0`, so onboarding
 * never flashes before the initial `runtimeManager.refresh()` resolves) and found nothing on
 * PATH.
 */
export function shouldShowAgentOnboarding(agents: readonly AgentStatus[]): boolean {
	return agents.length > 0 && !agents.some(a => a.available);
}

/**
 * Backs the Agent Panel's `refreshAgents` webview message (the onboarding block's Re-detect
 * button). Delegating through this pure function, instead of calling `runtimeManager.refresh()`
 * directly in the webview message switch, keeps the "Re-detect re-runs detection" wiring
 * unit-testable without the VS Code webview plumbing.
 */
export async function handleAgentOnboardingRedetect(refresh: () => Promise<unknown>): Promise<void> {
	await refresh();
}
