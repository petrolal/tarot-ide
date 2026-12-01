/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { computeTaskWaves, TaskGraphOptions } from './taskGraph';
import { SpecTask } from './taskParser';

export type TaskRunStatus = 'succeeded' | 'failed' | 'skipped';

export interface TaskExecutionOutcome {
	readonly ok: boolean;
	readonly checkpointId?: string;
	readonly worktreeBranch?: string;
	readonly error?: string;
}

export interface TaskExecutionContext {
	readonly waveIndex: number;
	readonly totalWaves: number;
	readonly parallel: boolean;
}

export interface TaskRunResult {
	readonly task: SpecTask;
	readonly status: TaskRunStatus;
	readonly waveIndex: number;
	readonly durationMs: number;
	readonly checkpointId?: string;
	readonly worktreeBranch?: string;
	readonly error?: string;
}

export interface WaveExecutionSummary {
	readonly waveIndex: number;
	readonly parallel: boolean;
	readonly results: readonly TaskRunResult[];
}

export interface RunAllTasksOptions extends TaskGraphOptions {
	/** How many tasks of the same wave may run at once. Defaults to 1 (sequential). */
	readonly concurrency?: number;
	readonly onWaveStart?: (waveIndex: number, totalWaves: number, tasks: readonly SpecTask[], parallel: boolean) => void;
	readonly onWaveComplete?: (summary: WaveExecutionSummary) => void;
}

export interface RunAllTasksSummary {
	readonly waveCount: number;
	readonly parallelWavesCount: number;
	readonly waves: readonly WaveExecutionSummary[];
	readonly results: readonly TaskRunResult[];
}

function normalizeOutcome(raw: boolean | TaskExecutionOutcome): TaskExecutionOutcome {
	if (typeof raw === 'boolean') {
		return { ok: raw };
	}
	return raw;
}

/**
 * Runs `Run all Tasks`: builds dependency waves (see `taskGraph`), then executes each wave in
 * order — concurrently up to `options.concurrency` for independent tasks within a wave (`M6.16`),
 * forcing sequential execution on cyclic/unsatisfiable fallback waves, and skipping any task
 * whose `_Depends:_` dependency failed instead of aborting the whole run.
 */
export async function runTaskWaves(
	tasks: readonly SpecTask[],
	execute: (task: SpecTask, context: TaskExecutionContext) => Promise<boolean | TaskExecutionOutcome>,
	options?: RunAllTasksOptions,
): Promise<RunAllTasksSummary> {
	const waves = computeTaskWaves(tasks, options);
	const requestedConcurrency = Math.max(1, options?.concurrency ?? 1);
	const failedLabels = new Set<string>();
	const allResults: TaskRunResult[] = [];
	const waveSummaries: WaveExecutionSummary[] = [];
	let parallelWavesCount = 0;

	for (const wave of waves) {
		const effectiveConcurrency = wave.unsatisfiable ? 1 : Math.min(requestedConcurrency, wave.tasks.length);
		const isParallel = effectiveConcurrency > 1;
		if (isParallel) {
			parallelWavesCount++;
		}
		options?.onWaveStart?.(wave.index, waves.length, wave.tasks, isParallel);

		const waveResults: TaskRunResult[] = new Array(wave.tasks.length);
		let cursor = 0;

		const worker = async (): Promise<void> => {
			while (cursor < wave.tasks.length) {
				const slot = cursor++;
				const task = wave.tasks[slot];
				if (task.dependsOn.some(dep => failedLabels.has(dep))) {
					waveResults[slot] = { task, status: 'skipped', waveIndex: wave.index, durationMs: 0 };
					if (task.numberLabel) {
						failedLabels.add(task.numberLabel);
					}
					continue;
				}
				const startedAt = Date.now();
				let outcome: TaskExecutionOutcome;
				try {
					outcome = normalizeOutcome(await execute(task, {
						waveIndex: wave.index,
						totalWaves: waves.length,
						parallel: isParallel,
					}));
				} catch (err) {
					outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
				}
				const durationMs = Math.max(0, Date.now() - startedAt);
				waveResults[slot] = {
					task,
					status: outcome.ok ? 'succeeded' : 'failed',
					waveIndex: wave.index,
					durationMs,
					checkpointId: outcome.checkpointId,
					worktreeBranch: outcome.worktreeBranch,
					error: outcome.error,
				};
				if (!outcome.ok && task.numberLabel) {
					failedLabels.add(task.numberLabel);
				}
			}
		};

		await Promise.all(Array.from({ length: effectiveConcurrency }, () => worker()));

		const summary: WaveExecutionSummary = {
			waveIndex: wave.index,
			parallel: isParallel,
			results: waveResults,
		};
		waveSummaries.push(summary);
		allResults.push(...waveResults);
		options?.onWaveComplete?.(summary);
	}

	return {
		waveCount: waves.length,
		parallelWavesCount,
		waves: waveSummaries,
		results: allResults,
	};
}

/** Formats a wave execution summary as concise Markdown for notifications or Pre-PR evidence. */
export function formatWaveSummaryMarkdown(specSlug: string, summary: RunAllTasksSummary): string {
	const succeeded = summary.results.filter(r => r.status === 'succeeded').length;
	const failed = summary.results.filter(r => r.status === 'failed').length;
	const skipped = summary.results.filter(r => r.status === 'skipped').length;

	const lines: string[] = [
		`# Spec Task Waves Summary — \`${specSlug}\``,
		'',
		`- **Waves:** ${summary.waveCount} (${summary.parallelWavesCount} parallel)`,
		`- **Tasks:** ✅ ${succeeded} succeeded · ❌ ${failed} failed · ⏭️ ${skipped} skipped`,
		'',
	];

	for (const wave of summary.waves) {
		lines.push(`## Wave ${wave.waveIndex} ${wave.parallel ? '(Parallel Worktrees)' : '(Sequential)'}`, '');
		for (const r of wave.results) {
			const icon = r.status === 'succeeded' ? '✅' : r.status === 'failed' ? '❌' : '⏭️';
			const meta: string[] = [];
			if (r.worktreeBranch) { meta.push(`branch: \`${r.worktreeBranch}\``); }
			if (r.checkpointId) { meta.push(`checkpoint: \`${r.checkpointId}\``); }
			if (r.error) { meta.push(`error: ${r.error}`); }
			const suffix = meta.length > 0 ? ` — ${meta.join(' · ')}` : '';
			lines.push(`- ${icon} **#${r.task.numberLabel || r.task.index}** ${r.task.title}${suffix}`);
		}
		lines.push('');
	}

	return lines.join('\n');
}
