/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs';
import * as path from 'node:path';
import { test, expect } from '@playwright/test';
import { launchCodeOss } from '../lib/launchCodeOss';
import { runCommand, pickQuickPickItem, fillQuickInput } from '../lib/workbenchActions';

test.describe('TD-41: Spec stepper', () => {
	test('creating a spec advances the editor-title stepper through Requirements → Design → Task list', async () => {
		const window = await launchCodeOss();
		try {
			const { page, workspacePath } = window;
			const slug = 'e2e-smoke-spec';

			await runCommand(page, 'Tarot IDE: New Spec');
			await pickQuickPickItem(page, 'Feature (Requirements-First · EARS)');
			await fillQuickInput(page, slug);

			// TarotSpecService.createSpec() writes all three phase files up front (requirements.md
			// is just the entry point for this creation kind) — real filesystem effects of the
			// real command, not a mocked specService.
			const specDir = path.join(workspacePath, '.tarot', 'specs', slug);
			await expect.poll(() => fs.existsSync(path.join(specDir, 'requirements.md'))).toBe(true);
			expect(fs.existsSync(path.join(specDir, 'design.md'))).toBe(true);
			expect(fs.existsSync(path.join(specDir, 'tasks.md'))).toBe(true);

			// The stepper itself: the editor title area's phase breadcrumb (1 Requirements >
			// 2 Design > 3 Task list) that `computeSpecStepperSteps()` drives.
			await expect(page.getByText('Requirements', { exact: true })).toBeVisible();
			await expect(page.getByText('Design', { exact: true })).toBeVisible();
			await expect(page.getByText('Task list', { exact: true })).toBeVisible();

			// Advancing the stepper opens the next phase file as the active editor tab.
			await page.getByText('Design', { exact: true }).click();
			await expect.poll(async () => page.locator('.tab.active .label-name', { hasText: 'design.md' }).count()).toBeGreaterThan(0);

			await page.getByText('Task list', { exact: true }).click();
			await expect.poll(async () => page.locator('.tab.active .label-name', { hasText: 'tasks.md' }).count()).toBeGreaterThan(0);
		} finally {
			await window.close();
		}
	});
});
