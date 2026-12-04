/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

// Small, deliberately native-DOM-only helpers (no webview involved) shared by the TD-41 E2E
// specs for driving the Command Palette, QuickPick/QuickInput steps, and `{ modal: true }`
// confirm dialogs — the three native-workbench interactions every spec needs at least once.
import { Locator, Page } from '@playwright/test';

/**
 * Clicks `row`, retrying past a transient pointer-event interception from a hover tooltip
 * (`.context-view`) or the empty-editor-group watermark — both observed to linger over a
 * QuickPick row's click point in the first real CI run of this suite (2026-12-04), long enough
 * to exhaust Playwright's own actionability retries (30s) under CPU contention. A mouse move to
 * a neutral corner between attempts clears a stale hover the same way real user input would.
 */
async function clickRowRobustly(page: Page, row: Locator, timeoutMs: number): Promise<void> {
	await row.waitFor({ state: 'visible', timeout: timeoutMs });
	for (let attempt = 1; attempt <= 3; attempt++) {
		try {
			await row.click({ timeout: 10_000 });
			return;
		} catch (err) {
			if (attempt === 3) {
				throw err;
			}
			await page.mouse.move(2, 2);
			await page.waitForTimeout(250);
		}
	}
}

/** Opens the Command Palette and runs `commandTitle` by clicking its exact row (never Enter on
 * the first match, since VS Code's fuzzy ranking can put a longer, unrelated command first —
 * e.g. "New Quick Spec (No Gates)" outranks "New Spec" for the query "New Spec"). */
export async function runCommand(page: Page, commandTitle: string): Promise<void> {
	const input = page.locator('.quick-input-widget input');
	// Under parallel workers, several Electron windows compete for CPU/event-loop time, so a
	// single F1 keypress can land before the window is ready to react to it. Retrying the
	// keypress is cheaper and more robust than a single long wait.
	for (let attempt = 1; attempt <= 3; attempt++) {
		await page.keyboard.press('F1');
		try {
			await input.waitFor({ state: 'visible', timeout: 5_000 });
			break;
		} catch (err) {
			if (attempt === 3) {
				throw err;
			}
		}
	}
	await page.keyboard.type(commandTitle);
	const row = page.locator('.quick-input-list .monaco-list-row', { hasText: commandTitle }).first();
	await clickRowRobustly(page, row, 10_000);
}

/** Picks a QuickPick item by its (sub)string label, waiting for the list to be populated first. */
export async function pickQuickPickItem(page: Page, labelSubstring: string): Promise<void> {
	const row = page.locator('.quick-input-list .monaco-list-row', { hasText: labelSubstring }).first();
	await clickRowRobustly(page, row, 15_000);
}

/** Fills the active QuickInput text box (an `showInputBox`) and accepts it. */
export async function fillQuickInput(page: Page, value: string): Promise<void> {
	const input = page.locator('.quick-input-widget input');
	await input.waitFor({ state: 'visible', timeout: 10_000 });
	await input.fill(value);
	await input.press('Enter');
}

/** Clicks a button on the active `{ modal: true }` confirm dialog (requires
 * `window.dialogStyle: 'custom'`, set by launchCodeOss(), or the dialog is a native OS window
 * Playwright cannot see at all). */
export async function confirmModalDialog(page: Page, buttonName: string, timeoutMs = 10_000): Promise<void> {
	const button = page.getByRole('button', { name: buttonName });
	await button.waitFor({ state: 'visible', timeout: timeoutMs });
	await button.click();
}
