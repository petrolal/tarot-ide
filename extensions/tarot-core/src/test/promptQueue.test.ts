/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { AttachedContext } from '../agents/types';
import { PromptQueueStore } from '../views/promptQueue';

describe('views.PromptQueueStore (M6.12)', () => {
	it('enqueues follow-up prompts per session with immutable attachment snapshots and dequeues FIFO', () => {
		const store = new PromptQueueStore();
		const liveAttachments: AttachedContext[] = [
			{ kind: 'file', label: 'src/app.ts', path: '/ws/src/app.ts', content: 'v1' },
		];

		const first = store.enqueue('s1', 'Add unit tests', liveAttachments);
		assert.ok(first);
		// Mutate caller array after enqueue — queued snapshot must stay intact
		liveAttachments.length = 0;

		const second = store.enqueue('s1', 'Update README', []);
		assert.ok(second);
		store.enqueue('s2', 'Other session task', []);

		assert.equal(store.size('s1'), 2);
		assert.equal(store.size('s2'), 1);

		const next = store.shift('s1');
		assert.equal(next?.prompt, 'Add unit tests');
		assert.equal(next?.attachments.length, 1);
		assert.equal(next?.attachments[0].label, 'src/app.ts');

		assert.equal(store.size('s1'), 1);
		assert.equal(store.shift('s1')?.prompt, 'Update README');
		assert.equal(store.shift('s1'), undefined);
		assert.equal(store.size('s2'), 1);
	});

	it('supports editing, removing, promoting to front, and clearing queued prompts', () => {
		const store = new PromptQueueStore();
		const a = store.enqueue('s1', 'First', [])!;
		const b = store.enqueue('s1', 'Second', [])!;
		const c = store.enqueue('s1', 'Third', [])!;

		assert.equal(store.update('s1', b.id, 'Second (edited)'), true);
		assert.equal(store.update('s1', b.id, '   '), false);
		assert.equal(store.moveToFront('s1', c.id), true);
		assert.deepEqual(store.toViewItems('s1').map(i => i.prompt), ['Third', 'First', 'Second (edited)']);

		assert.equal(store.remove('s1', a.id), true);
		assert.deepEqual(store.toViewItems('s1').map(i => i.prompt), ['Third', 'Second (edited)']);

		store.clear('s1');
		assert.equal(store.size('s1'), 0);
	});
});
