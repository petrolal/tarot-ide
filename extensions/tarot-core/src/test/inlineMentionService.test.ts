/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
	extractActiveMentionQuery,
	isExcludedMentionPath,
	scanWorkspaceMentionCandidates,
	searchMentionCandidates,
} from '../context/inlineMentionService';

describe('context.inlineMentionService (M6.11)', () => {
	it('extracts active @ and # mention queries at cursor and ignores mid-word tokens', () => {
		assert.deepEqual(extractActiveMentionQuery('check @auth', 11), {
			trigger: '@',
			query: 'auth',
			startOffset: 6,
			endOffset: 11,
		});
		assert.deepEqual(extractActiveMentionQuery('#spec', 5), {
			trigger: '#',
			query: 'spec',
			startOffset: 0,
			endOffset: 5,
		});
		// Email address must not trigger mention
		assert.equal(extractActiveMentionQuery('mail user@example.com', 21), undefined);
		// Completed mention followed by space
		assert.equal(extractActiveMentionQuery('check @auth now', 15), undefined);
	});

	it('excludes node_modules, .git, .tarot/sessions, .tarot/checkpoints, and untrusted .tarot paths', () => {
		assert.equal(isExcludedMentionPath('node_modules/pkg/index.js', true), true);
		assert.equal(isExcludedMentionPath('.git/HEAD', true), true);
		assert.equal(isExcludedMentionPath('.tarot/sessions/s1.json', true), true);
		assert.equal(isExcludedMentionPath('.tarot/checkpoints/cp1/meta.json', true), true);
		assert.equal(isExcludedMentionPath('.tarot/specs/auth/design.md', true), false);
		assert.equal(isExcludedMentionPath('.tarot/specs/auth/design.md', false), true);
		assert.equal(isExcludedMentionPath('src/index.ts', false), false);
	});

	it('scans workspace files, folders, and specs while ranking fuzzy matches accurately', async () => {
		const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-mention-'));
		try {
			await fs.mkdir(path.join(tmpRoot, 'src', 'auth'), { recursive: true });
			await fs.mkdir(path.join(tmpRoot, 'node_modules', 'dep'), { recursive: true });
			await fs.mkdir(path.join(tmpRoot, '.tarot', 'specs', 'login-flow'), { recursive: true });
			await fs.mkdir(path.join(tmpRoot, '.tarot', 'sessions'), { recursive: true });

			await fs.writeFile(path.join(tmpRoot, 'src', 'auth', 'tokenValidator.ts'), 'export const x = 1;', 'utf8');
			await fs.writeFile(path.join(tmpRoot, 'src', 'index.ts'), 'export {};', 'utf8');
			await fs.writeFile(path.join(tmpRoot, 'node_modules', 'dep', 'bad.js'), '', 'utf8');
			await fs.writeFile(path.join(tmpRoot, '.tarot', 'sessions', 'secret.json'), '{}', 'utf8');

			const candidates = await scanWorkspaceMentionCandidates(tmpRoot, { trusted: true });
			assert.ok(candidates.some(c => c.kind === 'file' && c.relativePath === 'src/auth/tokenValidator.ts'));
			assert.ok(candidates.some(c => c.kind === 'spec' && c.label === 'login-flow'));
			assert.ok(!candidates.some(c => c.relativePath.includes('node_modules')));
			assert.ok(!candidates.some(c => c.relativePath.includes('.tarot/sessions')));

			// Fuzzy match: "tkval" -> tokenValidator.ts
			const fuzzy = searchMentionCandidates(candidates, 'tkval', 5);
			assert.equal(fuzzy[0]?.relativePath, 'src/auth/tokenValidator.ts');

			// Prefix match: "login" -> spec login-flow
			const specMatch = searchMentionCandidates(candidates, 'login', 5);
			assert.equal(specMatch[0]?.kind, 'spec');
			assert.equal(specMatch[0]?.label, 'login-flow');
		} finally {
			await fs.rm(tmpRoot, { recursive: true, force: true });
		}
	});
});
