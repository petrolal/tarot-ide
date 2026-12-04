/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

// TD-41 real E2E smoke launcher: boots the actual built Code OSS + tarot-core Electron app
// (not a mock, not a unit-level stub of the extension host) via Playwright's `_electron`
// driver, the same primitive test/automation/src/playwrightElectron.ts uses for upstream's
// own smoke tests. Deliberately standalone (does not depend on test/automation's compiled
// output or its `--enable-smoke-test-driver` bridge) so this suite has one fewer build step
// and can talk to the webview DOM directly through Playwright's own frame APIs.
import { _electron as electron, ElectronApplication, Page } from '@playwright/test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const repoRoot = path.resolve(__dirname, '..', '..', '..', '..');
const tarotCoreRoot = path.resolve(__dirname, '..', '..');

export interface LaunchedWindow {
	readonly app: ElectronApplication;
	readonly page: Page;
	readonly userDataDir: string;
	readonly extensionsDir: string;
	readonly workspacePath: string;
	close(): Promise<void>;
}

export interface LaunchOverrides {
	/** Extra `tarot.*` settings merged into the throwaway profile's User/settings.json. */
	readonly settings?: Record<string, unknown>;
	/** Opens this many empty workspace folders instead of the default single one. */
	readonly workspacePath?: string;
}

function getElectronExecutablePath(): string {
	// Mirrors test/automation/src/electron.ts::getDevElectronPath() for the platforms CI runs
	// on (Linux); kept local so this suite has no dependency on that package's compiled output.
	const productJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'product.json'), 'utf8')) as { applicationName: string };
	switch (process.platform) {
		case 'linux':
			return path.join(repoRoot, '.build', 'electron', productJson.applicationName);
		case 'darwin': {
			const product = JSON.parse(fs.readFileSync(path.join(repoRoot, 'product.json'), 'utf8')) as { nameLong: string; nameShort: string };
			return path.join(repoRoot, '.build', 'electron', `${product.nameLong}.app`, 'Contents', 'MacOS', product.nameShort);
		}
		case 'win32': {
			const product = JSON.parse(fs.readFileSync(path.join(repoRoot, 'product.json'), 'utf8')) as { nameShort: string };
			return path.join(repoRoot, '.build', 'electron', `${product.nameShort}.exe`);
		}
		default:
			throw new Error(`Unsupported platform for the TD-41 E2E launcher: ${process.platform}`);
	}
}

function mkdtemp(prefix: string): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/**
 * Launches a single isolated Code OSS window with tarot-core loaded as the dev extension
 * under test (`--extensionDevelopmentPath`), a throwaway user-data-dir/extensions-dir/
 * workspace, and `tarot.agents.default`/`tarot.agents.paths.claude` pre-pointed at the
 * `fake-cli.mjs` fixture so the agent panel never spawns a real CLI or spends API credits.
 */
export async function launchCodeOss(overrides: LaunchOverrides = {}): Promise<LaunchedWindow> {
	const electronPath = getElectronExecutablePath();
	if (!fs.existsSync(electronPath)) {
		throw new Error(
			`Electron executable not found at ${electronPath}. Run 'pnpm run electron' and ` +
			`'pnpm run compile-tarot' (and 'pnpm exec gulp compile-extension:tarot-core') before the E2E suite.`,
		);
	}

	const userDataDir = mkdtemp('tarot-e2e-user-data-');
	const extensionsDir = mkdtemp('tarot-e2e-extensions-');
	const workspacePath = overrides.workspacePath ?? mkdtemp('tarot-e2e-workspace-');
	const crashesDir = mkdtemp('tarot-e2e-crashes-');
	const logsDir = mkdtemp('tarot-e2e-logs-');

	const fakeCliPath = path.join(tarotCoreRoot, 'e2e', 'fixtures', 'fake-cli.mjs');
	fs.chmodSync(fakeCliPath, 0o755);

	const userSettingsDir = path.join(userDataDir, 'User');
	fs.mkdirSync(userSettingsDir, { recursive: true });
	const settings = {
		'tarot.agents.default': 'claude',
		'tarot.agents.paths.claude': fakeCliPath,
		'window.restoreWindows': 'none',
		'workbench.startupEditor': 'none',
		'telemetry.telemetryLevel': 'off',
		'update.mode': 'none',
		// `showInformationMessage(..., { modal: true })` (e.g. the workflow-run approval gate)
		// otherwise opens a native OS dialog, which sits outside the Chromium render tree and
		// is therefore invisible to Playwright — exactly the file-dialog problem the `launch`
		// skill documents (.agents/skills/launch/SKILL.md), but for message boxes instead of
		// file pickers. 'custom' keeps every dialog inside the page as driveable DOM.
		'window.dialogStyle': 'custom',
		...overrides.settings,
	};
	fs.writeFileSync(path.join(userSettingsDir, 'settings.json'), JSON.stringify(settings, null, 2), 'utf8');

	const args = [
		// In dev mode (unpackaged), Electron loads the app from a directory given as its first
		// positional argument — see test/automation/src/electron.ts::resolveElectronConfiguration
		// (`args.unshift(options.sourceAppRoot ?? root)` when there is no packaged `codePath`).
		// Without this, Playwright's `_electron.launch()` tries to resolve the *next* arg
		// (the workspace path) as the Electron app itself and fails with "Cannot find module".
		repoRoot,
		workspacePath,
		`--extensionDevelopmentPath=${tarotCoreRoot}`,
		`--user-data-dir=${userDataDir}`,
		`--extensions-dir=${extensionsDir}`,
		'--disable-workspace-trust',
		'--skip-release-notes',
		'--skip-welcome',
		'--disable-telemetry',
		'--disable-experiments',
		'--disable-updates',
		'--no-cached-data',
		'--no-sandbox', // CI runners (and this sandboxed dev box) lack the user-namespace privileges Chromium's sandbox needs
		`--crash-reporter-directory=${crashesDir}`,
		`--logsPath=${logsDir}`,
	];

	const app = await electron.launch({
		executablePath: electronPath,
		args,
		// VSCODE_DEV switches EnvironmentMainService#isBuilt to false, which is what makes the
		// main process load workbench-dev.html (unbundled, per-module <script> tags) instead of
		// the packaged workbench.html, which references a bundled workbench.desktop.main.css/js
		// that plain `pnpm run compile-tarot` never produces (only the real packaging/minify
		// pipeline does). Without this the window loads a blank page with MIME-type console
		// errors instead of the real workbench.
		env: { ...process.env, NO_COLOR: '1', VSCODE_DEV: '1' },
		timeout: 90_000,
	});

	let page = app.windows()[0];
	if (!page) {
		page = await app.waitForEvent('window', { timeout: 90_000 });
	}
	await page.waitForLoadState('domcontentloaded');
	// Wait for the workbench shell itself (not just the HTML document) and the built-in
	// extension host to finish activating tarot-core, so a test's first interaction (often an F1
	// keypress) never races a still-settling window. 90s (not 60s) gives headroom for a CI
	// runner's first, cold-cache Electron start now that playwright.config.ts serializes workers
	// in CI instead of running 3 at once — the actual cause of the timeouts this margin guards
	// against, not something this wait alone can fix.
	await page.locator('.monaco-workbench').waitFor({ state: 'visible', timeout: 90_000 });
	await page.waitForTimeout(1_000);

	return {
		app,
		page,
		userDataDir,
		extensionsDir,
		workspacePath,
		async close() {
			await app.close().catch(() => { /* already gone */ });
			for (const dir of [userDataDir, extensionsDir, workspacePath, crashesDir, logsDir]) {
				fs.rmSync(dir, { recursive: true, force: true });
			}
		},
	};
}

/**
 * VS Code webviews render inside a sandboxed `iframe.webview.ready` host which itself embeds
 * the real extension content in a nested `#active-frame` iframe (see
 * src/vs/workbench/contrib/webview/browser/pre/index.html). `page.frames()` already flattens
 * the whole frame tree, so this just finds whichever frame currently has our selector instead
 * of hand-chaining frameLocators — simpler, and resilient to nesting depth changing upstream.
 */
export async function findFrameWithSelector(page: Page, selector: string, timeoutMs = 30_000) {
	const start = Date.now();
	let lastError: unknown;
	while (Date.now() - start < timeoutMs) {
		for (const frame of page.frames()) {
			try {
				const count = await frame.locator(selector).count();
				if (count > 0) {
					return frame;
				}
			} catch (err) {
				lastError = err;
			}
		}
		await page.waitForTimeout(200);
	}
	throw new Error(`Timed out after ${timeoutMs}ms waiting for a frame containing '${selector}'. Last error: ${String(lastError)}`);
}
