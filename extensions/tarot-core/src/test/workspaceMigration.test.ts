/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { exportTarotWorkspace, importExternalWorkspaceToTarot } from '../interop/workspaceMigration';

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
