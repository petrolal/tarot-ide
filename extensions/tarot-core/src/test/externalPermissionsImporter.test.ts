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
	applyExternalPermissionsImport,
	previewExternalPermissionsImport,
	serializePermissionsYaml,
} from '../permissions/externalPermissionsImporter';
import { parsePermissionsDocument } from '../permissions/permissionTypes';
import { parseYamlLite } from '../permissions/yamlLite';

describe('KI-09 — External permissions.yaml preview & explicit merge importer', () => {
	it('previews incoming rules without writing, deduplicates against existing rules, and merges cleanly on confirm', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ki09-perm-'));
		try {
			const sourcePath = path.join(tmp, 'external-permissions.yaml');
			const targetPath = path.join(tmp, '.tarot', 'settings', 'permissions.yaml');
			await fs.mkdir(path.dirname(targetPath), { recursive: true });

			await fs.writeFile(
				targetPath,
				serializePermissionsYaml([
					{ capability: 'shell', effect: 'deny', match: ['rm -rf *'], reason: 'Existing rule' },
				]),
				'utf8',
			);

			await fs.writeFile(
				sourcePath,
				[
					'version: 1',
					'rules:',
					'  - capability: shell',
					'    effect: deny',
					'    match:',
					'      - "rm -rf *"',
					'  - capability: fs_read',
					'    effect: allow',
					'    match:',
					'      - "src/**"',
					'  - capability: web_fetch',
					'    effect: deny',
					'    reason: "Offline policy"',
					'',
				].join('\n'),
				'utf8',
			);

			const preview = await previewExternalPermissionsImport(sourcePath, targetPath);
			assert.equal(preview.errors.length, 0);
			assert.equal(preview.incomingRules.length, 3);
			assert.equal(preview.duplicateCount, 1);
			assert.equal(preview.newRules.length, 2);
			assert.equal(preview.previewLines.length, 2);

			// Preview must NOT modify targetPath
			const beforeApply = await fs.readFile(targetPath, 'utf8');
			assert.doesNotMatch(beforeApply, /web_fetch/);

			// Apply merges cleanly and produces valid parseable YAML
			const applied = await applyExternalPermissionsImport(preview);
			assert.equal(applied.addedCount, 2);
			assert.equal(applied.totalCount, 3);

			const mergedRaw = await fs.readFile(targetPath, 'utf8');
			const reparsed = parsePermissionsDocument(parseYamlLite(mergedRaw), targetPath);
			assert.equal(reparsed.errors.length, 0);
			assert.equal(reparsed.rules.length, 3);
			assert.equal(reparsed.rules.some(r => r.capability === 'web_fetch' && r.effect === 'deny'), true);

			// Re-running preview now shows 0 new rules and 3 duplicates
			const secondPreview = await previewExternalPermissionsImport(sourcePath, targetPath);
			assert.equal(secondPreview.newRules.length, 0);
			assert.equal(secondPreview.duplicateCount, 3);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});
