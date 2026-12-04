/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';

/**
 * Localized strings shared by the Tarot Agent webview.
 *
 * The host renders the static shell (`buildHtml`) and also injects this catalog into the webview
 * as `window.__tarotL10n`, so `media/webview/panel.js` can localize everything it renders at
 * runtime without duplicating source strings.
 *
 * Placeholders use the `l10n` `{0}`, `{1}` syntax and are interpolated by the webview, so entries
 * with placeholders are returned as literal messages (no substitution arguments here).
 */
export interface TarotPanelStrings {
	readonly newSession: string;
	readonly dockEditorTab: string;
	readonly toggleFocusMode: string;
	readonly closeTab: string;
	readonly refreshGitDiff: string;
	readonly fileChanged: string;
	readonly filesChanged: string;
	readonly openDiff: string;
	readonly revertFile: string;
	readonly contextProvidersTitle: string;
	readonly contextFileDesc: string;
	readonly contextFolderDesc: string;
	readonly contextSpecDesc: string;
	readonly contextProblemsDesc: string;
	readonly contextGitDiffDesc: string;
	readonly contextCodebaseDesc: string;
	readonly contextTerminalDesc: string;
	readonly contextSteeringDesc: string;
	readonly contextMcpDesc: string;
	readonly contextCurrentDesc: string;
	readonly contextCodeDesc: string;
	readonly contextUrlDesc: string;
	readonly contextRepositoryDesc: string;
	readonly contextDocsDesc: string;
	readonly sessionHistory: string;
	readonly forkConversation: string;
	readonly slashCommandsTitle: string;
	readonly slashSpecDesc: string;
	readonly slashQuickSpecDesc: string;
	readonly slashGenerateSpecDesc: string;
	readonly slashPlanDesc: string;
	readonly slashSteeringDesc: string;
	readonly slashReviewDesc: string;
	readonly slashFocusDesc: string;
	readonly slashClearDesc: string;
	readonly send: string;
	readonly stopExecution: string;
	readonly promptPlaceholder: string;
	readonly contextProvidersHint: string;
	readonly attachActiveFile: string;
	readonly contextUsage: string;
	readonly contextUsageTokens: string;
	readonly estimatedSuffix: string;
	readonly agentCliHeader: string;
	readonly modelHeader: string;
	readonly reasoningEffortHeader: string;
	readonly autoLabel: string;
	readonly modeDefaultTitle: string;
	readonly workspaceAgentsHeader: string;
	readonly userAgentsHeader: string;
	readonly agentUnavailableLabel: string;
	readonly effortAuto: string;
	readonly effortLow: string;
	readonly effortMedium: string;
	readonly effortHigh: string;
	readonly effortXHigh: string;
	readonly effortMax: string;
	readonly tokensUnit: string;
	readonly errorPrefix: string;
	readonly zeroToolCalls: string;
	readonly localAgentAria: string;
	readonly modeAria: string;
	readonly autonomyAria: string;
	readonly autonomyMenuHeader: string;
	readonly autonomySupervisedTitle: string;
	readonly autonomySupervisedDesc: string;
	readonly autonomyAcceptTitle: string;
	readonly autonomyAcceptDesc: string;
	readonly autonomyApproveTitle: string;
	readonly autonomyApproveDesc: string;
	readonly enforcementEnforced: string;
	readonly enforcementAdvisory: string;
	readonly emptyTitle: string;
	readonly emptySubtitle: string;
	readonly onboardingTitle: string;
	readonly onboardingSubtitle: string;
	readonly onboardingInstallHintFallback: string;
	readonly onboardingRedetect: string;
	readonly onboardingRedetecting: string;
	readonly modeVibeTitle: string;
	readonly modeVibeDesc: string;
	readonly modeSpecTitle: string;
	readonly modeSpecDesc: string;
	readonly modePlanTitle: string;
	readonly modePlanDesc: string;
	readonly modeBugfixTitle: string;
	readonly modeBugfixDesc: string;
	readonly modeQuickSpecTitle: string;
	readonly modeQuickSpecDesc: string;
	readonly pbtCounterExampleTitle: string;
	readonly saveRuleToSteering: string;
	readonly savedToSteering: string;
	readonly steeringDoc: string;
	readonly steeringDocs: string;
	readonly thoughtComplete: string;
	readonly toolCall: string;
	readonly toolCalls: string;
	readonly updatedTaskList: string;
	readonly approved: string;
	readonly elapsedTime: string;
	readonly turnUsageTitle: string;
	readonly turnUsageLatency: string;
	readonly turnUsageInputTokens: string;
	readonly turnUsageOutputTokens: string;
	readonly turnUsageCacheReadTokens: string;
	readonly turnUsageCacheWriteTokens: string;
	readonly turnUsageCost: string;
	readonly turnUsageCostEstimated: string;
	readonly turnUsageToolTimeline: string;
	readonly turnUsageChangedFiles: string;
	readonly restoreCheckpoint: string;
	readonly fileWriteGateTitle: string;
	readonly fileWriteGateAdvisory: string;
	readonly fileWriteGateKeep: string;
	readonly fileWriteGateRevert: string;
	readonly fileWriteGateKept: string;
	readonly fileWriteGateReverted: string;
	readonly copy: string;
	readonly copied: string;
	readonly runAgentError: string;
	readonly reviewAcceptFile: string;
	readonly reviewRejectFile: string;
	readonly reviewAcceptAll: string;
	readonly reviewRejectAll: string;
	readonly reviewFixErrors: string;
	readonly reviewFixErrorsTitle: string;
	readonly reviewOpenDiff: string;
	readonly currentFileBadge: string;
	readonly dismissCurrentFile: string;
	readonly promptQueueHeader: string;
	readonly promptQueueEdit: string;
	readonly promptQueueRemove: string;
	readonly promptQueueRunNext: string;
	readonly promptQueueClear: string;
	readonly promptQueuePlaceholder: string;
	readonly promptQueueSendTitle: string;
	readonly pendingShellTitle: string;
	readonly pendingShellRun: string;
	readonly pendingShellRunning: string;
	readonly pendingShellCompleted: string;
	readonly pendingShellFailed: string;
	readonly pendingShellDenied: string;
	readonly prReviewTitle: string;
	readonly prReviewEmpty: string;
	readonly prReviewSeverityHigh: string;
	readonly prReviewSeverityMedium: string;
	readonly prReviewSeverityLow: string;
	readonly prReviewCategoryBug: string;
	readonly prReviewCategorySecurity: string;
	readonly prReviewCategoryQuality: string;
	readonly prReviewAutofix: string;
	readonly prReviewAutofixRunning: string;
	readonly prReviewAutofixApplied: string;
	readonly prReviewAutofixFailed: string;
	readonly autoSummarizedTitle: string;
	readonly manualCompactedTitle: string;
	readonly compactionPreservedLabel: string;
	readonly compactionCondensedLabel: string;
}

/** Builds the localized webview string catalog for the current UI language. */
export function getPanelStrings(): TarotPanelStrings {
	return {
		newSession: vscode.l10n.t('New Session'),
		dockEditorTab: vscode.l10n.t('Open Session in Editor Tab (Dockable Tab)'),
		toggleFocusMode: vscode.l10n.t('Toggle Agent Focus Mode'),
		closeTab: vscode.l10n.t('Close Tab'),
		refreshGitDiff: vscode.l10n.t('Refresh Git Diff'),
		fileChanged: vscode.l10n.t('file changed'),
		filesChanged: vscode.l10n.t('files changed'),
		openDiff: vscode.l10n.t('Open diff: {0}'),
		revertFile: vscode.l10n.t('Revert {0}'),
		contextProvidersTitle: vscode.l10n.t('Context Providers (#)'),
		contextFileDesc: vscode.l10n.t('Pick a file from the workspace'),
		contextFolderDesc: vscode.l10n.t('List a project directory'),
		contextSpecDesc: vscode.l10n.t('Attach a Spec from .tarot/specs/'),
		contextProblemsDesc: vscode.l10n.t('Active errors and warnings'),
		contextGitDiffDesc: vscode.l10n.t('Current changes (git diff HEAD)'),
		contextCodebaseDesc: vscode.l10n.t('Workspace file map'),
		contextTerminalDesc: vscode.l10n.t('Active terminal context'),
		contextSteeringDesc: vscode.l10n.t('Steering document (workspace/global)'),
		contextMcpDesc: vscode.l10n.t('MCP server configuration (workspace/global)'),
		contextCurrentDesc: vscode.l10n.t('Current active editor file or selection'),
		contextCodeDesc: vscode.l10n.t('Search workspace symbols (classes, functions)'),
		contextUrlDesc: vscode.l10n.t('Fetch text from an https:// URL'),
		contextRepositoryDesc: vscode.l10n.t('Git branch, recent commits and top-level layout'),
		contextDocsDesc: vscode.l10n.t('Pick a Markdown documentation file'),
		sessionHistory: vscode.l10n.t('Session History (.tarot/sessions/)'),
		forkConversation: vscode.l10n.t('⑂ Fork'),
		slashCommandsTitle: vscode.l10n.t('Slash Commands (/)'),
		slashSpecDesc: vscode.l10n.t('Create a new Feature or Bugfix Spec (EARS)'),
		slashQuickSpecDesc: vscode.l10n.t('Generate requirements, design and tasks in one pass (no gates)'),
		slashGenerateSpecDesc: vscode.l10n.t('Convert the current Vibe session into a Spec'),
		slashPlanDesc: vscode.l10n.t('Switch to Plan Mode (read-only)'),
		slashSteeringDesc: vscode.l10n.t('Generate Steering docs (product/tech/structure)'),
		slashReviewDesc: vscode.l10n.t('Review #Git Diff + #Problems with the agent'),
		slashFocusDesc: vscode.l10n.t('Toggle Agent Focus Mode'),
		slashClearDesc: vscode.l10n.t('Start a clean new session'),
		send: vscode.l10n.t('Send (Enter)'),
		stopExecution: vscode.l10n.t('Stop Execution'),
		promptPlaceholder: vscode.l10n.t('Ask a question or describe a task...'),
		contextProvidersHint: vscode.l10n.t('Context Providers (#)'),
		attachActiveFile: vscode.l10n.t('Attach Active File (Ctrl+L)'),
		contextUsage: vscode.l10n.t('Estimated context usage: {0}%'),
		contextUsageTokens: vscode.l10n.t('{0} / {1} tokens ({2}%{3}) — click to compact'),
		estimatedSuffix: vscode.l10n.t(' est.'),
		agentCliHeader: vscode.l10n.t('Agent CLI'),
		modelHeader: vscode.l10n.t('Model'),
		reasoningEffortHeader: vscode.l10n.t('Reasoning Effort'),
		autoLabel: vscode.l10n.t('Auto'),
		modeDefaultTitle: vscode.l10n.t('Default'),
		workspaceAgentsHeader: vscode.l10n.t('Workspace Agents'),
		userAgentsHeader: vscode.l10n.t('User Agents'),
		agentUnavailableLabel: vscode.l10n.t('{0} (off)'),
		effortAuto: vscode.l10n.t('Auto'),
		effortLow: vscode.l10n.t('Low'),
		effortMedium: vscode.l10n.t('Med'),
		effortHigh: vscode.l10n.t('High'),
		effortXHigh: vscode.l10n.t('XHigh'),
		effortMax: vscode.l10n.t('Max'),
		tokensUnit: vscode.l10n.t('tokens'),
		errorPrefix: vscode.l10n.t('Error: {0}'),
		zeroToolCalls: vscode.l10n.t('0 tool calls'),
		localAgentAria: vscode.l10n.t('Local agent'),
		modeAria: vscode.l10n.t('Mode (Shift+Tab)'),
		autonomyAria: vscode.l10n.t('Permission mode'),
		autonomyMenuHeader: vscode.l10n.t('Permission Mode'),
		autonomySupervisedTitle: vscode.l10n.t('Supervised'),
		autonomySupervisedDesc: vscode.l10n.t('Approve each turn; review file changes hunk by hunk.'),
		autonomyAcceptTitle: vscode.l10n.t('Accept File Changes'),
		autonomyAcceptDesc: vscode.l10n.t('Apply edits directly without per-turn approval.'),
		autonomyApproveTitle: vscode.l10n.t('Approve For Me'),
		autonomyApproveDesc: vscode.l10n.t('Auto-answer low-risk approvals from the permissions policy.'),
		enforcementEnforced: vscode.l10n.t('Enforced by Tarot'),
		enforcementAdvisory: vscode.l10n.t('Advisory — translated to {0} flags when supported'),
		emptyTitle: vscode.l10n.t("Let's build"),
		emptySubtitle: vscode.l10n.t('Choose a workflow or type # to attach context.'),
		onboardingTitle: vscode.l10n.t('No local agent CLI detected'),
		onboardingSubtitle: vscode.l10n.t('Tarot IDE orchestrates AI CLIs you install yourself (BYOA). Install one below, then Re-detect.'),
		onboardingInstallHintFallback: vscode.l10n.t('Install it and make sure it is on PATH.'),
		onboardingRedetect: vscode.l10n.t('↻ Re-detect'),
		onboardingRedetecting: vscode.l10n.t('Re-detecting…'),
		modeVibeTitle: vscode.l10n.t('Vibe'),
		modeVibeDesc: vscode.l10n.t('Quick chat to explore, edit and debug code.'),
		modeSpecTitle: vscode.l10n.t('Spec'),
		modeSpecDesc: vscode.l10n.t('Plan requirements (EARS), design and tasks before coding.'),
		modePlanTitle: vscode.l10n.t('Plan'),
		modePlanDesc: vscode.l10n.t('Read-only investigation and architecture planning.'),
		modeBugfixTitle: vscode.l10n.t('Bug Fix'),
		modeBugfixDesc: vscode.l10n.t('Capture defect, root cause and regression checks.'),
		modeQuickSpecTitle: vscode.l10n.t('Quick Spec'),
		modeQuickSpecDesc: vscode.l10n.t('Generate requirements, design and tasks directly without approval gates.'),
		pbtCounterExampleTitle: vscode.l10n.t('PBT Counter-example'),
		saveRuleToSteering: vscode.l10n.t('Save rule to steering'),
		savedToSteering: vscode.l10n.t('✓ Saved to steering'),
		steeringDoc: vscode.l10n.t('1 steering doc'),
		steeringDocs: vscode.l10n.t('{0} steering docs'),
		thoughtComplete: vscode.l10n.t('Thought complete'),
		toolCall: vscode.l10n.t('1 tool call'),
		toolCalls: vscode.l10n.t('{0} tool calls'),
		updatedTaskList: vscode.l10n.t('Updated task list'),
		approved: vscode.l10n.t('✓ Approved · {0}'),
		elapsedTime: vscode.l10n.t('Elapsed time: {0}'),
		turnUsageTitle: vscode.l10n.t('Turn breakdown (local only)'),
		turnUsageLatency: vscode.l10n.t('Latency: {0}'),
		turnUsageInputTokens: vscode.l10n.t('Input tokens: {0}'),
		turnUsageOutputTokens: vscode.l10n.t('Output tokens: {0}'),
		turnUsageCacheReadTokens: vscode.l10n.t('Cache read tokens: {0}'),
		turnUsageCacheWriteTokens: vscode.l10n.t('Cache write tokens: {0}'),
		turnUsageCost: vscode.l10n.t('Cost: {0}'),
		turnUsageCostEstimated: vscode.l10n.t('Estimated cost: ~{0}'),
		turnUsageToolTimeline: vscode.l10n.t('Tool timeline:'),
		turnUsageChangedFiles: vscode.l10n.t('Changed files: {0}'),
		restoreCheckpoint: vscode.l10n.t('↺ Restore Checkpoint'),
		fileWriteGateTitle: vscode.l10n.t('This turn wrote to files your permissions policy asks about:'),
		fileWriteGateAdvisory: vscode.l10n.t('Advisory — these files are already written; Keep/Revert reviews them after the fact.'),
		fileWriteGateKeep: vscode.l10n.t('Keep Changes'),
		fileWriteGateRevert: vscode.l10n.t('Revert These Files'),
		fileWriteGateKept: vscode.l10n.t('✓ Kept'),
		fileWriteGateReverted: vscode.l10n.t('↺ Reverted'),
		copy: vscode.l10n.t('Copy'),
		copied: vscode.l10n.t('Copied!'),
		runAgentError: vscode.l10n.t('Failed to run the agent.'),
		reviewAcceptFile: vscode.l10n.t('Accept {0}'),
		reviewRejectFile: vscode.l10n.t('Reject & revert {0}'),
		reviewAcceptAll: vscode.l10n.t('Accept All'),
		reviewRejectAll: vscode.l10n.t('Reject All'),
		reviewFixErrors: vscode.l10n.t('✦ Fix {0} error(s)'),
		reviewFixErrorsTitle: vscode.l10n.t('Ask Tarot to fix post-edit errors in pending review files'),
		reviewOpenDiff: vscode.l10n.t('Review Diff'),
		currentFileBadge: vscode.l10n.t('current'),
		dismissCurrentFile: vscode.l10n.t('Exclude current file from this turn'),
		promptQueueHeader: vscode.l10n.t('Queued ({0})'),
		promptQueueEdit: vscode.l10n.t('Edit queued prompt'),
		promptQueueRemove: vscode.l10n.t('Remove from queue'),
		promptQueueRunNext: vscode.l10n.t('Move to next'),
		promptQueueClear: vscode.l10n.t('Clear'),
		promptQueuePlaceholder: vscode.l10n.t('Queue a follow-up prompt while Tarot is working...'),
		promptQueueSendTitle: vscode.l10n.t('Add to queue (Enter)'),
		pendingShellTitle: vscode.l10n.t('Suggested command'),
		pendingShellRun: vscode.l10n.t('▶ Run & Send Output to Tarot'),
		pendingShellRunning: vscode.l10n.t('Running...'),
		pendingShellCompleted: vscode.l10n.t('✓ Ran (exit 0)'),
		pendingShellFailed: vscode.l10n.t('✕ Exited ({0})'),
		pendingShellDenied: vscode.l10n.t('⊘ Blocked by permissions'),
		prReviewTitle: vscode.l10n.t('PR Review'),
		prReviewEmpty: vscode.l10n.t('No issues found.'),
		prReviewSeverityHigh: vscode.l10n.t('High'),
		prReviewSeverityMedium: vscode.l10n.t('Medium'),
		prReviewSeverityLow: vscode.l10n.t('Low'),
		prReviewCategoryBug: vscode.l10n.t('Bug'),
		prReviewCategorySecurity: vscode.l10n.t('Security'),
		prReviewCategoryQuality: vscode.l10n.t('Quality'),
		prReviewAutofix: vscode.l10n.t('✦ Autofix'),
		prReviewAutofixRunning: vscode.l10n.t('Running...'),
		prReviewAutofixApplied: vscode.l10n.t('✓ Applied'),
		prReviewAutofixFailed: vscode.l10n.t('✕ Failed'),
		autoSummarizedTitle: vscode.l10n.t('Auto-Summarized — view details'),
		manualCompactedTitle: vscode.l10n.t('Session Compacted — view details'),
		compactionPreservedLabel: vscode.l10n.t('Preserved: {0}'),
		compactionCondensedLabel: vscode.l10n.t('Condensed: {0}'),
	};
}
