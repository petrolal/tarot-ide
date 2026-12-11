/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import type * as vscode from 'vscode';

export type BuiltInAgentId = 'claude' | 'codex' | 'agy' | 'hermes';
export type AgentId = BuiltInAgentId | (string & {});
export type AgentMode = 'vibe' | 'spec' | 'plan';
/**
 * The 3 composer permission modes (MIGRATION_PLAN.md M3.8a, replacing the old binary
 * Autopilot/Supervised toggle): `supervised` approves per turn with hunk-level review,
 * `acceptFileChanges` applies edits directly (the old `autopilot`), `approveForMe` auto-answers
 * low-risk approval prompts via the permissions policy. All 3 are **advisory** for BYOA CLIs —
 * see `permissions/policyEngine.ts::getEnforcementKind`.
 */
export type AutonomyMode = 'supervised' | 'acceptFileChanges' | 'approveForMe';
export type ReasoningEffort = 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface AgentModelOption {
	readonly id: string;
	readonly label: string;
}

export type ContextProviderKind =
	| 'file'
	| 'folder'
	| 'spec'
	| 'problems'
	| 'gitDiff'
	| 'terminal'
	| 'codebase'
	| 'steering'
	| 'mcp'
	| 'url'
	| 'code'
	| 'repository'
	| 'current'
	| 'docs'
	| 'image';

export interface CustomAgentConfig {
	readonly id: string;
	readonly displayName: string;
	readonly binary: string;
	readonly protocol?: 'cli' | 'acp';
	readonly args?: readonly string[];
	readonly versionArgs?: readonly string[];
}

export interface AgentStatus {
	readonly id: AgentId;
	readonly displayName: string;
	readonly binary: string;
	readonly available: boolean;
	readonly resolvedPath?: string;
	readonly version?: string;
	readonly installHint?: string;
	readonly error?: string;
	/** Set when the detected version is older than, or can't be compared against, the known-tested baseline (`detectBinary.ts`'s `TD-42` check). */
	readonly versionWarning?: string;
}

export interface AttachedContext {
	readonly kind: ContextProviderKind;
	readonly label: string;
	readonly path?: string;
	readonly selection?: string;
	readonly content?: string;
	readonly mimeType?: string;
	readonly previewDataUrl?: string;
}

export interface AgentRunRequest {
	readonly prompt: string;
	readonly mode: AgentMode;
	readonly autonomy: AutonomyMode;
	readonly model?: string;
	readonly effort?: ReasoningEffort;
	readonly cwd: string;
	readonly systemContext?: string;
	/** Auto-surfaced `.tarot/specs/**` content for the Spec most relevant to this turn (active editor, or the only Spec in the workspace) — see `promptBuilder.ts`. */
	readonly specContext?: string;
	readonly attachments?: readonly AttachedContext[];
	readonly conversationHistory?: readonly SessionMessage[];
	/** KI-16: MCP tools explicitly blocked via `disabledTools` in `mcp.json` (forwarded as `--disallowedTools` where supported). */
	readonly disallowedMcpTools?: readonly string[];
	/** KI-10: Previously negotiated ACP `sessionId` to resume via `session/load` when the agent advertises `loadSession: true`. */
	readonly acpSessionId?: string;
	readonly timeoutMs: number;
}

export type AgentEventType = 'text' | 'thought' | 'tool_start' | 'tool_end' | 'diff' | 'status' | 'error' | 'done';

export interface AgentEvent {
	readonly type: AgentEventType;
	readonly content?: string;
	readonly toolName?: string;
	readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface AgentAdapter {
	readonly id: AgentId;
	readonly displayName: string;
	readonly binary: string;
	readonly installHint: string;
	detect(): Promise<AgentStatus>;
	listModels?(): Promise<readonly AgentModelOption[]>;
	run(request: AgentRunRequest, onEvent: (event: AgentEvent) => void, token: vscode.CancellationToken): Promise<void>;
}

export interface TaskProgressItem {
	readonly label: string;
	readonly completed: boolean;
}

export interface TaskProgressCard {
	readonly title: string;
	readonly done: number;
	readonly total: number;
	readonly items: readonly TaskProgressItem[];
}

export interface SpecApprovalGate {
	readonly specDir: string;
	readonly specSlug: string;
	readonly targetPhase: 'requirements' | 'design' | 'tasks';
	readonly label: string;
	approved?: boolean;
}

/**
 * Post-hoc `fs_write` review for files this turn actually changed and the permissions policy
 * resolves to `ask` (Tarot cannot deny a BYOA agent's own write before it happens — see
 * `policyEngine.ts::getEnforcementKind` — so this is the enforcement point: keep the write, or
 * revert exactly these files back to the pre-turn checkpoint).
 */
export interface FileWriteApprovalGate {
	readonly sessionId: string;
	readonly checkpointId: string;
	readonly files: readonly string[];
	resolution?: 'kept' | 'reverted';
	/**
	 * `'advisory'` for every gate this interface can describe (`policyEngine.ts::getEnforcementKind`
	 * — a BYOA agent's own writes are never `'enforced'`): the file is already written by the time
	 * this card appears, so Keep/Revert is a review-after-the-fact, not a real block. M7.3 gives
	 * `claude` (Supervised) and ACP a real **pre**-write bridge instead (see `permissionBridge.ts`),
	 * so this card should now mostly show up for `codex`/`agy`, which still have none — surfaced in
	 * the UI so "Keep/Revert" never reads as if it had stopped the write in the first place.
	 */
	readonly enforcementKind?: 'enforced' | 'advisory';
}

export interface InlineDiffCard {
	readonly relativePath: string;
	readonly status: 'added' | 'modified' | 'deleted';
	readonly added: number;
	readonly removed: number;
	readonly hunks: ReadonlyArray<{
		readonly header: string;
		readonly lines: ReadonlyArray<{ readonly kind: 'context' | 'add' | 'del'; readonly text: string }>;
	}>;
}

export interface PendingShellCommand {
	readonly id: string;
	readonly command: string;
	readonly reason?: string;
	status?: 'pending' | 'running' | 'completed' | 'denied' | 'failed';
	exitCode?: number | null;
	outputPreview?: string;
}

export interface CompactionSummaryCard {
	readonly trigger: 'auto-threshold' | 'auto-idle' | 'manual';
	readonly removedCount: number;
	readonly preservedItems: readonly string[];
	readonly condensedSummary: string;
	readonly guidedFocus?: string;
}

export type PrReviewCategory = 'bug' | 'security' | 'quality';
export type PrReviewSeverity = 'high' | 'medium' | 'low';
export type PrReviewAutofixStatus = 'idle' | 'running' | 'applied' | 'failed';

/** One Bugbot-style PR review finding (`M6.24`), parsed from the reviewing agent's own output. */
export interface PrReviewFinding {
	readonly id: string;
	readonly category: PrReviewCategory;
	readonly severity: PrReviewSeverity;
	readonly filePath: string;
	readonly line?: number;
	readonly summary: string;
	readonly detail?: string;
	autofixStatus?: PrReviewAutofixStatus;
}

/** Structured PR review report card rendered in the chat (`M6.24`), with a per-finding `✦ Autofix` action. */
export interface PrReviewReportCard {
	readonly source: 'local' | 'remote';
	readonly prNumber?: number;
	readonly findings: PrReviewFinding[];
}

/**
 * Local-only per-turn usage/cost breakdown (`M6.23`), populated when the headless CLI's own
 * stream reports it (`claudeStreamParser.ts`'s `result` event, `codexAdapter.ts`'s
 * `turn.completed` event). `costUsd` is the CLI-reported dollar figure when present (Claude);
 * `costIsEstimated` marks a value computed locally from token counts via
 * `compactionService.ts::estimateTurnCostUsd` instead (e.g. codex, which reports tokens but
 * never a dollar figure). Never sent anywhere outside this workspace.
 */
export interface TurnUsageTelemetry {
	readonly inputTokens?: number;
	readonly outputTokens?: number;
	readonly cacheReadTokens?: number;
	readonly cacheCreationTokens?: number;
	readonly totalTokens?: number;
	readonly costUsd?: number;
	readonly costIsEstimated?: boolean;
	/** CLI-reported wall-clock duration for the turn, when available — distinct from `elapsedMs`, which Tarot always measures itself. */
	readonly reportedDurationMs?: number;
}

/** One tool call's position/duration within a turn, relative to the turn's own start (`M6.23`). */
export interface TurnToolCallTelemetry {
	readonly name: string;
	readonly startedAtMs: number;
	/** `undefined` when the turn was cancelled or ended before a matching `tool_end` arrived. */
	readonly durationMs?: number;
}

export interface SessionMessage {
	readonly id: string;
	readonly role: 'user' | 'assistant' | 'system';
	readonly agentId?: AgentId;
	readonly mode: AgentMode;
	readonly content: string;
	readonly thought?: string;
	readonly tools?: readonly string[];
	readonly attachments?: readonly AttachedContext[];
	readonly appliedSteering?: readonly string[];
	readonly taskProgress?: TaskProgressCard;
	readonly approvalGate?: SpecApprovalGate;
	readonly fileWriteGate?: FileWriteApprovalGate;
	readonly inlineDiffs?: readonly InlineDiffCard[];
	readonly pendingShellCommands?: readonly PendingShellCommand[];
	readonly prReview?: PrReviewReportCard;
	readonly compactionSummary?: CompactionSummaryCard;
	readonly elapsedMs?: number;
	readonly totalTokens?: number;
	readonly telemetry?: TurnUsageTelemetry;
	readonly toolTimeline?: readonly TurnToolCallTelemetry[];
	readonly checkpointId?: string;
	readonly timestamp: string;
}

export interface AgentSession {
	readonly id: string;
	title: string;
	readonly createdAt: string;
	updatedAt: string;
	activeAgentId: AgentId;
	mode: AgentMode;
	autonomy: AutonomyMode;
	repoRoot?: string;
	worktreePath?: string;
	worktreeBranch?: string;
	/** Active reusable Output Style ID for this session (`M6.32`, `.tarot/steering/output-styles/<id>.md`). */
	outputStyleId?: string;
	parkedApprovals?: number;
	messages: SessionMessage[];
}
