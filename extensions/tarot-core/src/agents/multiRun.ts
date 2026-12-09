/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import type * as vscode from 'vscode';
import { TarotWorktree, TarotWorktreeManager, WorktreeChangedFile } from '../git/worktreeManager';
import { Effect } from '../permissions/permissionTypes';
import {
	AgentAdapter,
	AgentId,
	AgentMode,
	AttachedContext,
	AutonomyMode,
	ReasoningEffort,
} from './types';

export interface MultiRunCandidateInput {
	readonly agentId: AgentId;
	readonly displayName: string;
	readonly adapter: AgentAdapter;
	readonly model?: string;
	readonly effort?: ReasoningEffort;
}

export interface MultiRunWriteDecision {
	readonly effect: Effect;
	readonly reason?: string;
}

export type MultiRunWritePermissionEvaluator = (relativePath: string) => Promise<MultiRunWriteDecision>;

export interface MultiRunOptions {
	readonly workspaceRoot: string;
	readonly prompt: string;
	readonly mode: AgentMode;
	readonly autonomy: AutonomyMode;
	readonly systemContext?: string;
	readonly specContext?: string;
	readonly attachments?: readonly AttachedContext[];
	readonly timeoutMs: number;
	/** Maximum number of CLIs to run simultaneously (defaults to 3; minimum is 2). */
	readonly maxCandidates?: number;
	/** Inherited Tarot `fs_write` permissions evaluator. */
	readonly evaluateWritePermission?: MultiRunWritePermissionEvaluator;
	/** Live status callback fired as each candidate starts and finishes. */
	readonly onProgress?: (candidate: MultiRunCandidateResult) => void;
}

export type MultiRunCandidateStatus = 'pending' | 'running' | 'completed' | 'error' | 'cancelled';

export interface MultiRunCandidateResult {
	readonly agentId: AgentId;
	readonly displayName: string;
	readonly status: MultiRunCandidateStatus;
	readonly worktree?: TarotWorktree;
	readonly responseText: string;
	readonly error?: string;
	readonly durationMs: number;
	readonly changedFiles: readonly WorktreeChangedFile[];
	readonly deniedWritePaths: readonly string[];
}

export interface MultiRunResolution {
	readonly kind: 'accepted' | 'discarded';
	readonly acceptedAgentId?: AgentId;
	readonly skippedDeniedPaths: readonly string[];
	readonly discardedCount: number;
	readonly resolvedAt: string;
}

export interface MultiRunSession {
	readonly id: string;
	readonly workspaceRoot: string;
	readonly prompt: string;
	readonly mode: AgentMode;
	readonly autonomy: AutonomyMode;
	readonly createdAt: string;
	readonly candidates: readonly MultiRunCandidateResult[];
	resolution?: MultiRunResolution;
}

export interface AcceptCandidateOptions {
	/** Inherited `fs_write` permissions evaluator enforced before copying files to `workspaceRoot`. */
	readonly evaluateWritePermission?: MultiRunWritePermissionEvaluator;
	/** Interactive confirmation callback invoked when `evaluateWritePermission` returns `ask`. */
	readonly confirmAskWrite?: (relativePath: string, reason?: string) => Promise<boolean>;
	/** When true (headless/strict mode), any `ask` verdict is treated as `deny`. */
	readonly askAsDeny?: boolean;
}

export interface AcceptCandidateResult {
	readonly applied: boolean;
	readonly acceptedAgentId: AgentId;
	readonly skippedDeniedPaths: readonly string[];
	readonly discardedCount: number;
	readonly error?: string;
}

export const DEFAULT_MAX_MULTI_RUN_CANDIDATES = 3;

/**
 * M7.5 — Multi-CLI Comparator ("Run on all"): executes the exact same prompt in parallel across
 * 2–3 local AI CLIs inside isolated git worktrees so parallel edits never collide, collects per-CLI
 * diffs for side-by-side comparison, and enforces inherited Tarot permissions when accepting one
 * winner (automatically discarding all other worktrees).
 */
export class TarotMultiRunCoordinator {
	constructor(private readonly worktreeManager: TarotWorktreeManager) { }

	async runOnAll(
		rawCandidates: readonly MultiRunCandidateInput[],
		options: MultiRunOptions,
		token: vscode.CancellationToken,
	): Promise<MultiRunSession> {
		const maxCandidates = Math.max(2, options.maxCandidates ?? DEFAULT_MAX_MULTI_RUN_CANDIDATES);
		const deduped: MultiRunCandidateInput[] = [];
		const seen = new Set<string>();
		for (const candidate of rawCandidates) {
			const key = candidate.agentId.toLowerCase();
			if (seen.has(key)) {
				continue;
			}
			seen.add(key);
			deduped.push(candidate);
			if (deduped.length >= maxCandidates) {
				break;
			}
		}

		if (deduped.length < 2) {
			throw new Error('Select at least 2 distinct CLIs to run a multi-CLI comparison.');
		}

		const sessionId = `multirun-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
		const createdAt = new Date().toISOString();

		const results = await Promise.all(
			deduped.map(candidate => this.runSingleCandidate(candidate, options, token)),
		);

		return {
			id: sessionId,
			workspaceRoot: options.workspaceRoot,
			prompt: options.prompt,
			mode: options.mode,
			autonomy: options.autonomy,
			createdAt,
			candidates: results,
		};
	}

	private async runSingleCandidate(
		candidate: MultiRunCandidateInput,
		options: MultiRunOptions,
		token: vscode.CancellationToken,
	): Promise<MultiRunCandidateResult> {
		const startedAt = Date.now();
		const emit = (result: MultiRunCandidateResult) => {
			options.onProgress?.(result);
			return result;
		};

		if (token.isCancellationRequested) {
			return emit({
				agentId: candidate.agentId,
				displayName: candidate.displayName,
				status: 'cancelled',
				responseText: '',
				durationMs: 0,
				changedFiles: [],
				deniedWritePaths: [],
			});
		}

		const worktree = await this.worktreeManager.createWorktree(options.workspaceRoot, `multi-${candidate.agentId}`);
		if (!worktree) {
			return emit({
				agentId: candidate.agentId,
				displayName: candidate.displayName,
				status: 'error',
				responseText: '',
				error: 'Could not create an isolated git worktree (ensure the workspace is a Git repository with at least one commit).',
				durationMs: Date.now() - startedAt,
				changedFiles: [],
				deniedWritePaths: [],
			});
		}

		emit({
			agentId: candidate.agentId,
			displayName: candidate.displayName,
			status: 'running',
			worktree,
			responseText: '',
			durationMs: Date.now() - startedAt,
			changedFiles: [],
			deniedWritePaths: [],
		});

		const textChunks: string[] = [];
		let errorMsg: string | undefined;

		try {
			await candidate.adapter.run(
				{
					prompt: options.prompt,
					mode: options.mode,
					autonomy: options.autonomy,
					model: candidate.model,
					effort: candidate.effort,
					cwd: worktree.path,
					systemContext: options.systemContext,
					specContext: options.specContext,
					attachments: options.attachments,
					timeoutMs: options.timeoutMs,
				},
				event => {
					if (event.type === 'text' && event.content) {
						textChunks.push(event.content);
					} else if (event.type === 'error' && event.content) {
						errorMsg = errorMsg ? `${errorMsg}\n${event.content}` : event.content;
					}
				},
				token,
			);
		} catch (err) {
			errorMsg = err instanceof Error ? err.message : String(err);
		}

		const changedFiles = await this.worktreeManager.getWorktreeChanges(worktree).catch(() => []);
		const deniedWritePaths: string[] = [];
		if (options.evaluateWritePermission) {
			for (const file of changedFiles) {
				const decision = await options.evaluateWritePermission(file.relativePath);
				if (decision.effect === 'deny') {
					deniedWritePaths.push(file.relativePath);
				}
			}
		}

		const status: MultiRunCandidateStatus = token.isCancellationRequested
			? 'cancelled'
			: errorMsg
				? 'error'
				: 'completed';

		return emit({
			agentId: candidate.agentId,
			displayName: candidate.displayName,
			status,
			worktree,
			responseText: textChunks.join('').trim(),
			error: errorMsg,
			durationMs: Date.now() - startedAt,
			changedFiles,
			deniedWritePaths,
		});
	}

	/**
	 * Applies the chosen candidate's worktree changes back to `session.workspaceRoot` while enforcing
	 * inherited `fs_write` permissions, then discards EVERY temporary worktree created for this session
	 * (winner + all non-winners) so no orphan branches or directories remain.
	 */
	async acceptCandidate(
		session: MultiRunSession,
		agentId: AgentId,
		options?: AcceptCandidateOptions,
	): Promise<AcceptCandidateResult> {
		if (session.resolution) {
			return {
				applied: false,
				acceptedAgentId: agentId,
				skippedDeniedPaths: [],
				discardedCount: 0,
				error: `Session "${session.id}" was already resolved (${session.resolution.kind}).`,
			};
		}

		const winner = session.candidates.find(c => c.agentId === agentId);
		if (!winner || !winner.worktree) {
			return {
				applied: false,
				acceptedAgentId: agentId,
				skippedDeniedPaths: [],
				discardedCount: 0,
				error: `Candidate "${agentId}" has no worktree available to apply.`,
			};
		}

		const skippedDeniedPaths: string[] = [];
		const applied = await this.worktreeManager.applyWorktree(
			session.workspaceRoot,
			winner.worktree,
			async relativePath => {
				if (!options?.evaluateWritePermission) {
					return true;
				}
				const decision = await options.evaluateWritePermission(relativePath);
				if (decision.effect === 'deny') {
					skippedDeniedPaths.push(relativePath);
					return false;
				}
				if (decision.effect === 'ask' || decision.effect === 'evaluate') {
					if (options.askAsDeny) {
						skippedDeniedPaths.push(relativePath);
						return false;
					}
					if (options.confirmAskWrite) {
						const ok = await options.confirmAskWrite(relativePath, decision.reason);
						if (!ok) {
							skippedDeniedPaths.push(relativePath);
						}
						return ok;
					}
				}
				return true;
			},
		);

		const discardedCount = await this.discardWorktrees(session);
		session.resolution = {
			kind: 'accepted',
			acceptedAgentId: agentId,
			skippedDeniedPaths,
			discardedCount,
			resolvedAt: new Date().toISOString(),
		};

		return {
			applied,
			acceptedAgentId: agentId,
			skippedDeniedPaths,
			discardedCount,
		};
	}

	/** Discards all worktrees created for `session` without applying any changes to `workspaceRoot`. */
	async discardAll(session: MultiRunSession): Promise<number> {
		const discardedCount = await this.discardWorktrees(session);
		if (!session.resolution) {
			session.resolution = {
				kind: 'discarded',
				skippedDeniedPaths: [],
				discardedCount,
				resolvedAt: new Date().toISOString(),
			};
		}
		return discardedCount;
	}

	private async discardWorktrees(session: MultiRunSession): Promise<number> {
		let count = 0;
		for (const candidate of session.candidates) {
			if (!candidate.worktree) {
				continue;
			}
			await this.worktreeManager.discardWorktree(session.workspaceRoot, candidate.worktree).catch(() => undefined);
			count++;
		}
		return count;
	}
}

/** Pure Markdown summary of a `MultiRunSession` for logging, accessibility, and tests. */
export function buildSideBySideSummary(session: MultiRunSession): string {
	const lines: string[] = [
		`# Multi-CLI Comparison (${session.candidates.length} CLIs)`,
		'',
		`- **Prompt**: ${session.prompt}`,
		`- **Mode / Autonomy**: ${session.mode} / ${session.autonomy}`,
		'',
		'| CLI | Status | Duration | Changed Files | Denied Paths |',
		'| :--- | :--- | ---: | ---: | ---: |',
	];

	for (const c of session.candidates) {
		lines.push(`| ${c.displayName} (\`${c.agentId}\`) | ${c.status} | ${c.durationMs} ms | ${c.changedFiles.length} | ${c.deniedWritePaths.length} |`);
	}
	lines.push('');

	for (const c of session.candidates) {
		lines.push(`## ${c.displayName} (\`${c.agentId}\`) — ${c.status}`, '');
		if (c.error) {
			lines.push(`**Error**: ${c.error}`, '');
		}
		if (c.changedFiles.length > 0) {
			lines.push('### Changed Files', '');
			for (const f of c.changedFiles) {
				lines.push(`- \`[${f.status}]\` \`${f.relativePath}\``);
			}
			lines.push('');
		}
		if (c.responseText) {
			lines.push('### Response', '', c.responseText, '');
		}
	}

	return lines.join('\n');
}
