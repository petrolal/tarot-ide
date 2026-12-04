/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { addPendingReviewComment, clearPendingReviewComments, readPendingReviewComments } from '../specs/markdownReview';

function makeComment(overrides: Partial<Parameters<typeof addPendingReviewComment>[1]> = {}) {
	return {
		filePath: '/repo/.tarot/specs/auth/requirements.md',
		fileName: 'requirements.md',
		startLine: 10,
		endLine: 12,
		excerpt: 'WHEN token expires THE SYSTEM SHALL refresh',
		comment: 'Specify max retry count',
		...overrides,
	};
}

describe('specs.markdownReview persistence (M7.2)', () => {
	it('reads an empty queue for a Spec that never had one queued', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-markdown-review-'));
		try {
			assert.deepEqual(await readPendingReviewComments(tmpDir), []);
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it('queues, persists across separate reads (simulating a window reload), and assigns each comment a unique id', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-markdown-review-'));
		try {
			const afterFirst = await addPendingReviewComment(tmpDir, makeComment({ comment: 'First' }));
			assert.equal(afterFirst.length, 1);
			assert.ok(afterFirst[0].id);

			const afterSecond = await addPendingReviewComment(tmpDir, makeComment({ comment: 'Second' }));
			assert.equal(afterSecond.length, 2);
			assert.notEqual(afterSecond[0].id, afterSecond[1].id);

			// A fresh read (not the return value of addPendingReviewComment) proves this is read
			// back from disk, not just an in-memory array — what TD-level persistence across a
			// window reload actually requires.
			const reloaded = await readPendingReviewComments(tmpDir);
			assert.equal(reloaded.length, 2);
			assert.deepEqual(reloaded.map(c => c.comment), ['First', 'Second']);
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it('clears the queue, and leaves no sidecar file behind', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-markdown-review-'));
		try {
			await addPendingReviewComment(tmpDir, makeComment());
			await clearPendingReviewComments(tmpDir);
			assert.deepEqual(await readPendingReviewComments(tmpDir), []);
			await assert.doesNotReject(() => fs.access(path.join(tmpDir, '.markdown-review-comments.json')).then(
				() => Promise.reject(new Error('sidecar file should have been removed')),
				() => undefined,
			));
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it('clearing an already-empty (or never-created) queue does not throw', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-markdown-review-'));
		try {
			await assert.doesNotReject(() => clearPendingReviewComments(tmpDir));
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it('keeps 2 Specs\' queues independent (per specDir, not a single shared/global queue)', async () => {
		const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-markdown-review-'));
		const specA = path.join(tmpRoot, 'spec-a');
		const specB = path.join(tmpRoot, 'spec-b');
		await fs.mkdir(specA, { recursive: true });
		await fs.mkdir(specB, { recursive: true });
		try {
			await addPendingReviewComment(specA, makeComment({ comment: 'On spec A' }));
			assert.deepEqual(await readPendingReviewComments(specB), []);
			assert.equal((await readPendingReviewComments(specA)).length, 1);
		} finally {
			await fs.rm(tmpRoot, { recursive: true, force: true });
		}
	});

	it('degrades to an empty queue (not a throw) if the sidecar file holds malformed JSON', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-markdown-review-'));
		try {
			await fs.writeFile(path.join(tmpDir, '.markdown-review-comments.json'), '{not valid json', 'utf8');
			assert.deepEqual(await readPendingReviewComments(tmpDir), []);
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it('auto-maintains a .gitignore covering the sidecar (mirrors TD-44 for .tarot/sessions/)', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-markdown-review-'));
		try {
			await addPendingReviewComment(tmpDir, makeComment());
			const gitignore = await fs.readFile(path.join(tmpDir, '.gitignore'), 'utf8');
			assert.match(gitignore, /^\.markdown-review-comments\.json$/m);
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	it('preserves an existing .gitignore\'s own entries and never duplicates the sidecar entry across repeat calls', async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-markdown-review-'));
		try {
			await fs.writeFile(path.join(tmpDir, '.gitignore'), 'node_modules/\n', 'utf8');
			await addPendingReviewComment(tmpDir, makeComment({ comment: 'First' }));
			await addPendingReviewComment(tmpDir, makeComment({ comment: 'Second' }));

			const gitignore = await fs.readFile(path.join(tmpDir, '.gitignore'), 'utf8');
			assert.match(gitignore, /node_modules\//);
			const occurrences = gitignore.split(/\r?\n/).filter(l => l === '.markdown-review-comments.json').length;
			assert.equal(occurrences, 1);
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});
});
