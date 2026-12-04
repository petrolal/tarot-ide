/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { test, expect } from '@playwright/test';
import { launchCodeOss } from '../lib/launchCodeOss';
import { runCommand, pickQuickPickItem, fillQuickInput, confirmModalDialog } from '../lib/workbenchActions';

test.describe('TD-41: workflow run', () => {
	test('a bundled recipe runs to completion through the real workflow engine + fake CLI', async () => {
		// Workflows are opt-in (tarot.workflows.enabled); without this the command just shows a
		// "Workflows are opt-in, enable them now?" toast instead of the recipe picker.
		const window = await launchCodeOss({ settings: { 'tarot.workflows.enabled': true } });
		try {
			const { page } = window;

			await runCommand(page, 'Tarot IDE: Run Workflow Recipe');
			// One of the bundled recipes under extensions/tarot-core/recipes/.
			await pickQuickPickItem(page, 'autoresearch');
			await fillQuickInput(page, 'E2E smoke test run');
			await confirmModalDialog(page, 'Run Workflow');

			// Both the screen-reader alert and the visible notification text match this, so scope
			// to the notification toast to keep the assertion to one element.
			await expect(page.locator('.notifications-toasts').getByText(/Workflow "autoresearch" finished:/)).toBeVisible({ timeout: 30_000 });
		} finally {
			await window.close();
		}
	});
});
