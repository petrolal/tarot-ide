/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { test, expect } from '@playwright/test';
import { launchCodeOss, findFrameWithSelector } from '../lib/launchCodeOss';

// This is the scenario STABILITY_CHECKLIST.md calls out by name for TD-41: "Teria pego o freeze
// do '#####'" — a real past renderer-freeze regression triggered by opening a second window.
// A unit test of tarot-core's sync/session-reconciliation logic in isolation cannot reproduce a
// renderer freeze; only two real windows, each with a real extension host, driving the real
// workbench renderer can.
test.describe('TD-41: multiple windows', () => {
	test('opening a second window does not freeze the first window\'s renderer', async () => {
		const window1 = await launchCodeOss();
		let window2: Awaited<ReturnType<typeof launchCodeOss>> | undefined;
		try {
			const frame1 = await findFrameWithSelector(window1.page, '#prompt-input');
			await expect(frame1.locator('#prompt-input')).toBeVisible();

			window2 = await launchCodeOss();
			const frame2 = await findFrameWithSelector(window2.page, '#prompt-input');
			await expect(frame2.locator('#prompt-input')).toBeVisible();

			// The actual regression check: window1's renderer must still respond to input/evaluate
			// after window2 opened (session-sync reconciliation across windows was what froze it).
			await expect.poll(() => window1.page.evaluate(() => document.readyState), { timeout: 15_000 }).toBe('complete');
			const nonce1 = `w1-${Date.now()}`;
			await frame1.locator('#prompt-input').click();
			await frame1.locator('#prompt-input').fill(`TAROT_E2E_ECHO:${nonce1}`);
			await frame1.locator('#btn-send').click();
			await expect(frame1.locator('#messages')).toContainText(`Echo: ${nonce1}`, { timeout: 20_000 });

			// And window2 must be independently usable too, not just "not crashed".
			const nonce2 = `w2-${Date.now()}`;
			await frame2.locator('#prompt-input').click();
			await frame2.locator('#prompt-input').fill(`TAROT_E2E_ECHO:${nonce2}`);
			await frame2.locator('#btn-send').click();
			await expect(frame2.locator('#messages')).toContainText(`Echo: ${nonce2}`, { timeout: 20_000 });
		} finally {
			await window2?.close();
			await window1.close();
		}
	});
});
