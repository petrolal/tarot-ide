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
	createSteeringSubagentMemoryHooks,
	evaluateSubagentCapability,
	extractSubagentMemoryNotes,
	matchesReviewLoopTrigger,
	runSubagentDag,
	SubagentNode,
	validateSubagentDag,
} from '../agents/subagentManager';
import { PermissionScope } from '../permissions/permissionTypes';
import { parseSteeringFrontmatter, sanitizeSubagentProfileSlug, TarotSteeringService } from '../steering/steeringService';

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

describe('subagentManager M6.29 (persistent Steering memory per sub-agent profile)', () => {
	it('extracts deduplicated [SUBAGENT_MEMORY] lines and <subagent_memory> blocks', () => {
		const notes = extractSubagentMemoryNotes([
			'Analysis done.',
			'[SUBAGENT_MEMORY] Always run pnpm exec gulp compile-extension:tarot-core before tests.',
			'[SUBAGENT_MEMORY] always run pnpm exec gulp compile-extension:tarot-core before tests.',
			'<subagent_memory>',
			'- Keep src/vs diffs minimal.',
			'- Always use textContent in webviews.',
			'</subagent_memory>',
		].join('\n'));
		assert.deepEqual(notes, [
			'Always run pnpm exec gulp compile-extension:tarot-core before tests.',
			'Keep src/vs diffs minimal.',
			'Always use textContent in webviews.',
		]);
	});

	it('persists and reloads memory in .tarot/steering/subagents/<profile>.md across runs without leaking to other profiles or regular steering', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-subagent-mem-'));
		const steering = new TarotSteeringService();
		try {
			// Also create a referenced workspace file to verify `#[[file:...]]` expansion works through steeringService
			await fs.writeFile(path.join(tmp, 'notes.txt'), 'REF_MARKER_42', 'utf8');

			const memoryHooks = createSteeringSubagentMemoryHooks(steering, tmp, true);

			// Run 1: `validation` learns a note; `context-gathering` runs alongside it.
			const nodes: SubagentNode[] = [
				{ id: 'gather', kind: 'context-gathering', prompt: 'Inspecione o repo.' },
				{ id: 'check', kind: 'validation', prompt: 'Valide a entrega.' },
			];
			await runSubagentDag(
				nodes,
				async node => {
					if (node.id === 'check') {
						return {
							ok: true,
							output: 'Tudo ok.\n[SUBAGENT_MEMORY] Validar CSP com nonce e #[[file:notes.txt]] em todas as webviews.',
						};
					}
					return { ok: true, output: 'Contexto coletado.' };
				},
				{ memory: memoryHooks },
			);

			// Memory file exists in valid Steering format under `.tarot/steering/subagents/validation.md`
			const memFile = path.join(tmp, '.tarot', 'steering', 'subagents', 'validation.md');
			const rawFile = await fs.readFile(memFile, 'utf8');
			const parsed = parseSteeringFrontmatter(rawFile);
			assert.equal(parsed.inclusion, 'manual');
			assert.equal(parsed.name, 'subagent-memory-validation');
			assert.match(parsed.body, /Validar CSP com nonce/);

			// Sub-agent memory MUST NOT appear in regular workspace steering discovery or resolveForTurn
			const regularDocs = await steering.discover(tmp, { trusted: true, includeExternal: false });
			assert.equal(regularDocs.some(d => d.filePath === memFile), false);
			const regularTurn = await steering.resolveForTurn({
				workspaceRoot: tmp,
				prompt: 'Revise as webviews e CSP',
				activeFiles: [],
				attachments: [],
				trusted: true,
			});
			assert.equal(regularTurn.applied.some(a => a.doc.filePath === memFile), false);

			// Run 2: `validation` sees its own memory (including expanded `#[[file:notes.txt]]`),
			// while `context-gathering` NEVER receives `validation`'s memory.
			const seenPrompts = new Map<string, string>();
			await runSubagentDag(
				nodes,
				async node => {
					seenPrompts.set(node.id, node.prompt);
					return { ok: true, output: 'ok' };
				},
				{ memory: memoryHooks },
			);

			assert.match(seenPrompts.get('check') ?? '', /Validar CSP com nonce/);
			assert.match(seenPrompts.get('check') ?? '', /REF_MARKER_42/);
			assert.doesNotMatch(seenPrompts.get('gather') ?? '', /Validar CSP com nonce/);
			assert.doesNotMatch(seenPrompts.get('gather') ?? '', /REF_MARKER_42/);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('respects Workspace Trust, sanitizes traversal profiles, and does not save memory from blocked/opted-out nodes', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-subagent-trust-'));
		const steering = new TarotSteeringService();
		try {
			// Untrusted workspace: never writes and never reads
			const untrustedHooks = createSteeringSubagentMemoryHooks(steering, tmp, false);
			await runSubagentDag(
				[{ id: 'v', kind: 'validation', prompt: 'Check' }],
				async () => ({ ok: true, output: '[SUBAGENT_MEMORY] Should not be written' }),
				{ memory: untrustedHooks },
			);
			assert.deepEqual(await steering.listSubagentMemoryProfiles(tmp, true), []);

			// Seed a trusted file and verify untrusted read returns undefined
			await steering.updateSubagentMemory(tmp, 'validation', ['Trusted rule'], true);
			assert.equal(await steering.loadSubagentMemory(tmp, 'validation', false), undefined);
			assert.ok(await steering.loadSubagentMemory(tmp, 'validation', true));

			// Path traversal profile stays strictly inside `.tarot/steering/subagents/`
			assert.equal(sanitizeSubagentProfileSlug('../../etc/passwd'), 'etc-passwd');
			const safePath = steering.getSubagentMemoryPath(tmp, '../../etc/passwd');
			assert.ok(safePath?.startsWith(path.join(tmp, '.tarot', 'steering', 'subagents') + path.sep));

			// Blocked node & `persistMemory: false` node must NOT persist memory
			const trustedHooks = createSteeringSubagentMemoryHooks(steering, tmp, true);
			await runSubagentDag(
				[
					{ id: 'blocked-node', kind: 'custom-blocked', prompt: 'Run' },
					{ id: 'optout-node', kind: 'custom-optout', prompt: 'Run', persistMemory: false },
				],
				async () => ({ ok: true, output: '[SUBAGENT_MEMORY] Secret learning' }),
				{
					memory: trustedHooks,
					onSubagentStop: node => (node.id === 'blocked-node' ? { blocked: true, blockReason: 'failed gate' } : undefined),
				},
			);
			assert.equal(await steering.loadSubagentMemory(tmp, 'custom-blocked', true), undefined);
			assert.equal(await steering.loadSubagentMemory(tmp, 'custom-optout', true), undefined);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});
