/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseTasksMarkdown } from '../specs/taskParser';
import { formatWaveSummaryMarkdown, runTaskWaves } from '../specs/taskRunner';

describe('taskRunner', () => {
	it('runs tasks wave by wave, respecting dependency order', async () => {
		const md = [
			'# Tasks',
			'- [ ] 1. Define contracts',
			'- [ ] 2. Implement service',
			'  _Depends: 1_',
		].join('\n');
		const { tasks } = parseTasksMarkdown(md);

		const executionOrder: string[] = [];
		const summary = await runTaskWaves(tasks, async task => {
			executionOrder.push(task.numberLabel!);
			return true;
		});

		assert.equal(summary.waveCount, 2);
		assert.deepEqual(executionOrder, ['1', '2']);
		assert.deepEqual(summary.results.map(r => r.status), ['succeeded', 'succeeded']);
	});

	it('skips a dependent task when its dependency fails, without aborting the whole run', async () => {
		const md = [
			'# Tasks',
			'- [ ] 1. Flaky setup',
			'- [ ] 2. Depends on setup',
			'  _Depends: 1_',
			'- [ ] 3. Independent task',
		].join('\n');
		const { tasks } = parseTasksMarkdown(md);

		const summary = await runTaskWaves(tasks, async task => task.numberLabel !== '1');

		const byLabel = new Map(summary.results.map(r => [r.task.numberLabel, r.status]));
		assert.equal(byLabel.get('1'), 'failed');
		assert.equal(byLabel.get('2'), 'skipped');
		assert.equal(byLabel.get('3'), 'succeeded');
	});

	it('excludes optional tasks unless includeOptional is set', async () => {
		const md = [
			'# Tasks',
			'- [ ] 1. *Optional extra',
			'- [ ] 2. Mandatory task',
		].join('\n');
		const { tasks } = parseTasksMarkdown(md);

		const executed: string[] = [];
		await runTaskWaves(tasks, async task => {
			executed.push(task.numberLabel!);
			return true;
		});

		assert.deepEqual(executed, ['2']);
	});

	it('runs independent tasks within a wave concurrently and waits before starting dependent waves (M6.16)', async () => {
		const md = [
			'# Tasks',
			'- [ ] 1. Build auth module',
			'- [ ] 2. Build billing module',
			'- [ ] 3. Build notifications module',
			'- [ ] 4. Wire integration',
			'  _Depends: 1, 2, 3_',
		].join('\n');
		const { tasks } = parseTasksMarkdown(md);

		let inFlight = 0;
		let maxInFlight = 0;
		const waveStarts: Array<{ waveIndex: number; parallel: boolean }> = [];
		const completedInWave1 = new Set<string>();

		const summary = await runTaskWaves(
			tasks,
			async (task, ctx) => {
				inFlight++;
				maxInFlight = Math.max(maxInFlight, inFlight);
				if (ctx.waveIndex === 2) {
					assert.equal(completedInWave1.size, 3, 'Wave 2 must wait for all Wave 1 tasks');
				}
				await new Promise(resolve => setTimeout(resolve, 15));
				inFlight--;
				if (ctx.waveIndex === 1 && task.numberLabel) {
					completedInWave1.add(task.numberLabel);
				}
				return {
					ok: true,
					checkpointId: `cp-${task.numberLabel}`,
					worktreeBranch: ctx.parallel ? `tarot/wt-${task.numberLabel}` : undefined,
				};
			},
			{
				concurrency: 3,
				onWaveStart: (waveIndex, _total, _tasks, parallel) => {
					waveStarts.push({ waveIndex, parallel });
				},
			},
		);

		assert.equal(summary.waveCount, 2);
		assert.equal(summary.parallelWavesCount, 1);
		assert.ok(maxInFlight >= 2, `Expected concurrent execution, got maxInFlight=${maxInFlight}`);
		assert.deepEqual(waveStarts, [
			{ waveIndex: 1, parallel: true },
			{ waveIndex: 2, parallel: false },
		]);
		assert.equal(summary.waves[0].results[0].worktreeBranch, 'tarot/wt-1');
		assert.equal(summary.waves[0].results[0].checkpointId, 'cp-1');

		const report = formatWaveSummaryMarkdown('demo-spec', summary);
		assert.ok(report.includes('Wave 1 (Parallel Worktrees)'));
		assert.ok(report.includes('tarot/wt-1'));
	});

	it('forces sequential execution on cyclic/unsatisfiable fallback waves even when concurrency > 1 (M6.16)', async () => {
		const md = [
			'# Tasks',
			'- [ ] 1. Cycle A',
			'  _Depends: 2_',
			'- [ ] 2. Cycle B',
			'  _Depends: 1_',
		].join('\n');
		const { tasks } = parseTasksMarkdown(md);

		let inFlight = 0;
		let maxInFlight = 0;
		const summary = await runTaskWaves(
			tasks,
			async () => {
				inFlight++;
				maxInFlight = Math.max(maxInFlight, inFlight);
				await new Promise(resolve => setTimeout(resolve, 10));
				inFlight--;
				return true;
			},
			{ concurrency: 3 },
		);

		assert.equal(maxInFlight, 1);
		assert.equal(summary.parallelWavesCount, 0);
	});

	it('catches thrown errors from execute(task) and skips dependent tasks without aborting the wave', async () => {
		const md = [
			'# Tasks',
			'- [ ] 1. Exploding task',
			'- [ ] 2. Dependent task',
			'  _Depends: 1_',
		].join('\n');
		const { tasks } = parseTasksMarkdown(md);

		const summary = await runTaskWaves(tasks, async task => {
			if (task.numberLabel === '1') {
				throw new Error('boom');
			}
			return true;
		}, { concurrency: 2 });

		assert.equal(summary.results[0].status, 'failed');
		assert.equal(summary.results[0].error, 'boom');
		assert.equal(summary.results[1].status, 'skipped');
	});

	it('a failure only skips its own dependents and preserves independent results and checkpoints (M6.16)', async () => {
		const md = [
			'# Tasks',
			'- [ ] 1. Failing task',
			'- [ ] 2. Independent task',
			'- [ ] 3. Dependent of 1',
			'  _Depends: 1_',
			'- [ ] 4. Dependent of 2',
			'  _Depends: 2_',
		].join('\n');
		const { tasks } = parseTasksMarkdown(md);

		const summary = await runTaskWaves(tasks, async task => {
			if (task.numberLabel === '1') {
				return { ok: false, error: 'nope' };
			}
			return { ok: true, checkpointId: `cp-${task.numberLabel}` };
		}, { concurrency: 2 });

		const byLabel = new Map(summary.results.map(r => [r.task.numberLabel, r]));
		assert.equal(byLabel.get('1')?.status, 'failed');
		assert.equal(byLabel.get('2')?.status, 'succeeded');
		assert.equal(byLabel.get('2')?.checkpointId, 'cp-2');
		assert.equal(byLabel.get('3')?.status, 'skipped');
		assert.equal(byLabel.get('4')?.status, 'succeeded');
		assert.equal(byLabel.get('4')?.checkpointId, 'cp-4');
	});
});
