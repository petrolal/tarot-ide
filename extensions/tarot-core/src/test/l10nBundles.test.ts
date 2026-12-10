/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';

const EXT_ROOT = path.resolve(__dirname, '..', '..');

function readJsonRecord(relPath: string): Record<string, string> {
	const fullPath = path.join(EXT_ROOT, relPath);
	assert.ok(fs.existsSync(fullPath), `Missing l10n file: ${relPath}`);
	const parsed: unknown = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
	assert.ok(parsed && typeof parsed === 'object' && !Array.isArray(parsed), `${relPath} must be a JSON object`);
	return parsed as Record<string, string>;
}

function extractPlaceholders(text: string): string[] {
	return (text.match(/\{\d+\}/g) ?? []).slice().sort();
}

describe('POST-03 l10n & NLS translation bundles', () => {
	it('declares l10n directory in package.json', () => {
		const pkg = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, 'package.json'), 'utf8')) as { l10n?: string };
		assert.equal(pkg.l10n, './l10n');
	});

	it('keeps package.nls.pt-br.json in 1:1 key parity with package.nls.json', () => {
		const base = readJsonRecord('package.nls.json');
		const ptBr = readJsonRecord('package.nls.pt-br.json');

		const baseKeys = Object.keys(base);
		const ptBrKeys = Object.keys(ptBr);

		assert.deepEqual(ptBrKeys.slice().sort(), baseKeys.slice().sort());
		for (const key of baseKeys) {
			assert.equal(typeof ptBr[key], 'string', `Expected string value for ${key}`);
			assert.ok(ptBr[key].trim().length > 0, `Empty translation for ${key}`);
			assert.equal(/kiro/i.test(ptBr[key]), false, `Forbidden third-party brand name in ${key}`);
		}
	});

	it('keeps l10n/bundle.l10n.pt-br.json in 1:1 key and placeholder parity with l10n/bundle.l10n.json', () => {
		const base = readJsonRecord(path.join('l10n', 'bundle.l10n.json'));
		const ptBr = readJsonRecord(path.join('l10n', 'bundle.l10n.pt-br.json'));

		const baseKeys = Object.keys(base);
		const ptBrKeys = Object.keys(ptBr);

		assert.deepEqual(ptBrKeys.slice().sort(), baseKeys.slice().sort());
		for (const key of baseKeys) {
			assert.equal(typeof ptBr[key], 'string', `Expected string value for key "${key}"`);
			assert.ok(ptBr[key].trim().length > 0, `Empty translation for key "${key}"`);
			assert.deepEqual(
				extractPlaceholders(ptBr[key]),
				extractPlaceholders(key),
				`Placeholder mismatch for key "${key}": got "${ptBr[key]}"`
			);
		}
	});
});
