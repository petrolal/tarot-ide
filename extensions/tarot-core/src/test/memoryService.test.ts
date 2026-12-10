/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import {
	formatMemoryMarkdown,
	parseMemoryMarkdown,
	resolveMemoryContext,
	TarotMemoryService,
} from '../memory/memoryService';
import { setTarotSafeModeController, TarotSafeModeController } from '../permissions/safeMode';

describe('KI-20 — Local cross-session /memory Markdown store', () => {
	it('formats, parses, persists, and discovers workspace & global memories respecting Workspace Trust and Safe Mode', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-memory-'));
		try {
			const ws = path.join(tmp, 'ws');
			const globalMem = path.join(tmp, 'home', '.tarot', 'memory');
			await fs.mkdir(ws, { recursive: true });

			class IsolatedMemoryService extends TarotMemoryService {
				override getGlobalMemoryDir(): string { return globalMem; }
			}
			const svc = new IsolatedMemoryService();

			const savedGlobal = await svc.saveMemory(globalMem, 'Prefer pnpm over npm in all TypeScript repos.', {
				title: 'Package Manager',
				category: 'preference',
				recall: 'always',
			});
			const savedWs = await svc.saveMemory(svc.getWorkspaceMemoryDir(ws), 'Postgres pool max is 12 in staging.', {
				title: 'Staging DB Pool',
				category: 'debugging',
				recall: 'relevant',
				tags: ['postgres', 'staging'],
			});
			await svc.saveMemory(svc.getWorkspaceMemoryDir(ws), 'Muted note that should never auto-recall.', {
				title: 'Muted Note',
				recall: 'off',
			});

			assert.ok(savedGlobal.filePath.endsWith('package-manager.md'));
			assert.ok(savedWs.filePath.endsWith('staging-db-pool.md'));

			// Trusted workspace discovers global + workspace memories
			const trusted = await svc.discover(ws, true);
			assert.equal(trusted.length, 3);

			// Untrusted workspace skips `.tarot/memory/` and keeps global
			const untrusted = await svc.discover(ws, false);
			assert.deepEqual(untrusted.map(e => e.id), ['package-manager']);

			// Relevant recall triggers when prompt mentions postgres/staging, omits 'off'
			const matched = resolveMemoryContext(trusted, 'Why is postgres timing out in staging?');
			assert.deepEqual(matched.activeEntries.map(e => e.id).sort(), ['package-manager', 'staging-db-pool']);
			assert.match(matched.formattedContext ?? '', /Prefer pnpm/);
			assert.match(matched.formattedContext ?? '', /Postgres pool max is 12/);
			assert.doesNotMatch(matched.formattedContext ?? '', /Muted note/);

			// Unrelated prompt only recalls `always` entries
			const unrelated = resolveMemoryContext(trusted, 'Refactor the CSS button layout');
			assert.deepEqual(unrelated.activeEntries.map(e => e.id), ['package-manager']);

			// Safe Mode suppresses all memory reads
			const safeCtrl = new TarotSafeModeController({ env: { TAROT_SAFE_MODE: '1' }, settingEnabled: false });
			setTarotSafeModeController(safeCtrl);
			assert.deepEqual(await svc.discover(ws, true), []);
			setTarotSafeModeController(undefined);

			// Delete works cleanly
			await svc.deleteMemory(savedWs.filePath);
			const afterDelete = await svc.discover(ws, true);
			assert.equal(afterDelete.some(e => e.id === 'staging-db-pool'), false);

			// Pure format/parse roundtrip
			const md = formatMemoryMarkdown('Test Note', 'Line 1', { category: 'lesson', recall: 'relevant', tags: ['ci'] });
			const parsed = parseMemoryMarkdown(md, 'test-note', 'workspace', 'test-note.md');
			assert.equal(parsed.category, 'lesson');
			assert.equal(parsed.recall, 'relevant');
			assert.deepEqual(parsed.tags, ['ci']);
		} finally {
			setTarotSafeModeController(undefined);
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});
