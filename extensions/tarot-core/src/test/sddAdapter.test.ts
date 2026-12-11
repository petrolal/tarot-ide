/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import './vscodeViewTestShim';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
	detectSddFrameworkFromPath,
	getSddWatchGlobs,
	SddWorkspaceAdapter,
} from '../interop/sddAdapter';
import { setTarotSafeModeController, TarotSafeModeController } from '../permissions/safeMode';
import { reviewFileWritesForTurn } from '../review/fileWriteReviewGate';
import { TarotSpecService } from '../specs/specService';

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-sdd-adapter-'));
	try {
		await fn(dir);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
}

describe('SddWorkspaceAdapter & External SDD Coexistence (E01)', () => {
	afterEach(() => {
		setTarotSafeModeController(undefined);
	});

	it('E01-REQ-01: detects all 5 external SDD frameworks alongside .tarot/ and handles missing/empty dirs', async () => {
		await withTempDir(async ws => {
			const adapter = new SddWorkspaceAdapter();

			// Empty workspace returns empty without throwing
			const empty = await adapter.discover(ws, { trusted: true, safeMode: false });
			assert.deepEqual(empty.frameworks, []);
			assert.deepEqual(empty.entries, []);

			// Populate .tarot/, BMAD, GitHub Spec Kit, OpenSpec, Superpowers, and Kiro
			await fs.mkdir(path.join(ws, '.tarot', 'specs', 'core-auth'), { recursive: true });
			await fs.writeFile(path.join(ws, '.tarot', 'specs', 'core-auth', 'requirements.md'), '# Core Auth\n', 'utf8');

			await fs.mkdir(path.join(ws, '_bmad-output', 'planning-artifacts'), { recursive: true });
			await fs.writeFile(path.join(ws, '_bmad-output', 'planning-artifacts', 'prd.md'), '# PRD\n', 'utf8');

			await fs.mkdir(path.join(ws, 'specs', '001-payments'), { recursive: true });
			await fs.writeFile(path.join(ws, 'specs', '001-payments', 'spec.md'), '# Payments\n', 'utf8');
			await fs.writeFile(path.join(ws, 'specs', '001-payments', 'tasks.md'), '- [x] 1. Setup\n- [ ] 2. Charge\n', 'utf8');

			await fs.mkdir(path.join(ws, 'openspec', 'changes', 'add-oauth'), { recursive: true });
			await fs.writeFile(path.join(ws, 'openspec', 'changes', 'add-oauth', 'proposal.md'), '# OAuth\n', 'utf8');

			await fs.mkdir(path.join(ws, 'docs', 'plans'), { recursive: true });
			await fs.writeFile(path.join(ws, 'docs', 'plans', '2026-12-rollout.md'), '# Rollout\n', 'utf8');

			await fs.mkdir(path.join(ws, '.kiro', 'specs', 'billing-sync'), { recursive: true });
			await fs.writeFile(path.join(ws, '.kiro', 'specs', 'billing-sync', 'design.md'), '# Billing\n', 'utf8');

			const result = await adapter.discover(ws, { trusted: true, safeMode: false });
			const ids = result.frameworks.map(f => f.id);
			assert.deepEqual(ids, ['tarot', 'bmad', 'github-spec-kit', 'openspec', 'superpowers', 'kiro']);

			const payments = result.entries.find(e => e.slug === '001-payments');
			assert.ok(payments);
			assert.equal(payments.framework, 'github-spec-kit');
			assert.equal(payments.frameworkLabel, 'GitHub Spec Kit');
			assert.equal(payments.taskSummary.total, 2);
			assert.equal(payments.taskSummary.done, 1);

			assert.ok(getSddWatchGlobs().includes('**/_bmad-output/**'));
			assert.ok(getSddWatchGlobs().includes('**/openspec/**'));
		});
	});

	it('E01-REQ-02: enforces .tarot/ precedence over external SDD entries with matching slug without deleting external files', async () => {
		await withTempDir(async ws => {
			await fs.mkdir(path.join(ws, '.tarot', 'specs', 'shared-feature'), { recursive: true });
			await fs.writeFile(path.join(ws, '.tarot', 'specs', 'shared-feature', 'requirements.md'), '# Tarot Wins\n', 'utf8');

			await fs.mkdir(path.join(ws, 'specs', 'shared-feature'), { recursive: true });
			await fs.writeFile(path.join(ws, 'specs', 'shared-feature', 'spec.md'), '# External Spec\n', 'utf8');

			await fs.mkdir(path.join(ws, '.kiro', 'specs', 'shared-feature'), { recursive: true });
			await fs.writeFile(path.join(ws, '.kiro', 'specs', 'shared-feature', 'requirements.md'), '# Kiro Spec\n', 'utf8');

			const service = new TarotSpecService();
			const { specs, precedenceNotes } = await service.listSpecsWithPrecedence(ws, { includeKiro: true });

			assert.equal(specs.length, 1);
			assert.equal(specs[0].source, 'tarot');
			assert.equal(specs[0].framework, 'tarot');
			assert.equal(precedenceNotes.length, 2);
			assert.equal(precedenceNotes[0].winner, 'tarot');

			// External files remain untouched on disk
			const extContent = await fs.readFile(path.join(ws, 'specs', 'shared-feature', 'spec.md'), 'utf8');
			assert.equal(extContent, '# External Spec\n');
		});
	});

	it('E01-REQ-03: lists external SDD artifacts in place via TarotSpecService and skips malformed config cleanly', async () => {
		await withTempDir(async ws => {
			await fs.mkdir(path.join(ws, 'openspec', 'specs', 'user-profile'), { recursive: true });
			await fs.writeFile(path.join(ws, 'openspec', 'specs', 'user-profile', 'spec.md'), '# Profile\n', 'utf8');
			await fs.writeFile(path.join(ws, 'openspec', 'specs', 'user-profile', 'tasks.md'), '- [ ] 1. Build profile\n', 'utf8');

			await fs.mkdir(path.join(ws, '.kiro', 'specs', 'broken-cfg'), { recursive: true });
			await fs.writeFile(path.join(ws, '.kiro', 'specs', 'broken-cfg', '.config.kiro'), '{invalid json', 'utf8');
			await fs.writeFile(path.join(ws, '.kiro', 'specs', 'broken-cfg', 'requirements.md'), '# Ok\n', 'utf8');

			const service = new TarotSpecService();
			const specs = await service.listSpecs(ws, { includeKiro: true });

			const openSpecEntry = specs.find(s => s.framework === 'openspec');
			assert.ok(openSpecEntry);
			assert.equal(openSpecEntry.frameworkLabel, 'OpenSpec');
			assert.equal(openSpecEntry.taskSummary.total, 1);

			const loaded = await service.loadSpecContext(openSpecEntry.dirPath);
			assert.equal(loaded.framework, 'openspec');
			assert.match(loaded.contextText, /# Profile/);
			const syncPrompt = service.buildSyncFilesPrompt(loaded);
			assert.match(syncPrompt, /`openspec\/specs\/user-profile\/tasks\.md`/);
			assert.doesNotMatch(syncPrompt, new RegExp(ws.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

			// Untrusted option forwarded by TarotSpecService.listSpecs
			const untrustedSpecs = await service.listSpecs(ws, { trusted: false });
			assert.deepEqual(untrustedSpecs, []);

			const kiroBroken = specs.find(s => s.slug === 'broken-cfg');
			assert.ok(kiroBroken);
			assert.equal(kiroBroken.kind, 'feature');
		});
	});

	it('E01-REQ-04 / INV-2: routes external SDD writes through reviewFileWritesForTurn and reverts denied writes', async () => {
		const revertedCalls: string[][] = [];
		const fakeCheckpointService = {
			getCheckpointDiff: async () => [
				{ relativePath: 'specs/001-payments/tasks.md', status: 'modified' },
				{ relativePath: '_bmad-output/planning-artifacts/prd.md', status: 'modified' },
			],
			restoreCheckpointFiles: async (_cwd: string, _sid: string, _cpId: string, files: string[]) => {
				revertedCalls.push(files);
				return { reverted: files, skipped: [] };
			},
		} as unknown as import('../checkpoints/checkpointService').TarotCheckpointService;

		const fakePermissionsService = {
			evaluate: async (_cap: string, relPath: string) => (
				relPath.startsWith('_bmad-output/')
					? { effect: 'deny', defaulted: false }
					: { effect: 'ask', defaulted: false }
			),
		} as unknown as import('../permissions/permissionsService').TarotPermissionsService;

		const logs: string[] = [];
		const fakeOutputChannel = {
			appendLine: (line: string) => logs.push(line),
		} as unknown as import('vscode').OutputChannel;

		const result = await reviewFileWritesForTurn(
			{
				checkpointService: fakeCheckpointService,
				permissionsService: fakePermissionsService,
				outputChannel: fakeOutputChannel,
			},
			{
				cwd: '/tmp/ws',
				sessionId: 'sess-1',
				checkpointId: 'cp-1',
				autonomy: 'supervised',
				headless: false,
			},
		);

		assert.ok(result);
		assert.deepEqual(revertedCalls, [['_bmad-output/planning-artifacts/prd.md']]);
		assert.ok(result.gate);
		assert.deepEqual(result.gate.files, ['specs/001-payments/tasks.md']);
		assert.equal(result.changedFiles.length, 1);
		assert.equal(result.changedFiles[0].relativePath, 'specs/001-payments/tasks.md');
	});

	it('E01-REQ-05 / INV-1: blocks external SDD writes in untrusted workspaces, Safe Mode, and path-escape targets', async () => {
		await withTempDir(async ws => {
			const adapter = new SddWorkspaceAdapter();
			const target = path.join(ws, 'openspec', 'specs', 'auth', 'spec.md');
			await fs.mkdir(path.dirname(target), { recursive: true });
			await fs.writeFile(target, 'original', 'utf8');

			// 1. Untrusted workspace
			const untrusted = await adapter.writeArtifact(ws, target, 'mutated', { trusted: false, safeMode: false });
			assert.equal(untrusted.written, false);
			assert.equal(untrusted.blocked, true);
			assert.equal(untrusted.reason, 'untrusted-workspace');
			assert.equal(await fs.readFile(target, 'utf8'), 'original');

			// 2. Safe Mode active
			setTarotSafeModeController(new TarotSafeModeController({ settingEnabled: true }));
			const safeModeRes = await adapter.writeArtifact(ws, target, 'mutated', { trusted: true });
			assert.equal(safeModeRes.written, false);
			assert.equal(safeModeRes.blocked, true);
			assert.equal(safeModeRes.reason, 'safe-mode');
			assert.equal(await fs.readFile(target, 'utf8'), 'original');

			// 3. Non-SDD path rejected
			setTarotSafeModeController(undefined);
			const nonSdd = await adapter.writeArtifact(ws, path.join(ws, 'package.json'), '{}', { trusted: true, safeMode: false });
			assert.equal(nonSdd.written, false);
			assert.equal(nonSdd.reason, 'non-sdd-path');

			// 4. Outside workspace rejected
			const outside = await adapter.writeArtifact(ws, path.join(ws, '..', 'escape.md'), 'bad', { trusted: true, safeMode: false });
			assert.equal(outside.written, false);
			assert.equal(outside.reason, 'outside-workspace');

			// 5. Trusted + Safe Mode off + valid SDD path succeeds
			const ok = await adapter.writeArtifact(ws, target, 'updated', { trusted: true, safeMode: false });
			assert.equal(ok.written, true);
			assert.equal(ok.blocked, false);
			assert.equal(ok.framework, 'openspec');
			assert.equal(await fs.readFile(target, 'utf8'), 'updated');

			assert.equal(detectSddFrameworkFromPath(target), 'openspec');
			assert.equal(detectSddFrameworkFromPath('/ws/openspec/nested/.kiro/specs/auth'), 'kiro');

			// 6. Dangling symlink inside recognized SDD dir is rejected
			const danglingLink = path.join(ws, 'openspec', 'specs', 'auth', 'dangling.md');
			await fs.symlink(path.join(ws, '..', 'nonexistent-outside-target.md'), danglingLink);
			const danglingRes = await adapter.writeArtifact(ws, danglingLink, 'escape', { trusted: true, safeMode: false });
			assert.equal(danglingRes.written, false);
			assert.equal(danglingRes.blocked, true);
			assert.equal(danglingRes.reason, 'outside-workspace');
		});
	});
});
