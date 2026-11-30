/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateSubagentCapability, matchesReviewLoopTrigger, runSubagentDag, SubagentNode, validateSubagentDag } from '../agents/subagentManager';
import { PermissionScope } from '../permissions/permissionTypes';

describe('subagentManager.evaluateSubagentCapability', () => {
	it('ensures stricter parent policy always wins and sub-agent allow never exceeds parent', () => {
		const parentScopes: PermissionScope[] = [
			{ id: 'user', rules: [{ capability: 'fs_write', effect: 'deny', match: ['secrets/**'] }] },
		];
		const subagentRules = [{ capability: 'fs_write' as const, effect: 'allow' as const, match: ['**'] }];

		const denied = evaluateSubagentCapability(parentScopes, subagentRules, 'fs_write', 'secrets/key.pem');
		assert.equal(denied.effect, 'deny');

		// Even when parent has no explicit rule (defaults to `ask`), sub-agent `allow` cannot relax it
		const defaulted = evaluateSubagentCapability(parentScopes, subagentRules, 'fs_write', 'src/app.ts');
		assert.equal(defaulted.effect, 'ask');

		// Sub-agent can tighten a parent `allow` to `deny`
		const allowParent: PermissionScope[] = [
			{ id: 'user', rules: [{ capability: 'fs_write', effect: 'allow', match: ['src/**'] }] },
		];
		const tightened = evaluateSubagentCapability(
			allowParent,
			[{ capability: 'fs_write', effect: 'deny', match: ['src/locked.ts'] }],
			'fs_write',
			'src/locked.ts',
		);
		assert.equal(tightened.effect, 'deny');
	});
});

describe('subagentManager DAG validation and execution', () => {
	it('rejects self-loops, mutual review loops, short triggers, invalid maxIterations and cycles', () => {
		const selfLoop = validateSubagentDag([
			{ id: 'a', kind: 'validation', prompt: 'p', reviewLoop: { target: 'a', trigger: 'FAIL', maxIterations: 2 } },
		]);
		assert.equal(selfLoop.valid, false);

		const mutual = validateSubagentDag([
			{ id: 'a', kind: 'general-purpose', prompt: 'p', reviewLoop: { target: 'b', trigger: 'REDO', maxIterations: 2 } },
			{ id: 'b', kind: 'validation', prompt: 'p', reviewLoop: { target: 'a', trigger: 'FAIL', maxIterations: 2 } },
		]);
		assert.equal(mutual.valid, false);

		const badTrigger = validateSubagentDag([
			{ id: 'a', kind: 'general-purpose', prompt: 'p' },
			{ id: 'b', kind: 'validation', prompt: 'p', dependsOn: ['a'], reviewLoop: { target: 'a', trigger: 'NO', maxIterations: 12 } },
		]);
		assert.equal(badTrigger.valid, false);
		assert.ok(badTrigger.errors.length >= 2);
	});

	it('rejects a reviewLoop target that is a same-wave sibling instead of an earlier-wave dependency (TD-09)', () => {
		const sameWaveSibling = validateSubagentDag([
			{ id: 'a', kind: 'general-purpose', prompt: 'p', reviewLoop: { target: 'c', trigger: 'REDO', maxIterations: 2 } },
			{ id: 'c', kind: 'validation', prompt: 'p' },
		]);
		assert.equal(sameWaveSibling.valid, false);
		assert.ok(sameWaveSibling.errors.some(e => e.includes('earlier wave')));

		const earlierWaveDependency = validateSubagentDag([
			{ id: 'a', kind: 'general-purpose', prompt: 'p' },
			{ id: 'b', kind: 'validation', prompt: 'p', dependsOn: ['a'], reviewLoop: { target: 'a', trigger: 'REDO', maxIterations: 2 } },
		]);
		assert.equal(earlierWaveDependency.valid, true);
	});

	it('executes independent nodes in parallel waves and runs bounded review loops', async () => {
		const nodes: SubagentNode[] = [
			{ id: 'gather', kind: 'context-gathering', prompt: 'read repo' },
			{ id: 'impl', kind: 'general-purpose', prompt: 'write code', dependsOn: ['gather'] },
			{ id: 'review', kind: 'validation', prompt: 'check code', dependsOn: ['impl'], reviewLoop: { target: 'impl', trigger: 'NEEDS_FIX', maxIterations: 3 } },
		];

		let reviewCalls = 0;
		const summary = await runSubagentDag(nodes, async node => {
			if (node.id === 'review') {
				reviewCalls++;
				return { ok: true, output: reviewCalls === 1 ? 'NEEDS_FIX: missing check' : 'APPROVED' };
			}
			return { ok: true, output: `${node.id}-ok` };
		});

		const implRes = summary.results.find(r => r.id === 'impl');
		const reviewRes = summary.results.find(r => r.id === 'review');
		assert.equal(implRes?.iterations, 2);
		assert.equal(reviewRes?.iterations, 2);
		assert.equal(reviewRes?.output, 'APPROVED');
	});

	it('matches structured review-loop markers without false-positiving on natural prose (TD-22)', () => {
		assert.equal(matchesReviewLoopTrigger('Summary looks bad.\n[REVIEW_LOOP:NEEDS_FIX]', 'NEEDS_FIX'), true);
		assert.equal(matchesReviewLoopTrigger('Done [review_loop: trigger=needs_fix ]', 'NEEDS_FIX'), true);
		assert.equal(matchesReviewLoopTrigger('<tarot-review-loop>{"trigger":"NEEDS_FIX"}</tarot-review-loop>', 'NEEDS_FIX'), true);
		assert.equal(matchesReviewLoopTrigger('<review_loop trigger="NEEDS_FIX" />', 'NEEDS_FIX'), true);
		assert.equal(matchesReviewLoopTrigger('```json\n{"verdict": "NEEDS_FIX"}\n```', 'NEEDS_FIX'), true);
		assert.equal(matchesReviewLoopTrigger('NEEDS_FIX: missing null check', 'NEEDS_FIX'), true);

		// Natural prose mentioning the trigger word must NOT fire the loop
		assert.equal(matchesReviewLoopTrigger('Everything looks great; no NEEDS_FIX issues were found.', 'NEEDS_FIX'), false);
		assert.equal(matchesReviewLoopTrigger('Status: APPROVED (previous NEEDS_FIX resolved)', 'NEEDS_FIX'), false);
	});

	it('invokes onSubagentStop hook after each node, propagating extraContext and blocking (M6.14b)', async () => {
		const nodes: SubagentNode[] = [
			{ id: 'gather', kind: 'context-gathering', prompt: 'read repo' },
			{ id: 'impl', kind: 'general-purpose', prompt: 'write code', dependsOn: ['gather'] },
			{ id: 'validate', kind: 'validation', prompt: 'check code', dependsOn: ['impl'] },
		];

		let implSawHookContext = false;
		const stoppedOrder: string[] = [];
		const summary = await runSubagentDag(
			nodes,
			async (node, depOutputs) => {
				if (node.id === 'impl') {
					implSawHookContext = (depOutputs.get('gather') ?? '').includes('HOOK_VALIDATED_GATHER');
				}
				return { ok: true, output: `${node.id}-done` };
			},
			{
				onSubagentStop: async node => {
					stoppedOrder.push(node.id);
					if (node.id === 'gather') {
						return { extraContext: '[Hook: check-gather]\nHOOK_VALIDATED_GATHER' };
					}
					if (node.id === 'impl') {
						return { blocked: true, blockReason: 'Missing unit tests' };
					}
					return undefined;
				},
			},
		);

		assert.deepEqual(stoppedOrder, ['gather', 'impl']);
		assert.equal(implSawHookContext, true);

		const gatherRes = summary.results.find(r => r.id === 'gather');
		const implRes = summary.results.find(r => r.id === 'impl');
		const validateRes = summary.results.find(r => r.id === 'validate');
		assert.equal(gatherRes?.status, 'succeeded');
		assert.match(gatherRes?.output ?? '', /HOOK_VALIDATED_GATHER/);
		assert.equal(implRes?.status, 'failed');
		assert.match(implRes?.output ?? '', /Missing unit tests/);
		assert.equal(validateRes?.status, 'skipped');
	});
});
