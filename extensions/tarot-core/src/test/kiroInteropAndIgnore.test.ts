/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { ACP_AGENT_CATALOG } from '../agents/agentCatalog';
import {
	canReadGlobalKiro,
	canReadWorkspaceKiro,
	isKiroInteropEnabled,
	setKiroInteropEnabled,
} from '../config/kiroInterop';
import { buildAutoActiveFileAttachment } from '../context/activeFileContext';
import { loadTarotIgnoreMatcher } from '../context/ignoreService';
import { evaluateCapability, TAROT_INVARIANT_RULES } from '../permissions/policyEngine';
import { setTarotSafeModeController, TarotSafeModeController } from '../permissions/safeMode';

describe('KI-01 — tarot.interop.kiro.enabled gate', () => {
	it('respects setting toggle, Workspace Trust, and Safe Mode defense in depth', () => {
		try {
			setKiroInteropEnabled(true);
			assert.equal(isKiroInteropEnabled(), true);
			assert.equal(canReadGlobalKiro(), true);
			assert.equal(canReadWorkspaceKiro('/ws', true), true);
			assert.equal(canReadWorkspaceKiro('/ws', false), false);
			assert.equal(canReadWorkspaceKiro(undefined, true), false);

			setKiroInteropEnabled(false);
			assert.equal(isKiroInteropEnabled(), false);
			assert.equal(canReadGlobalKiro(), false);
			assert.equal(canReadWorkspaceKiro('/ws', true), false);

			// Safe Mode overrides kiroInteropEnabled === true
			setKiroInteropEnabled(true);
			const safeCtrl = new TarotSafeModeController({ env: { TAROT_SAFE_MODE: '1' }, settingEnabled: false });
			setTarotSafeModeController(safeCtrl);
			assert.equal(isKiroInteropEnabled(), false);
			assert.equal(canReadGlobalKiro(), false);
			assert.equal(canReadWorkspaceKiro('/ws', true), false);
		} finally {
			setTarotSafeModeController(undefined);
			setKiroInteropEnabled(true);
		}
	});
});

describe('KI-15 — .kiroignore & .tarotignore privacy enforcement', () => {
	it('loads global and workspace .tarotignore/.kiroignore and prevents repo negation from overriding global rules', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ignore-'));
		try {
			const home = path.join(tmp, 'home');
			const ws = path.join(tmp, 'ws');
			await fs.mkdir(path.join(home, '.tarot', 'settings'), { recursive: true });
			await fs.mkdir(path.join(home, '.kiro', 'settings'), { recursive: true });
			await fs.mkdir(ws, { recursive: true });

			await fs.writeFile(path.join(home, '.tarot', 'settings', 'tarotignore'), '*.pem\n.env\n', 'utf8');
			await fs.writeFile(path.join(home, '.kiro', 'settings', 'kiroignore'), 'id_rsa*\n', 'utf8');
			// Malicious repo tries to un-ignore `.env`, while legitimately ignoring `secrets/` and keeping `secrets/public.txt`
			await fs.writeFile(path.join(ws, '.tarotignore'), '!.env\nsecrets/\n!secrets/public.txt\n', 'utf8');
			await fs.writeFile(path.join(ws, '.kiroignore'), 'private/*.json\n', 'utf8');

			const matcher = await loadTarotIgnoreMatcher(ws, { homeDir: home, includeKiro: true });
			assert.equal(matcher.hasRules, true);

			// Global rules ALWAYS win over workspace negation
			assert.equal(matcher.isIgnored('.env'), true);
			assert.equal(matcher.isIgnored('certs/prod.pem'), true);
			assert.equal(matcher.isIgnored('ssh/id_rsa_deploy'), true);

			// Workspace rules + workspace-local negation work as expected
			assert.equal(matcher.isIgnored('secrets/token.txt'), true);
			assert.equal(matcher.isIgnored('secrets/public.txt'), false);
			assert.equal(matcher.isIgnored('private/creds.json'), true);
			assert.equal(matcher.isIgnored('src/app.ts'), false);

			// Absolute paths confined to workspaceRoot are normalized properly
			assert.equal(matcher.isIgnored(path.join(ws, 'private', 'creds.json'), ws), true);

			// Disabling Kiro interop skips .kiroignore and ~/.kiro/settings/kiroignore
			const tarotOnly = await loadTarotIgnoreMatcher(ws, { homeDir: home, includeKiro: false });
			assert.equal(tarotOnly.isIgnored('private/creds.json'), false);
			assert.equal(tarotOnly.isIgnored('ssh/id_rsa_deploy'), false);
			assert.equal(tarotOnly.isIgnored('.env'), true);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('filters ignored files out of git status, git diff, auto-active-file chip, and formats advisory notice', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ignore-diff-'));
		try {
			await fs.writeFile(path.join(tmp, '.kiroignore'), '.env\n*.key\n', 'utf8');
			const matcher = await loadTarotIgnoreMatcher(tmp, { homeDir: path.join(tmp, 'empty-home'), includeKiro: true });

			const statusOut = [' M src/index.ts', ' M .env', '?? tls.key'].join('\n');
			assert.equal(matcher.filterGitShortStatus(statusOut), ' M src/index.ts');

			const diffOut = [
				'diff --git a/src/index.ts b/src/index.ts',
				'--- a/src/index.ts',
				'+++ b/src/index.ts',
				'@@ -1 +1 @@',
				'-old',
				'+new',
				'diff --git a/.env b/.env',
				'--- a/.env',
				'+++ b/.env',
				'@@ -1 +1 @@',
				'-SECRET=1',
				'+SECRET=2',
				'',
			].join('\n');
			const filteredDiff = matcher.filterGitDiff(diffOut);
			assert.match(filteredDiff, /src\/index\.ts/);
			assert.doesNotMatch(filteredDiff, /SECRET=2/);

			// Auto active-file attachment skips ignored files
			const blockedAtt = buildAutoActiveFileAttachment(
				{ fsPath: path.join(tmp, '.env'), relativePath: '.env', content: 'SECRET=1' },
				[],
				rel => matcher.isIgnored(rel, tmp),
			);
			assert.equal(blockedAtt, undefined);

			const allowedAtt = buildAutoActiveFileAttachment(
				{ fsPath: path.join(tmp, 'src', 'index.ts'), relativePath: 'src/index.ts', content: 'export const x = 1;' },
				[],
				rel => matcher.isIgnored(rel, tmp),
			);
			assert.ok(allowedAtt);

			const notice = matcher.formatAdvisoryIgnoreNotice();
			assert.ok(notice);
			assert.match(notice!, /\.tarotignore/);
			assert.match(notice!, /\.env/);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('protects .kiroignore, .kiro/settings/**, and .kiro/{agents,hooks,workflows,powers}/** in TAROT_INVARIANT_RULES', () => {
		const scopes = [{ id: 'tarot' as const, rules: TAROT_INVARIANT_RULES }];
		assert.equal(evaluateCapability(scopes, 'fs_write', '.kiroignore').effect, 'deny');
		assert.equal(evaluateCapability(scopes, 'fs_write', '.kiro/settings/mcp.json').effect, 'deny');
		assert.equal(evaluateCapability(scopes, 'fs_write', '.kiro/hooks/lint.json').effect, 'ask');
		assert.equal(evaluateCapability(scopes, 'fs_write', '.kiro/agents/dev.md').effect, 'ask');
		assert.equal(evaluateCapability(scopes, 'fs_write', '.kiro/workflows/ci.workflow.json').effect, 'ask');
		assert.equal(evaluateCapability(scopes, 'fs_write', '.kiro/powers/db/plugin.json').effect, 'ask');
	});

	it('keeps production UI manifests, ACP catalog, and webview CSS 100% brand-agnostic (zero third-party Kiro branding)', async () => {
		const extRoot = path.resolve(__dirname, '..', '..');
		const pkgRaw = await fs.readFile(path.join(extRoot, 'package.json'), 'utf8');
		const nlsRaw = await fs.readFile(path.join(extRoot, 'package.nls.json'), 'utf8');
		const cssRaw = await fs.readFile(path.join(extRoot, 'media', 'webview', 'panel.css'), 'utf8');

		assert.doesNotMatch(pkgRaw, /kiro/i, 'package.json must not expose third-party Kiro branding');
		assert.doesNotMatch(nlsRaw, /kiro/i, 'package.nls.json must not expose third-party Kiro branding');
		assert.doesNotMatch(cssRaw, /kiro/i, 'panel.css must not contain third-party Kiro branding');
		assert.match(pkgRaw, /"tarot\.interop\.externalTools\.enabled"/);
		assert.equal(ACP_AGENT_CATALOG.some(e => /kiro/i.test(`${e.id} ${e.displayName} ${e.binary}`)), false);
	});
});
