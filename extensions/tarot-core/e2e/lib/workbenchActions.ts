/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

// Small, deliberately native-DOM-only helpers (no webview involved) shared by the TD-41 E2E
// specs for driving the Command Palette, QuickPick/QuickInput steps, and `{ modal: true }`
// confirm dialogs — the three native-workbench interactions every spec needs at least once.
import { Locator, Page } from '@playwright/test';

/**
 * Selects `row` — preferring the keyboard over the mouse whenever it's safe to.
 *
 * VS Code auto-focuses its best/first QuickPick match as soon as the list renders; when `row`
 * IS that already-focused item, pressing Enter on the picker's own input selects it with zero
 * dependency on the row's visibility or layout, sidestepping two distinct failures seen in the
 * first real CI runs of this suite (2026-12-04): a transient hover/watermark overlay
 * intercepting the click point under CPU contention (fixed by serializing workers, but kept
 * guarded against here too), and — still reproducing with workers serialized — the recipe
 * picker's matched row reporting "not visible" for 30s+ straight even though Playwright can
 * locate it, for a bundled-recipes QuickPick whose items (built from an `await`ed disk read,
 * unlike the static command-palette/spec-type lists the other specs pick from) are populated
 * synchronously before `showQuickPick` is even called, so it isn't a late-arriving-items race —
 * whatever the exact layout cause, Enter has no dependency on it. Only falls back to clicking
 * when `row` isn't the one already focused (so Enter would pick the wrong item).
 */
async function clickRowRobustly(page: Page, row: Locator, timeoutMs: number): Promise<void> {
	await row.waitFor({ state: 'visible', timeout: timeoutMs });
	const isFocused = await row.evaluate(el => el.classList.contains('focused') || el.getAttribute('aria-selected') === 'true').catch(() => false);
	if (isFocused) {
		const input = page.locator('.quick-input-widget input');
		await input.press('Enter');
		// VS Code reuses the SAME input element across successive QuickPick/QuickInput sessions
		// (just re-labels it), so a caller's very next `waitFor({state:'visible'})` for the NEXT
		// session can otherwise match THIS element mid-teardown — reproduced in CI (2026-12-04):
		// a hidden <input> still carrying the just-closed session's old aria-label. Confirm this
		// one actually finished closing before handing control back.
		await input.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => undefined);
		return;
	}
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

/**
 * Picks a QuickPick item by its (sub)string label.
 *
 * Types `labelSubstring` into the picker's own filter box first — exactly like `runCommand()`
 * does for the command palette — instead of relying on whichever item VS Code highlights by
 * default before any input. That default-highlighted item visually looks "focused" in the DOM,
 * but accepting it via Enter without ever filtering reproducibly resolved `showQuickPick()` with
 * `undefined` for the bundled-recipes picker in CI (2026-12-04): the command then returned early
 * with no further prompt, and the test hung waiting for one. Filtering runs the picker through
 * its normal, well-tested focus-sync path — the same one `runCommand()` already relies on
 * successfully across every spec in this suite.
 */
export async function pickQuickPickItem(page: Page, labelSubstring: string): Promise<void> {
	const input = page.locator('.quick-input-widget input');
	await input.waitFor({ state: 'visible', timeout: 15_000 });
	await input.type(labelSubstring);
	const row = page.locator('.quick-input-list .monaco-list-row', { hasText: labelSubstring }).first();
	await clickRowRobustly(page, row, 10_000);
}

/** Fills the active QuickInput text box (an `showInputBox`) and accepts it. */
export async function fillQuickInput(page: Page, value: string): Promise<void> {
	const input = page.locator('.quick-input-widget input');
	await input.waitFor({ state: 'visible', timeout: 15_000 });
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
