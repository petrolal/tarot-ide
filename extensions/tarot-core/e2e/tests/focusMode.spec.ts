/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { test, expect } from '@playwright/test';
import { launchCodeOss } from '../lib/launchCodeOss';
import { runCommand } from '../lib/workbenchActions';

test.describe('TD-41: Focus Mode', () => {
	test('toggling Focus Mode opens and closes the dedicated "Tarot Agent Mode" editor tab', async () => {
		const window = await launchCodeOss();
		try {
			const { page } = window;

			await runCommand(page, 'Tarot IDE: Toggle Agent Focus Mode');
			await expect(page.locator('.tab', { hasText: 'Tarot Agent Mode' })).toBeVisible({ timeout: 15_000 });

			// FocusModeView opens a real WebviewPanel ('tarot.agentFocusMode'); confirm its
			// content actually rendered, not just that the empty tab exists.
			const focusFrame = page.frameLocator('iframe.webview.ready').last().frameLocator('#active-frame');
			await expect(focusFrame.locator('body')).not.toBeEmpty({ timeout: 15_000 });

			await runCommand(page, 'Tarot IDE: Toggle Agent Focus Mode');
			await expect(page.locator('.tab', { hasText: 'Tarot Agent Mode' })).toHaveCount(0, { timeout: 15_000 });
		} finally {
			await window.close();
		}
	});
});
