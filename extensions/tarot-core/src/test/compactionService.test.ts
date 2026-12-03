/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AgentSession, SessionMessage } from '../agents/types';
import {
	compactConversationMessages,
	computeContextMeter,
	estimateTurnCostUsd,
	formatToolTimelineLines,
	forkSessionMessages,
	formatSessionExportBundle,
	formatSessionExportMarkdown,
	normalizeClaudeTurnUsage,
	normalizeCodexTurnUsage,
	shouldAutoSummarizeSession,
} from '../context/compactionService';

function makeMsg(overrides: Partial<SessionMessage>): SessionMessage {
	return {
		id: `m-${Math.random().toString(36).slice(2, 8)}`,
		role: 'user',
		mode: 'vibe',
		content: 'hello',
		timestamp: '2026-11-25T12:00:00Z',
		...overrides,
	};
}

describe('compactionService.computeContextMeter', () => {
	it('anchors on real totalTokens from the latest CLI report and adds subsequent deltas', () => {
		const msgs = [
			makeMsg({ role: 'user', content: 'initial prompt' }),
			makeMsg({ role: 'assistant', content: 'response', totalTokens: 40_000 }),
			makeMsg({ role: 'user', content: 'a'.repeat(400) }), // +100 tokens
		];
		const snap = computeContextMeter(msgs, [], { windowTokens: 200_000 });
		assert.equal(snap.isRealTokens, true);
		assert.equal(snap.usedTokens, 40_100);
		assert.equal(snap.percent, 20);
	});

	it('falls back to calibrated estimation when no CLI token usage has been reported yet', () => {
		const msgs = [makeMsg({ role: 'user', content: 'x'.repeat(8_000) })]; // 2000 tokens
		const snap = computeContextMeter(msgs, [], { windowTokens: 100_000 });
		assert.equal(snap.isRealTokens, false);
		assert.equal(snap.usedTokens, 2_000);
		assert.equal(snap.percent, 2);
	});
});

describe('compactionService.compactConversationMessages', () => {
	it('preserves intent, task status, modified files, decisions, dropped steering and last N literal messages', () => {
		const msgs: SessionMessage[] = [
			makeMsg({ role: 'user', content: 'Build OAuth2 login flow' }),
			makeMsg({
				role: 'assistant',
				content: 'Implemented login',
				tools: ['write_file', 'run_command'],
				appliedSteering: ['tech.md (always)', 'security.md (manual)'],
				fileWriteGate: { sessionId: 's1', checkpointId: 'cp1', files: ['src/auth.ts'] },
				approvalGate: { specDir: '/ws/.tarot/specs/auth', specSlug: 'auth', targetPhase: 'design', label: 'Approve', approved: true },
				taskProgress: { title: 'auth', done: 2, total: 3, items: [{ label: 'Add refresh token', completed: false }] },
			}),
			makeMsg({ role: 'user', content: 'Now add refresh token rotation' }),
			makeMsg({ role: 'assistant', content: 'Added rotation' }),
			makeMsg({ role: 'user', content: 'Latest question 1' }),
			makeMsg({ role: 'assistant', content: 'Latest answer 1' }),
		];

		const res = compactConversationMessages(msgs, { excludeMessages: 2, postCompactionContext: 'Keep strict TS.' });
		assert.equal(res.compacted, true);
		assert.equal(res.removedCount, 4);
		assert.equal(res.messages.length, 3); // 1 summary + 2 literal tail
		const summary = res.messages[0].content;
		assert.match(summary, /Build OAuth2 login flow/);
		assert.match(summary, /2\/3 completed/);
		assert.match(summary, /src\/auth\.ts/);
		assert.match(summary, /Approved spec gate: auth/);
		assert.match(summary, /security\.md \(manual\)/);
		assert.match(summary, /Keep strict TS\./);
		assert.equal(res.messages[1].content, 'Latest question 1');
		assert.equal(res.messages[2].content, 'Latest answer 1');
		assert.equal(res.guidedFocus, undefined);
		assert.doesNotMatch(summary, /### Guided Focus/);
		assert.match(summary, /### Compaction Transparency \(Preserved vs\. Condensed\)/);
		assert.ok(res.preservedItems.length > 0);
		assert.match(res.condensedSummary, /4 earlier message\(s\)/);
	});

	it('preserves Guided Focus directive and matched earlier excerpts when /compact <guidance> is used (M6.13)', () => {
		const msgs: SessionMessage[] = [
			makeMsg({ role: 'user', content: 'Plan the database migration from SQLite to PostgreSQL' }),
			makeMsg({
				role: 'assistant',
				content: 'Migration decision: use dual-write during phase 1.\nValidation step: run pnpm test:migration before cutover.\nUnrelated note about button color.',
			}),
			makeMsg({ role: 'user', content: 'Also update the footer CSS' }),
			makeMsg({ role: 'assistant', content: 'Updated footer CSS padding.' }),
			makeMsg({ role: 'user', content: 'Recent turn 1' }),
			makeMsg({ role: 'assistant', content: 'Recent answer 1' }),
		];

		const res = compactConversationMessages(msgs, {
			excludeMessages: 2,
			guidance: 'Preserve migration decisions and validation steps',
		});

		assert.equal(res.compacted, true);
		assert.equal(res.guidedFocus, 'Preserve migration decisions and validation steps');
		const summary = res.messages[0].content;
		assert.match(summary, /### Guided Focus/);
		assert.match(summary, /Preserve migration decisions and validation steps/);
		assert.match(summary, /dual-write during phase 1/);
		assert.match(summary, /pnpm test:migration/);
		assert.match(summary, /### Compaction Transparency \(Preserved vs\. Condensed\)/);
		assert.ok(res.preservedItems.some(i => i.includes('Guided Focus')));
	});
});

describe('compactionService fork & export', () => {
	it('forks up to a target message and strips checkpoint/fileWriteGate artifacts', () => {
		const m1 = makeMsg({ id: 'm1', role: 'user', content: 'first' });
		const m2 = makeMsg({ id: 'm2', role: 'assistant', content: 'second', checkpointId: 'cp1', fileWriteGate: { sessionId: 's1', checkpointId: 'cp1', files: ['a.ts'] } });
		const m3 = makeMsg({ id: 'm3', role: 'user', content: 'third' });

		const forked = forkSessionMessages([m1, m2, m3], 'm2');
		assert.equal(forked.length, 2);
		assert.equal(forked[1].checkpointId, undefined);
		assert.equal(forked[1].fileWriteGate, undefined);
	});

	it('exports Markdown and structured JSON/JSONL bundle', () => {
		const session: AgentSession = {
			id: 'session-1',
			title: 'Auth Session',
			createdAt: '2026-11-25T10:00:00Z',
			updatedAt: '2026-11-25T10:05:00Z',
			activeAgentId: 'claude',
			mode: 'vibe',
			autonomy: 'acceptFileChanges',
			messages: [makeMsg({ role: 'user', content: 'Hi' })],
		};
		const md = formatSessionExportMarkdown(session);
		assert.match(md, /# Auth Session/);
		assert.match(md, /## User/);

		const bundle = formatSessionExportBundle(session);
		assert.equal(JSON.parse(bundle.sessionJson).messageCount, 1);
		assert.equal(bundle.messagesJsonl.trim().split('\n').length, 1);
	});
});

describe('M6.30 auto-summarization trigger & transparent summary card', () => {
	it('triggers on context threshold and attaches explicit compactionSummary metadata', () => {
		const msgs = [
			makeMsg({ id: '1', role: 'user', content: 'start' }),
			makeMsg({ id: '2', role: 'assistant', content: 'resp 1' }),
			makeMsg({ id: '3', role: 'user', content: 'next' }),
			makeMsg({ id: '4', role: 'assistant', content: 'resp 2', totalTokens: 170_000 }),
			makeMsg({ id: '5', role: 'user', content: 'more' }),
			makeMsg({ id: '6', role: 'assistant', content: 'resp 3', totalTokens: 170_000 }),
		];
		const decision = shouldAutoSummarizeSession({
			enabled: true,
			messages: msgs,
			attachments: [],
			autoThreshold: 0.8,
			excludeMessages: 4,
			idleMinutes: 30,
		});
		assert.equal(decision.shouldTrigger, true);
		assert.equal(decision.reason, 'auto-threshold');

		const compacted = compactConversationMessages(msgs, { excludeMessages: 4, trigger: 'auto-threshold' });
		assert.equal(compacted.compacted, true);
		assert.equal(compacted.messages[0].compactionSummary?.trigger, 'auto-threshold');
		assert.equal(compacted.messages[0].compactionSummary?.removedCount, 2);
		assert.ok((compacted.messages[0].compactionSummary?.preservedItems.length ?? 0) > 0);
	});

	it('triggers on idle timeout and respects autoEnabled=false', () => {
		const oldTs = '2026-11-25T10:00:00Z';
		const nowMs = Date.parse('2026-11-25T11:00:00Z'); // 60 minutes later
		const msgs = [
			makeMsg({ id: '1', role: 'user', content: 'a', timestamp: oldTs }),
			makeMsg({ id: '2', role: 'assistant', content: 'b', timestamp: oldTs }),
			makeMsg({ id: '3', role: 'user', content: 'c', timestamp: oldTs }),
			makeMsg({ id: '4', role: 'assistant', content: 'd', timestamp: oldTs }),
			makeMsg({ id: '5', role: 'user', content: 'e', timestamp: oldTs }),
			makeMsg({ id: '6', role: 'assistant', content: 'f', timestamp: oldTs }),
		];

		const idleDecision = shouldAutoSummarizeSession({
			enabled: true,
			messages: msgs,
			attachments: [],
			autoThreshold: 0.8,
			excludeMessages: 4,
			idleMinutes: 30,
			nowMs,
		});
		assert.equal(idleDecision.shouldTrigger, true);
		assert.equal(idleDecision.reason, 'auto-idle');

		const disabledDecision = shouldAutoSummarizeSession({
			enabled: false,
			messages: msgs,
			attachments: [],
			autoThreshold: 0.8,
			excludeMessages: 4,
			idleMinutes: 30,
			nowMs,
		});
		assert.equal(disabledDecision.shouldTrigger, false);
	});
});

describe('compactionService — local session telemetry (M6.23)', () => {
	it('normalizes a Claude `result` event into TurnUsageTelemetry, including the CLI-reported cost', () => {
		const telemetry = normalizeClaudeTurnUsage({
			usage: { input_tokens: 500, output_tokens: 80, cache_creation_input_tokens: 0, cache_read_input_tokens: 1200 },
			total_cost_usd: 0.0123,
			duration_ms: 4200,
		});
		assert.ok(telemetry);
		assert.equal(telemetry!.inputTokens, 500);
		assert.equal(telemetry!.outputTokens, 80);
		assert.equal(telemetry!.cacheReadTokens, 1200);
		assert.equal(telemetry!.totalTokens, 500 + 80 + 0 + 1200);
		assert.equal(telemetry!.costUsd, 0.0123);
		assert.equal(telemetry!.reportedDurationMs, 4200);
	});

	it('returns undefined for a Claude result with no usage at all (e.g. an early error)', () => {
		assert.equal(normalizeClaudeTurnUsage({}), undefined);
		assert.equal(normalizeClaudeTurnUsage({ usage: { input_tokens: 0, output_tokens: 0 } }), undefined);
	});

	it('normalizes a Codex `turn.completed` usage block, never inventing a dollar cost', () => {
		const telemetry = normalizeCodexTurnUsage({ input_tokens: 300, cached_input_tokens: 50, output_tokens: 120 });
		assert.ok(telemetry);
		assert.equal(telemetry!.inputTokens, 300);
		assert.equal(telemetry!.cacheReadTokens, 50);
		assert.equal(telemetry!.outputTokens, 120);
		assert.equal(telemetry!.totalTokens, 300 + 50 + 120);
		assert.equal(telemetry!.costUsd, undefined);

		assert.equal(normalizeCodexTurnUsage(undefined), undefined);
		assert.equal(normalizeCodexTurnUsage({}), undefined);
	});

	it('estimates cost from token counts for a recognized model, preferring real pricing per family', () => {
		const sonnetCost = estimateTurnCostUsd('claude-sonnet-4-5', { inputTokens: 1_000_000, outputTokens: 1_000_000 });
		assert.equal(sonnetCost, 3 + 15);

		const opusCost = estimateTurnCostUsd('claude-opus-4', { inputTokens: 1_000_000, outputTokens: 0 });
		assert.equal(opusCost, 15);

		const withCache = estimateTurnCostUsd('claude-sonnet-4-5', { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 });
		assert.equal(withCache, 0.3);
	});

	it('never estimates a cost for an unrecognized model or an all-zero usage', () => {
		assert.equal(estimateTurnCostUsd('some-unknown-local-model', { inputTokens: 1000, outputTokens: 1000 }), undefined);
		assert.equal(estimateTurnCostUsd(undefined, { inputTokens: 1000 }), undefined);
		assert.equal(estimateTurnCostUsd('claude-sonnet-4-5', { inputTokens: 0, outputTokens: 0 }), undefined);
	});

	it('formats a tool-call timeline as stable, locale-free lines', () => {
		const lines = formatToolTimelineLines([
			{ name: 'Read', startedAtMs: 120, durationMs: 45 },
			{ name: 'Bash', startedAtMs: 300 },
		]);
		assert.deepEqual(lines, ['Read (+120ms, 45ms)', 'Bash (+300ms, …)']);
	});
});
