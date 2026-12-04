/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { test, expect } from '@playwright/test';
import { launchCodeOss, findFrameWithSelector } from '../lib/launchCodeOss';

test.describe('TD-41: agent panel', () => {
	test('renders with the composer and workflow pills', async () => {
		const window = await launchCodeOss();
		try {
			const frame = await findFrameWithSelector(window.page, '#prompt-input');
			await expect(frame.locator('#prompt-input')).toBeVisible();
			await expect(frame.locator('#btn-send')).toBeVisible();
			await expect(frame.locator('#messages')).toBeVisible();
			// The empty-state workflow pills (Vibe/Spec/Plan/Bug Fix/Quick Spec) confirm the
			// panel's webview script actually ran, not just that the iframe shell exists.
			await expect(frame.getByText('Vibe', { exact: true })).toBeVisible();
			await expect(frame.locator('.mode-card-title', { hasText: /^Spec$/ })).toBeVisible();
		} finally {
			await window.close();
		}
	});

	test('a prompt round-trips through the real adapter, fake CLI, and stream-json parser', async () => {
		const window = await launchCodeOss();
		try {
			const frame = await findFrameWithSelector(window.page, '#prompt-input');
			const nonce = `e2e-${Date.now()}`;
			await frame.locator('#prompt-input').click();
			await frame.locator('#prompt-input').fill(`Please say TAROT_E2E_ECHO:${nonce}`);
			await frame.locator('#btn-send').click();

			// This exercises the full real path: ClaudeCodeAdapter.run() spawns fake-cli.mjs via
			// child_process.spawn, its stdout is parsed line-by-line by parseClaudeStreamJsonLine()
			// (both unmocked, unlike extensions/tarot-core's own node:test unit suite), and the
			// webview renders the resulting `text`/`status` AgentEvents.
			await expect(frame.locator('#messages')).toContainText(`Echo: ${nonce}`, { timeout: 20_000 });
		} finally {
			await window.close();
		}
	});
});
