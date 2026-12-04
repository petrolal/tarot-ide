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
	// launchCodeOss() alone can now wait up to 90s for the Electron process plus 90s for the
	// workbench to render; multiWindow.spec.ts launches two windows. 120s was too tight even
	// before the worker/timeout changes above — bumped so a slow-but-eventually-successful CI
	// run times out on symptoms, not on this budget itself.
	timeout: 240_000,
	expect: { timeout: 20_000 },
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	// Each test launches a full Electron + extension host process. 3 workers was fine on this
	// project's own dev boxes, but running 3 of those at once on a standard GitHub-hosted runner
	// starves every window of CPU badly enough to blow past the 60s `.monaco-workbench` wait and
	// make QuickPick rows flicker under transient hover/watermark overlays when clicked (observed
	// in the first real CI run of this suite, 2026-12-04: 5 hard failures + 2 flaky, all timing/
	// contention symptoms). Serialize in CI; keep local runs parallel for faster dev iteration.
	workers: process.env.CI ? 1 : 3,
	reporter: process.env.CI ? [['list'], ['junit', { outputFile: '../../../.build/logs/tarot-e2e/junit.xml' }]] : 'list',
	outputDir: '../../../.build/logs/tarot-e2e/test-results',
});
