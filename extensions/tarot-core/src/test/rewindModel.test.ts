/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SessionMessage } from '../agents/types';
import { forkSessionMessages } from '../context/compactionService';
import {
	buildRewindActionChoices,
	buildRewindTurns,
	formatTurnTimestamp,
	parseRewindTurnArg,
} from '../views/rewindModel';

function msg(overrides: Partial<SessionMessage> & Pick<SessionMessage, 'id' | 'role' | 'content'>): SessionMessage {
	return {
		mode: 'vibe',
		timestamp: '2026-12-01T14:00:00.000Z',
		...overrides,
	};
}

describe('rewindModel (M6.8)', () => {
	it('pairs user prompts with their assistant reply and surfaces assistant checkpointId + changed files', () => {
		const messages: SessionMessage[] = [
			msg({ id: 'u1', role: 'user', content: 'Implement auth service', timestamp: '2026-12-01T10:05:00.000Z' }),
			msg({
				id: 'a1',
				role: 'assistant',
				content: 'Created src/auth.ts and tests.',
				timestamp: '2026-12-01T10:06:00.000Z',
				checkpointId: 'cp-1',
				inlineDiffs: [{ relativePath: 'src/auth.ts', status: 'added', added: 20, removed: 0, hunks: [] }],
			}),
			msg({ id: 'u2', role: 'user', content: 'Explain how token refresh works', timestamp: '2026-12-01T10:10:00.000Z' }),
			msg({
				id: 'a2',
				role: 'assistant',
				content: 'Token refresh uses rotating opaque tokens.',
				timestamp: '2026-12-01T10:11:00.000Z',
			}),
		];

		const turns = buildRewindTurns(messages);
		assert.equal(turns.length, 2);
		// Newest-first order for QuickPick
		assert.equal(turns[0].turnNumber, 2);
		assert.equal(turns[0].userMessageId, 'u2');
		assert.equal(turns[0].forkUpToMessageId, 'a2');
		assert.equal(turns[0].checkpointId, undefined);
		assert.equal(turns[0].changedFilesCount, 0);
		assert.equal(turns[0].formattedTime, '2026-12-01 10:10');

		assert.equal(turns[1].turnNumber, 1);
		assert.equal(turns[1].userMessageId, 'u1');
		assert.equal(turns[1].forkUpToMessageId, 'a1');
		assert.equal(turns[1].checkpointId, 'cp-1');
		assert.equal(turns[1].changedFilesCount, 1);
		assert.equal(turns[1].assistantPreview, 'Created src/auth.ts and tests.');
	});

	it('handles an unanswered user turn gracefully (forkUpToMessageId falls back to userMessageId)', () => {
		const messages: SessionMessage[] = [
			msg({ id: 'u1', role: 'user', content: 'Run migration' }),
		];
		const turns = buildRewindTurns(messages);
		assert.equal(turns.length, 1);
		assert.equal(turns[0].forkUpToMessageId, 'u1');
		assert.equal(turns[0].checkpointId, undefined);
		assert.equal(turns[0].assistantPreview, undefined);
	});

	it('forking from a selected turn preserves messages through that turn and strips stale checkpointIds', () => {
		const messages: SessionMessage[] = [
			msg({ id: 'u1', role: 'user', content: 'Step 1' }),
			msg({ id: 'a1', role: 'assistant', content: 'Done 1', checkpointId: 'cp-1' }),
			msg({ id: 'u2', role: 'user', content: 'Step 2' }),
			msg({ id: 'a2', role: 'assistant', content: 'Done 2', checkpointId: 'cp-2' }),
		];
		const turns = buildRewindTurns(messages);
		const turn1 = parseRewindTurnArg('1', turns);
		assert.ok(turn1);
		const forked = forkSessionMessages(messages, turn1.forkUpToMessageId);
		assert.deepEqual(forked.map(m => m.id), ['u1', 'a1']);
		assert.equal(forked[1].checkpointId, undefined);
	});

	it('parseRewindTurnArg supports numeric and #N arguments and rejects invalid input', () => {
		const turns = buildRewindTurns([
			msg({ id: 'u1', role: 'user', content: 'First' }),
			msg({ id: 'u2', role: 'user', content: 'Second' }),
		]);
		assert.equal(parseRewindTurnArg('2', turns)?.userMessageId, 'u2');
		assert.equal(parseRewindTurnArg('#1', turns)?.userMessageId, 'u1');
		assert.equal(parseRewindTurnArg('99', turns), undefined);
		assert.equal(parseRewindTurnArg('abc', turns), undefined);
		assert.equal(parseRewindTurnArg(undefined, turns), undefined);
	});

	it('buildRewindActionChoices offers Restore + Fork when checkpoint & workspace exist, otherwise Fork only', () => {
		const withCp = buildRewindTurns([
			msg({ id: 'u1', role: 'user', content: 'Edit file' }),
			msg({ id: 'a1', role: 'assistant', content: 'Edited', checkpointId: 'cp-1' }),
		])[0];
		const withoutCp = buildRewindTurns([
			msg({ id: 'u1', role: 'user', content: 'Question' }),
			msg({ id: 'a1', role: 'assistant', content: 'Answer' }),
		])[0];

		assert.deepEqual(buildRewindActionChoices(withCp, true).map(c => c.kind), ['restore', 'fork']);
		assert.deepEqual(buildRewindActionChoices(withCp, false).map(c => c.kind), ['fork']);
		assert.deepEqual(buildRewindActionChoices(withoutCp, true).map(c => c.kind), ['fork']);
	});

	it('formatTurnTimestamp falls back to raw string when timestamp is invalid', () => {
		assert.equal(formatTurnTimestamp('2026-12-01T09:04:12.000Z'), '2026-12-01 09:04');
		assert.equal(formatTurnTimestamp('not-a-date'), 'not-a-date');
	});
});
