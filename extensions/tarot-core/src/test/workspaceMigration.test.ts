/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { SddWorkspaceAdapter } from '../interop/sddAdapter';
import { exportTarotWorkspace, importExternalWorkspaceToTarot, migrateExternalSddToTarot } from '../interop/workspaceMigration';

describe('KI-12 & KI-13 — Bidirectional workspace migration (.kiro <-> .tarot)', () => {
	it('imports external workspace artifacts into .tarot/, normalizes legacy hooks/agents, rewrites pointers, merges ignore rules, and skips existing files', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ki12-mig-'));
		try {
			await fs.mkdir(path.join(tmp, '.kiro', 'specs', 'auth'), { recursive: true });
			await fs.mkdir(path.join(tmp, '.kiro', 'steering'), { recursive: true });
			await fs.mkdir(path.join(tmp, '.kiro', 'hooks'), { recursive: true });
			await fs.mkdir(path.join(tmp, '.kiro', 'agents'), { recursive: true });
			await fs.mkdir(path.join(tmp, '.kiro', 'settings'), { recursive: true });
			await fs.mkdir(path.join(tmp, '.tarot', 'steering'), { recursive: true });

			// Existing file in .tarot/ must not be overwritten by default
			await fs.writeFile(path.join(tmp, '.tarot', 'steering', 'keep.md'), 'Tarot version wins', 'utf8');
			await fs.writeFile(path.join(tmp, '.kiro', 'steering', 'keep.md'), 'External version', 'utf8');
			await fs.writeFile(path.join(tmp, '.kiro', 'steering', 'arch.md'), 'See #[[file:.kiro/specs/auth/design.md]]', 'utf8');
			await fs.writeFile(path.join(tmp, '.kiro', 'specs', 'auth', 'design.md'), '# Auth Design', 'utf8');
			await fs.writeFile(
				path.join(tmp, '.kiro', 'hooks', 'save.kiro.hook'),
				JSON.stringify({ name: 'Format', version: '1', when: { type: 'fileEdited', patterns: ['*.ts'] }, then: { type: 'runCommand', command: 'echo ok' } }),
				'utf8',
			);
			await fs.writeFile(
				path.join(tmp, '.kiro', 'agents', 'sec.json'),
				JSON.stringify({
					name: 'Sec',
					resources: ['file://.kiro/steering/arch.md'],
					toolsSettings: { fs_write: { deniedPaths: ['**/.env*'], allowedPaths: ['*'] } },
				}),
				'utf8',
			);
			await fs.writeFile(
				path.join(tmp, '.kiro', 'settings', 'mcp.json'),
				JSON.stringify({ mcpServers: { docs: { command: 'node', args: ['docs.js'] } } }),
				'utf8',
			);
			await fs.writeFile(path.join(tmp, '.kiroignore'), '.env\nsecrets/**\n', 'utf8');

			const report = await importExternalWorkspaceToTarot(tmp);
			assert.equal(report.validationErrors.length, 0);
			assert.ok(report.skippedExisting.includes('.tarot/steering/keep.md'));
			assert.equal(await fs.readFile(path.join(tmp, '.tarot', 'steering', 'keep.md'), 'utf8'), 'Tarot version wins');

			// Pointer rewritten in steering & agent
			const arch = await fs.readFile(path.join(tmp, '.tarot', 'steering', 'arch.md'), 'utf8');
			assert.match(arch, /#\[\[file:\.tarot\/specs\/auth\/design\.md\]\]/);

			// Legacy hook converted to v1 JSON
			const hookV1 = JSON.parse(await fs.readFile(path.join(tmp, '.tarot', 'hooks', 'save.json'), 'utf8')) as { version: string; hooks: Array<{ trigger: string }> };
			assert.equal(hookV1.version, 'v1');
			assert.equal(hookV1.hooks[0].trigger, 'PostFileSave');

			// Legacy agent upgraded with M7.10 allow-stripping + pointer rewrite
			const sec = JSON.parse(await fs.readFile(path.join(tmp, '.tarot', 'agents', 'sec.json'), 'utf8')) as { resources: string[]; permissions: { rules: Array<{ effect: string }> } };
			assert.deepEqual(sec.resources, ['file://.tarot/steering/arch.md']);
			assert.equal(sec.permissions.rules.length, 1);
			assert.equal(sec.permissions.rules[0].effect, 'deny');

			// .tarotignore merged
			const ignoreText = await fs.readFile(path.join(tmp, '.tarotignore'), 'utf8');
			assert.match(ignoreText, /secrets\/\*\*/);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('exports compatible .tarot/ artifacts (with .config.kiro metadata) and omits private sessions/checkpoints/memory (KI-13)', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ki13-exp-'));
		try {
			await fs.mkdir(path.join(tmp, '.tarot', 'specs', 'checkout'), { recursive: true });
			await fs.mkdir(path.join(tmp, '.tarot', 'agents'), { recursive: true });
			await fs.mkdir(path.join(tmp, '.tarot', 'sessions'), { recursive: true });
			await fs.mkdir(path.join(tmp, '.tarot', 'memory'), { recursive: true });

			await fs.writeFile(path.join(tmp, '.tarot', 'specs', 'checkout', 'design.md'), '# Checkout Design\n', 'utf8');
			await fs.writeFile(
				path.join(tmp, '.tarot', 'agents', 'reviewer.json'),
				JSON.stringify({ name: 'Reviewer', resources: ['file://.tarot/specs/checkout/design.md'] }),
				'utf8',
			);
			await fs.writeFile(path.join(tmp, '.tarot', 'sessions', 'private.json'), '{"secret":true}', 'utf8');
			await fs.writeFile(path.join(tmp, '.tarot', 'memory', 'note.md'), 'private memory', 'utf8');

			const exported = await exportTarotWorkspace(tmp, '.kiro');
			assert.ok(exported.exportedFiles.includes('.kiro/specs/checkout/design.md'));
			assert.ok(exported.exportedFiles.includes('.kiro/specs/checkout/.config.kiro'));
			assert.equal(exported.exportedFiles.some(f => f.includes('sessions') || f.includes('memory')), false);

			const specMeta = JSON.parse(await fs.readFile(path.join(tmp, '.kiro', 'specs', 'checkout', '.config.kiro'), 'utf8')) as { workflowType: string };
			assert.equal(specMeta.workflowType, 'design-first');

			const exportedAgent = JSON.parse(await fs.readFile(path.join(tmp, '.kiro', 'agents', 'reviewer.json'), 'utf8')) as { resources: string[] };
			assert.deepEqual(exportedAgent.resources, ['file://.kiro/specs/checkout/design.md']);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});

describe('E01-REQ-06 — Non-destructive external SDD migration into .tarot/specs/', () => {
	it('migrates all 5 external SDD frameworks non-destructively into .tarot/specs/ and preserves source files', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-e01-mig-all-'));
		try {
			await fs.mkdir(path.join(tmp, '_bmad-output', 'bmad-epic'), { recursive: true });
			await fs.mkdir(path.join(tmp, '.specify', 'spec-kit-auth'), { recursive: true });
			await fs.mkdir(path.join(tmp, 'openspec', 'changes', 'add-oauth'), { recursive: true });
			await fs.mkdir(path.join(tmp, 'docs', 'plans', 'super-plan'), { recursive: true });
			await fs.mkdir(path.join(tmp, '.kiro', 'specs', 'kiro-checkout'), { recursive: true });

			await fs.writeFile(path.join(tmp, '_bmad-output', 'bmad-epic', 'requirements.md'), '# BMAD Req\n', 'utf8');
			await fs.writeFile(path.join(tmp, '.specify', 'spec-kit-auth', 'spec.md'), '# SpecKit Auth\n', 'utf8');
			await fs.writeFile(path.join(tmp, 'openspec', 'changes', 'add-oauth', 'tasks.md'), '- [ ] 1. Wire OAuth\n', 'utf8');
			await fs.writeFile(path.join(tmp, 'docs', 'plans', 'super-plan', 'design.md'), '# Super Design\n', 'utf8');
			await fs.writeFile(
				path.join(tmp, '.kiro', 'specs', 'kiro-checkout', 'requirements.md'),
				'See #[[file:.kiro/specs/kiro-checkout/design.md]]\n',
				'utf8',
			);

			const report = await migrateExternalSddToTarot(tmp, { trusted: true, safeMode: false });
			assert.equal(report.validationErrors.length, 0);
			assert.ok(report.importedFiles.includes('.tarot/specs/bmad-epic/requirements.md'));
			assert.ok(report.importedFiles.includes('.tarot/specs/spec-kit-auth/spec.md'));
			assert.ok(report.importedFiles.includes('.tarot/specs/changes-add-oauth/tasks.md'));
			assert.ok(report.importedFiles.includes('.tarot/specs/super-plan/design.md'));
			assert.ok(report.importedFiles.includes('.tarot/specs/kiro-checkout/requirements.md'));

			// Pointer rewritten for .kiro markdown
			const migratedKiroReq = await fs.readFile(path.join(tmp, '.tarot', 'specs', 'kiro-checkout', 'requirements.md'), 'utf8');
			assert.match(migratedKiroReq, /#\[\[file:\.tarot\/specs\/kiro-checkout\/design\.md\]\]/);

			// Original external files preserved
			assert.equal(await fs.readFile(path.join(tmp, '_bmad-output', 'bmad-epic', 'requirements.md'), 'utf8'), '# BMAD Req\n');
			assert.equal(await fs.readFile(path.join(tmp, 'openspec', 'changes', 'add-oauth', 'tasks.md'), 'utf8'), '- [ ] 1. Wire OAuth\n');

			// Round-trip: SddWorkspaceAdapter sees .tarot entries taking precedence
			const discovery = await new SddWorkspaceAdapter().discover(tmp, { trusted: true, safeMode: false });
			const tarotSlugs = new Set(discovery.entries.filter(e => e.framework === 'tarot').map(e => e.slug));
			assert.ok(tarotSlugs.has('bmad-epic'));
			assert.ok(tarotSlugs.has('spec-kit-auth'));
			assert.ok(tarotSlugs.has('changes-add-oauth'));
			assert.ok(tarotSlugs.has('super-plan'));
			assert.ok(tarotSlugs.has('kiro-checkout'));
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('skips existing .tarot/specs/ files when overwrite is false and overwrites when overwrite is true', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-e01-mig-skip-'));
		try {
			await fs.mkdir(path.join(tmp, '.tarot', 'specs', 'auth'), { recursive: true });
			await fs.mkdir(path.join(tmp, '.specify', 'auth'), { recursive: true });
			await fs.writeFile(path.join(tmp, '.tarot', 'specs', 'auth', 'spec.md'), 'Tarot wins', 'utf8');
			await fs.writeFile(path.join(tmp, '.specify', 'auth', 'spec.md'), 'External spec', 'utf8');

			const skippedReport = await migrateExternalSddToTarot(tmp, { trusted: true, safeMode: false, overwrite: false });
			assert.deepEqual(skippedReport.importedFiles, []);
			assert.ok(skippedReport.skippedExisting.includes('.tarot/specs/auth/spec.md'));
			assert.equal(await fs.readFile(path.join(tmp, '.tarot', 'specs', 'auth', 'spec.md'), 'utf8'), 'Tarot wins');

			const overwriteReport = await migrateExternalSddToTarot(tmp, { trusted: true, safeMode: false, overwrite: true });
			assert.ok(overwriteReport.importedFiles.includes('.tarot/specs/auth/spec.md'));
			assert.equal(await fs.readFile(path.join(tmp, '.tarot', 'specs', 'auth', 'spec.md'), 'utf8'), 'External spec');
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('returns empty importedFiles with warning when no external SDD artifacts exist', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-e01-mig-empty-'));
		try {
			const report = await migrateExternalSddToTarot(tmp, { trusted: true, safeMode: false });
			assert.deepEqual(report.importedFiles, []);
			assert.ok(report.warnings.some(w => /no external sdd/i.test(w)));
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('blocks migration in untrusted workspaces or Safe Mode without writing files (INV-1)', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-e01-mig-inv1-'));
		try {
			await fs.mkdir(path.join(tmp, 'openspec', 'auth'), { recursive: true });
			await fs.writeFile(path.join(tmp, 'openspec', 'auth', 'tasks.md'), '- [ ] 1. Task\n', 'utf8');

			const untrustedReport = await migrateExternalSddToTarot(tmp, { trusted: false, safeMode: false });
			assert.deepEqual(untrustedReport.importedFiles, []);
			assert.ok(untrustedReport.warnings.some(w => /untrusted/i.test(w)));

			const safeModeReport = await migrateExternalSddToTarot(tmp, { trusted: true, safeMode: true });
			assert.deepEqual(safeModeReport.importedFiles, []);
			assert.ok(safeModeReport.warnings.some(w => /safe mode/i.test(w)));

			await assert.rejects(() => fs.access(path.join(tmp, '.tarot', 'specs', 'auth', 'tasks.md')));
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('skips symlinked external artifacts that escape the workspace root (pathGuard)', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-e01-mig-sym-'));
		const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-e01-outside-'));
		try {
			await fs.mkdir(path.join(tmp, 'openspec', 'leak'), { recursive: true });
			const outsideFile = path.join(outsideDir, 'secret.md');
			await fs.writeFile(outsideFile, 'top-secret', 'utf8');
			await fs.symlink(outsideFile, path.join(tmp, 'openspec', 'leak', 'secret.md'));

			const report = await migrateExternalSddToTarot(tmp, { trusted: true, safeMode: false });
			assert.deepEqual(report.importedFiles, []);
			await assert.rejects(() => fs.access(path.join(tmp, '.tarot', 'specs', 'leak', 'secret.md')));
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
			await fs.rm(outsideDir, { recursive: true, force: true });
		}
	});

	it('rejects writing when targetPath is a symlink escaping the workspace root', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-e01-mig-tsym-'));
		const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-e01-outside-t-'));
		try {
			await fs.mkdir(path.join(tmp, 'openspec', 'auth'), { recursive: true });
			await fs.writeFile(path.join(tmp, 'openspec', 'auth', 'tasks.md'), '- [ ] 1. Task\n', 'utf8');

			const outsideTarget = path.join(outsideDir, 'pwned.md');
			await fs.writeFile(outsideTarget, 'original-outside', 'utf8');
			await fs.mkdir(path.join(tmp, '.tarot', 'specs', 'auth'), { recursive: true });
			await fs.symlink(outsideTarget, path.join(tmp, '.tarot', 'specs', 'auth', 'tasks.md'));

			const report = await migrateExternalSddToTarot(tmp, { trusted: true, safeMode: false, overwrite: true });
			assert.deepEqual(report.importedFiles, []);
			assert.ok(report.warnings.some(w => /symlink target/i.test(w)));
			assert.equal(await fs.readFile(outsideTarget, 'utf8'), 'original-outside');
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
			await fs.rm(outsideDir, { recursive: true, force: true });
		}
	});

	it('deduplicates colliding slug/file across external frameworks by precedence even when overwrite is true', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-e01-mig-col-'));
		try {
			await fs.mkdir(path.join(tmp, '_bmad-output', 'shared-auth'), { recursive: true });
			await fs.mkdir(path.join(tmp, 'openspec', 'shared-auth'), { recursive: true });
			await fs.writeFile(path.join(tmp, '_bmad-output', 'shared-auth', 'tasks.md'), 'BMAD wins', 'utf8');
			await fs.writeFile(path.join(tmp, 'openspec', 'shared-auth', 'tasks.md'), 'OpenSpec loses', 'utf8');

			const report = await migrateExternalSddToTarot(tmp, { trusted: true, safeMode: false, overwrite: true });
			assert.deepEqual(report.importedFiles, ['.tarot/specs/shared-auth/tasks.md']);
			assert.deepEqual(report.skippedExisting, []);
			assert.ok(report.warnings.some(w => /already migrated from a higher-precedence framework/i.test(w)));
			assert.equal(await fs.readFile(path.join(tmp, '.tarot', 'specs', 'shared-auth', 'tasks.md'), 'utf8'), 'BMAD wins');
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});
