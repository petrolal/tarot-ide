/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { defineConfig } from '@playwright/test';

// TD-41: real Code OSS + tarot-core Electron smoke suite. Each spec launches its own isolated
// window (see lib/launchCodeOss.ts), so these never share state and can run with real parallel
// workers; only the dedicated multi-window spec intentionally launches more than one window
// inside a single test.
export default defineConfig({
	testDir: './tests',
	timeout: 120_000,
	expect: { timeout: 20_000 },
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	// Each test launches a full Electron + extension host process; capping workers keeps CPU
	// contention (and the keyboard-event flakiness it causes — see runCommand()'s retry) low
	// without serializing the whole suite.
	workers: 3,
	reporter: process.env.CI ? [['list'], ['junit', { outputFile: '../../../.build/logs/tarot-e2e/junit.xml' }]] : 'list',
	outputDir: '../../../.build/logs/tarot-e2e/test-results',
});
