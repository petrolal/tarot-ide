/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { test, expect } from '@playwright/test';
import { launchCodeOss, findFrameWithSelector } from '../lib/launchCodeOss';
import { runCommand } from '../lib/workbenchActions';

test.describe('TD-41: accessibility', () => {
	test('toggling Plain-Text Accessibility Mode flips the webview body class', async () => {
		const window = await launchCodeOss();
		try {
			const { page } = window;
			const frame = await findFrameWithSelector(page, '#messages');

			await expect.poll(() => frame.evaluate(() => document.body.classList.contains('tarot-plain-text-mode'))).toBe(false);

			await runCommand(page, 'Tarot IDE: Toggle Plain-Text Accessibility Mode');
			await expect.poll(() => frame.evaluate(() => document.body.classList.contains('tarot-plain-text-mode'))).toBe(true);

			await runCommand(page, 'Tarot IDE: Toggle Plain-Text Accessibility Mode');
			await expect.poll(() => frame.evaluate(() => document.body.classList.contains('tarot-plain-text-mode'))).toBe(false);
		} finally {
			await window.close();
		}
	});
});
