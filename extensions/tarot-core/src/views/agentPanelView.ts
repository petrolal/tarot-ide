/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { BUILT_IN_AGENT_PROFILES, CustomAgentProfile, TarotCustomAgentService } from '../agents/customAgentService';
import { execSimple, resolveBinaryPath } from '../agents/processRunner';
import { AgentRuntimeManager } from '../agents/runtimeManager';
import { ActiveSessionRunDescriptor, checkSessionConcurrency } from '../agents/sessionConcurrency';
import { TarotSessionStore } from '../agents/sessionStore';
import {
	AgentId,
	AgentMode,
	AgentModelOption,
	AttachedContext,
	AutonomyMode,
	FileWriteApprovalGate,
	PrReviewFinding,
	ReasoningEffort,
	SpecApprovalGate,
	TaskProgressCard,
	TurnUsageTelemetry,
} from '../agents/types';
import { CheckpointDiffEntry, TarotCheckpointService } from '../checkpoints/checkpointService';
import { reviewFileWritesForTurn } from '../review/fileWriteReviewGate';
import { buildFixReviewDiagnosticsPrompt } from '../review/reviewSessionModel';
import { TarotReviewSessionService } from '../review/reviewSessionService';
import { BUILT_IN_SLASH_COMMANDS, SlashCommandItem } from '../commands/slashCommandRegistry';
import {
	buildShellOutputFollowUpPrompt,
	executePendingShellCommand,
	extractPendingShellCommands,
} from '../commands/pendingShellCard';
import { getTarotConfig } from '../config/tarotConfig';
import {
	ActiveFileSnapshot,
	buildAutoActiveFileAttachment,
	buildAutoActiveFileChip,
} from '../context/activeFileContext';
import {
	compactConversationMessages,
	computeContextMeter,
	estimateTurnCostUsd,
	formatSessionExportBundle,
	formatSessionExportMarkdown,
	shouldAutoSummarizeSession,
} from '../context/compactionService';
import { resolveContextProvider } from '../context/contextProviders';
import { ImageAttachmentPayload, saveBinaryAttachment, saveImageAttachment } from '../context/imageAttachmentService';
import {
	InlineMentionItem,
	InlineMentionKind,
	isExcludedMentionPath,
	scanWorkspaceMentionCandidates,
	searchMentionCandidates,
} from '../context/inlineMentionService';
import { createSessionZipBufferAsync, SessionZipBinaryAttachment } from '../context/zipExporter';
import { isPathInsideRoot } from '../checkpoints/pathGuard';
import { ChangedFileInfo, TarotGitReviewService } from '../git/gitReviewService';
import {
	buildAutofixPrompt,
	buildPrReviewPrompt,
	filterFindingsAgainstLocalHunks,
	formatLocalReviewDiffText,
	formatPrReviewReportMarkdown,
	parseAgentFindingsResponse,
	PrReviewSource,
	ReviewFileHunkContext,
} from '../review/prReviewAgent';
import { TarotWorktree, TarotWorktreeManager } from '../git/worktreeManager';
import { runHooksForTrigger, selectHooksForTrigger, TarotHookEngine } from '../hooks/hookEngine';
import { runHookCommand } from '../hooks/hookRunner';
import { HookDefinition } from '../hooks/hookTypes';
import { McpDeferredOAuthManager, TarotMcpConfigService } from '../mcp/mcpConfigService';
import { TarotPermissionsService } from '../permissions/permissionsService';
import { describeAdvisoryTranslation, getEnforcementKind } from '../permissions/policyEngine';
import { isTarotSafeModeActive } from '../permissions/safeMode';
import { TarotPowersService } from '../powers/powersService';
import { buildRewindActionChoices, buildRewindTurns, parseRewindTurnArg, RewindTurn } from './rewindModel';
import { TarotSkillsService } from '../skills/skillsService';
import { SpecCreationKind, SpecPhase, TarotSpecService } from '../specs/specService';
import { mergeTasksMarkdown } from '../specs/specSync';
import { computeTaskCheckpointKey, recordTaskCheckpoint } from '../specs/specTaskCheckpoints';
import { markTaskCompletedInFile, SpecTask } from '../specs/taskParser';
import { formatWaveSummaryMarkdown, runTaskWaves, TaskExecutionOutcome } from '../specs/taskRunner';
import { TarotSteeringService } from '../steering/steeringService';
import { ManualSteeringCommand, resolveDynamicCatalogs } from './dynamicCatalogResolver';
import { buildAgentPanelHtml } from './panelHtml';
import { isWebviewIncomingMessage, WebviewIncomingMessage } from './panelProtocol';
import { PromptQueueStore } from './promptQueue';
import { dispatchSlashCommand } from './slashCommandDispatcher';
import { assembleTurnSystemContext } from './turnContextBuilder';
import { TurnDiscoveryCache } from './turnDiscoveryCache';

const SELECTED_MODEL_STATE_KEY = 'tarot.selectedModel';
const SELECTED_EFFORT_STATE_KEY = 'tarot.selectedEffort';
const VALID_EFFORTS: readonly ReasoningEffort[] = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];

export class TarotAgentPanelProvider implements vscode.WebviewViewProvider, vscode.Disposable {
	static readonly viewId = 'tarot.views.agentPanel';

	private view: vscode.WebviewView | undefined;
	private editorPanel: vscode.WebviewPanel | undefined;
	private isFocusMode = false;
	private mode: AgentMode = 'vibe';
	private autonomy: AutonomyMode = 'acceptFileChanges';
	private readonly runGatedHookCommand: typeof runHookCommand;
	private selectedModel = 'auto';
	private selectedEffort: ReasoningEffort = 'auto';
	private availableModels: readonly AgentModelOption[] = [];
	private agentProfiles: CustomAgentProfile[] = [...BUILT_IN_AGENT_PROFILES];
	private activeProfileId = 'default';
	private manualSteeringCommands: ManualSteeringCommand[] = [];
	private slashCommands: SlashCommandItem[] = [...BUILT_IN_SLASH_COMMANDS];
	private attachments: AttachedContext[] = [];
	private changedFiles: ChangedFileInfo[] = [];
	/**
	 * `M6.21` — one `CancellationTokenSource` per concurrently running session, replacing the
	 * single global `runningSessionId`/`activeCancellation` lock. Multiple sessions (typically
	 * isolated in distinct Git worktrees) can now stream in the background at once; only the
	 * *same* session re-entering `runPrompt` while already running is blocked.
	 */
	private readonly runningSessions = new Map<string, vscode.CancellationTokenSource>();
	private readonly queuedHookPrompts: string[] = [];
	private readonly promptQueue = new PromptQueueStore();
	private readonly turnDiscoveryCache = new TurnDiscoveryCache();
	private mentionScanCache: { root: string; trusted: boolean; at: number; items: InlineMentionItem[] } | undefined;
	private reviewSessionService: TarotReviewSessionService | undefined;
	private lastActiveFileEditor: vscode.TextEditor | undefined;
	private autoContextDismissedForPath: string | undefined;
	private lastAutoActiveChipKey: string | undefined;
	private readonly disposables: vscode.Disposable[] = [];

	setReviewSessionService(service: TarotReviewSessionService): void {
		this.reviewSessionService = service;
		this.disposables.push(service.onDidChangeState(() => {
			void this.handleReviewSessionStateChanged();
		}));
	}

	private async handleReviewSessionStateChanged(): Promise<void> {
		if (!this.reviewSessionService?.hasPendingReview()) {
			const activeSession = this.sessionStore.getActiveSession(this.runtimeManager.getActiveAgentId(), this.mode, this.autonomy);
			let dirty = false;
			for (const msg of activeSession.messages) {
				if (msg.fileWriteGate && !msg.fileWriteGate.resolution) {
					msg.fileWriteGate.resolution = 'kept';
					dirty = true;
				}
			}
			if (dirty) {
				await this.sessionStore.saveSession(activeSession);
			}
		}
		await this.refreshChangedFiles();
	}

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly extensionUri: vscode.Uri,
		private readonly runtimeManager: AgentRuntimeManager,
		private readonly sessionStore: TarotSessionStore,
		private readonly checkpointService: TarotCheckpointService,
		private readonly steeringService: TarotSteeringService,
		private readonly specService: TarotSpecService,
		private readonly gitReviewService: TarotGitReviewService,
		private readonly hookEngine: TarotHookEngine,
		private readonly permissionsService: TarotPermissionsService,
		private readonly worktreeManager: TarotWorktreeManager,
		private readonly skillsService: TarotSkillsService,
		private readonly customAgentService: TarotCustomAgentService,
		private readonly powersService: TarotPowersService,
		private readonly mcpConfigService: TarotMcpConfigService,
		private readonly outputChannel: vscode.OutputChannel,
		private readonly mcpOAuthManager?: McpDeferredOAuthManager,
	) {
		this.runGatedHookCommand = this.permissionsService.createGatedRunCommand(this.outputChannel);
		// Restores the last model/effort the user picked (falls back to the 'auto' field
		// initializer above when nothing was saved yet, same pattern as
		// `runtimeManager.ts`'s ACTIVE_AGENT_STATE_KEY).
		const savedModel = this.context.globalState.get<string>(SELECTED_MODEL_STATE_KEY);
		if (savedModel && savedModel.trim()) {
			this.selectedModel = savedModel.trim();
		}
		const savedEffort = this.context.globalState.get<ReasoningEffort>(SELECTED_EFFORT_STATE_KEY);
		if (savedEffort && VALID_EFFORTS.includes(savedEffort)) {
			this.selectedEffort = savedEffort;
		}
		if (vscode.window.activeTextEditor?.document.uri.scheme === 'file') {
			this.lastActiveFileEditor = vscode.window.activeTextEditor;
		} else {
			this.lastActiveFileEditor = vscode.window.visibleTextEditors.find(e => e.document.uri.scheme === 'file');
		}
		const discoveryWatcher = vscode.workspace.createFileSystemWatcher('**/.tarot/{powers/**,skills/**,settings/mcp.json}');
		const invalidateDiscovery = (uri: vscode.Uri) => {
			this.turnDiscoveryCache.invalidateForPath(uri.fsPath);
		};
		const sessionSyncWatcher = vscode.workspace.createFileSystemWatcher('**/.tarot/sessions/*.json');
		const triggerSessionSync = () => {
			void this.sessionStore.reconcileSyncNow();
		};
		this.disposables.push(
			discoveryWatcher,
			discoveryWatcher.onDidCreate(invalidateDiscovery),
			discoveryWatcher.onDidChange(invalidateDiscovery),
			discoveryWatcher.onDidDelete(invalidateDiscovery),
			sessionSyncWatcher,
			sessionSyncWatcher.onDidCreate(triggerSessionSync),
			sessionSyncWatcher.onDidChange(triggerSessionSync),
			sessionSyncWatcher.onDidDelete(triggerSessionSync),
			this.sessionStore.onDidSyncChange(event => {
				this.promptQueue.replaceAll(this.sessionStore.getSyncedPromptQueues());
				if (event.reason === 'sessions') {
					const active = this.sessionStore.getActiveSession(this.runtimeManager.getActiveAgentId(), this.mode, this.autonomy);
					this.mode = active.mode;
					this.autonomy = active.autonomy;
				}
				this.postState();
			}),
			vscode.workspace.onDidChangeWorkspaceFolders(() => {
				this.turnDiscoveryCache.invalidate();
			}),
			vscode.workspace.onDidChangeConfiguration(e => {
				if (e.affectsConfiguration('tarot.accessibility.plainTextMode')) {
					this.postState();
				}
			}),
			this.runtimeManager.onDidChangeAgents(() => { void this.refreshAvailableModels().then(() => this.postState()); }),
			this.runtimeManager.onDidChangeActiveAgent(() => { void this.refreshAvailableModels().then(() => this.postState()); }),
			vscode.workspace.onDidGrantWorkspaceTrust(() => {
				this.turnDiscoveryCache.invalidate();
				void this.refreshDynamicCatalogs().then(() => this.postState());
			}),
			vscode.window.onDidChangeActiveTextEditor(editor => {
				if (editor && editor.document.uri.scheme === 'file') {
					const nextPath = editor.document.uri.fsPath;
					if (this.autoContextDismissedForPath && this.autoContextDismissedForPath !== nextPath) {
						this.autoContextDismissedForPath = undefined;
					}
					this.lastActiveFileEditor = editor;
				}
				this.syncAutoActiveFileState();
			}),
			vscode.window.onDidChangeTextEditorSelection(e => {
				if (e.textEditor.document.uri.scheme === 'file') {
					this.lastActiveFileEditor = e.textEditor;
					this.syncAutoActiveFileState();
				}
			}),
			vscode.workspace.onDidSaveTextDocument(doc => {
				this.scheduleRefreshChangedFiles();
				const norm = doc.uri.fsPath.replace(/\\/g, '/');
				if (norm.includes('/.tarot/steering/') || norm.includes('/.tarot/skills/') || norm.includes('/.tarot/agents/')) {
					void this.refreshDynamicCatalogs().then(() => this.postState());
				}
			}),
		);
	}

	resolveWebviewView(webviewView: vscode.WebviewView): void {
		this.view = webviewView;
		webviewView.webview.options = {
			enableScripts: true,
			localResourceRoots: [
				vscode.Uri.joinPath(this.extensionUri, 'media'),
				vscode.Uri.joinPath(this.extensionUri, 'icons'),
			],
		};
		webviewView.webview.html = this.buildHtml(webviewView.webview);

		const msgSub = webviewView.webview.onDidReceiveMessage((msg: unknown) => {
			if (!isWebviewIncomingMessage(msg)) {
				return;
			}
			void this.handleMessage(msg).catch(err => {
				this.outputChannel.appendLine(`[AgentPanel] Unhandled message error: ${err instanceof Error ? err.message : String(err)}`);
			});
		});
		const disposeSub = webviewView.onDidDispose(() => {
			this.cancelAllRuns();
			this.view = undefined;
			msgSub.dispose();
			disposeSub.dispose();
		});
	}

	/**
	 * `activeProfileId` is panel-wide, not per-session (TD-06): resync it to the mode's default
	 * profile whenever the active session changes, so a turn never silently runs with another
	 * session's explicitly-picked custom profile (tools/permissions/system-prompt).
	 */
	private resetActiveProfileForMode(mode: AgentMode): void {
		this.activeProfileId = mode === 'vibe' ? 'default' : mode;
	}

	async setMode(mode: AgentMode): Promise<void> {
		this.mode = mode;
		this.resetActiveProfileForMode(mode);
		const session = this.sessionStore.getActiveSession(this.runtimeManager.getActiveAgentId(), this.mode, this.autonomy);
		session.mode = mode;
		this.postState();
	}

	async runExternalPrompt(prompt: string, mode?: AgentMode): Promise<void> {
		if (mode) {
			await this.setMode(mode);
		}
		await this.focusChatSurface();
		await this.runPrompt(prompt);
	}

	async sendOrQueuePrompt(prompt: string): Promise<void> {
		const trimmed = prompt.trim();
		if (!trimmed) {
			return;
		}
		const activeAgent = this.runtimeManager.getActiveAgentId();
		const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
		if (this.isSessionRunning(session.id)) {
			const queued = this.promptQueue.enqueue(session.id, trimmed, this.attachments);
			this.attachments = [];
			if (queued) {
				await this.sessionStore.enqueueSyncedPrompt(session.id, queued);
			}
			this.postState();
			return;
		}
		await this.runPrompt(trimmed);
	}

	getQueuedPromptCount(sessionId?: string): number {
		const activeAgent = this.runtimeManager.getActiveAgentId();
		const targetId = sessionId ?? this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy).id;
		return this.promptQueue.size(targetId);
	}

	async deleteSessionById(sessionId: string): Promise<boolean> {
		const liveSession = this.sessionStore.listSessions().find(s => s.id === sessionId);
		let title = liveSession?.title;
		if (!title && vscode.workspace.isTrusted) {
			const persisted = await this.sessionStore.listPersistedSessions();
			title = persisted.find(s => s.id === sessionId)?.title;
		}
		const displayTitle = title || sessionId;
		const confirmLabel = vscode.l10n.t('Delete');
		const confirm = await vscode.window.showWarningMessage(
			vscode.l10n.t('Delete session "{0}"? This permanently removes it from .tarot/sessions.', displayTitle),
			{ modal: true },
			confirmLabel,
		);
		if (confirm !== confirmLabel) {
			return false;
		}
		this.cancelRun(sessionId);
		this.promptQueue.clear(sessionId);
		await this.sessionStore.syncPromptQueue(sessionId, []);
		if (liveSession) {
			const next = this.sessionStore.closeSession(sessionId, this.runtimeManager.getActiveAgentId());
			this.mode = next.mode;
			this.autonomy = next.autonomy;
			this.resetActiveProfileForMode(next.mode);
		}
		if (vscode.workspace.isTrusted) {
			await this.sessionStore.deletePersistedSession(sessionId);
		}
		this.postState();
		void vscode.window.showInformationMessage(vscode.l10n.t('Deleted session "{0}".', displayTitle));
		return true;
	}

	async openInEditorTab(): Promise<void> {
		if (this.editorPanel) {
			this.editorPanel.reveal(vscode.ViewColumn.Active);
			this.postState();
			return;
		}
		const panel = vscode.window.createWebviewPanel(
			'tarot.agentEditorTab',
			'Tarot Agent',
			vscode.ViewColumn.Active,
			{
				enableScripts: true,
				retainContextWhenHidden: true,
				localResourceRoots: [
					vscode.Uri.joinPath(this.extensionUri, 'media'),
					vscode.Uri.joinPath(this.extensionUri, 'icons'),
				],
			},
		);
		panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'icon.png');
		panel.webview.html = this.buildHtml(panel.webview);
		this.editorPanel = panel;

		const panelMsgSub = panel.webview.onDidReceiveMessage((msg: unknown) => {
			if (!isWebviewIncomingMessage(msg)) {
				return;
			}
			void this.handleMessage(msg).catch(err => {
				this.outputChannel.appendLine(`[AgentPanel] Unhandled editor tab message error: ${err instanceof Error ? err.message : String(err)}`);
			});
		});
		const panelDisposeSub = panel.onDidDispose(() => {
			panelMsgSub.dispose();
			panelDisposeSub.dispose();
			this.editorPanel = undefined;
			if (this.isFocusMode) {
				this.isFocusMode = false;
				this.postState();
			}
		});
		await this.refreshChangedFiles();
		this.postState();
	}

	private focusModeToggleHandler: (() => Promise<boolean>) | undefined;
	private stateChangeListener: (() => void) | undefined;
	private streamEventListener: ((payload: Record<string, unknown>) => void) | undefined;
	private focusModeOpenCheck: (() => boolean) | undefined;

	setFocusModeHooks(
		onToggle: () => Promise<boolean>,
		onStateChange: () => void,
		onStreamEvent?: (payload: Record<string, unknown>) => void,
		isFocusModeOpen?: () => boolean,
	): void {
		this.focusModeToggleHandler = onToggle;
		this.stateChangeListener = onStateChange;
		this.streamEventListener = onStreamEvent;
		this.focusModeOpenCheck = isFocusModeOpen;
	}

	/**
	 * Focuses the active chat surface without reopening the right Secondary Side Bar
	 * when 3-pane Agent Focus Mode is already open.
	 */
	private async focusChatSurface(): Promise<void> {
		if (this.focusModeOpenCheck?.()) {
			return;
		}
		if (this.editorPanel) {
			this.editorPanel.reveal(vscode.ViewColumn.Active);
			return;
		}
		await vscode.commands.executeCommand(`${TarotAgentPanelProvider.viewId}.focus`);
	}

	/** All session IDs currently streaming an agent turn (`M6.21` + `M6.31` cross-window) — zero, one, or several. */
	getRunningSessionIds(): readonly string[] {
		const ids = new Set<string>(this.runningSessions.keys());
		for (const remoteId of this.sessionStore.getRemoteRunningSessionIds()) {
			ids.add(remoteId);
		}
		return [...ids];
	}

	isSessionRunning(sessionId: string): boolean {
		return this.runningSessions.has(sessionId) || this.sessionStore.isRunningRemotely(sessionId);
	}

	getMode(): AgentMode {
		return this.mode;
	}

	getAutonomy(): AutonomyMode {
		return this.autonomy;
	}

	setAutonomy(autonomy: AutonomyMode): void {
		this.autonomy = autonomy;
		const session = this.sessionStore.getActiveSession(this.runtimeManager.getActiveAgentId(), this.mode, this.autonomy);
		session.autonomy = autonomy;
		this.postState();
	}

	createNewSession(mode?: AgentMode): void {
		const nextMode = mode ?? this.mode;
		this.mode = nextMode;
		this.attachments = [];
		this.sessionStore.createSession(this.runtimeManager.getActiveAgentId(), nextMode, this.autonomy);
		this.postState();
	}

	async openSessionById(sessionId: string): Promise<void> {
		let found = this.sessionStore.selectSession(sessionId);
		if (!found && vscode.workspace.isTrusted) {
			const persisted = await this.sessionStore.listPersistedSessions();
			const target = persisted.find(s => s.id === sessionId);
			if (target) {
				found = this.sessionStore.openPersistedSession(target);
			}
		}
		if (found) {
			this.mode = found.mode;
			this.autonomy = found.autonomy;
			this.resetActiveProfileForMode(found.mode);
			await this.runtimeManager.setActiveAgent(found.activeAgentId);
			this.postState();
		}
	}

	/**
	 * Toast shown when a session that was **not** the one currently in view finishes a turn
	 * (or ends up needing file-write approval) while running concurrently in the background
	 * (`M6.21`). Fire-and-forget by design — never blocks the caller's `finally` block.
	 */
	private notifyBackgroundSessionFinished(sessionId: string, title: string, hadError: boolean, needsApproval: boolean): void {
		const label = title || sessionId;
		const openLabel = vscode.l10n.t('Open');
		const message = hadError
			? vscode.l10n.t('Background session "{0}" finished with an error.', label)
			: needsApproval
				? vscode.l10n.t('Background session "{0}" needs your approval.', label)
				: vscode.l10n.t('Background session "{0}" finished.', label);
		const result = hadError
			? vscode.window.showWarningMessage(message, openLabel)
			: vscode.window.showInformationMessage(message, openLabel);
		void result.then(choice => {
			if (choice === openLabel) {
				void this.openSessionById(sessionId);
			}
		});
	}

	async pickContextFromUi(): Promise<void> {
		const picked = await resolveContextProvider('file');
		if (picked) {
			this.addAttachment(picked);
		}
	}

	async openChangedFileDiff(relativePath: string): Promise<void> {
		if (this.reviewSessionService?.hasPendingFile(relativePath)) {
			await this.reviewSessionService.openFile(relativePath);
			return;
		}
		const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!cwd) {
			return;
		}
		const file = this.changedFiles.find(f => f.relativePath === relativePath);
		await this.gitReviewService.openFileDiff(cwd, relativePath, file?.status ?? 'M');
	}

	async toggleAgentFocusMode(): Promise<void> {
		if (this.focusModeToggleHandler) {
			this.isFocusMode = await this.focusModeToggleHandler();
			this.postState();
			return;
		}
		this.isFocusMode = !this.isFocusMode;
		if (this.isFocusMode) {
			await this.openInEditorTab();
			await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar');
		} else {
			if (this.editorPanel) {
				this.editorPanel.dispose();
				this.editorPanel = undefined;
			}
			await vscode.commands.executeCommand(`${TarotAgentPanelProvider.viewId}.focus`);
		}
		this.postState();
	}

	private resolveSessionCwd(session: { readonly worktreePath?: string; readonly repoRoot?: string }): string | undefined {
		return session.worktreePath ?? session.repoRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
	}

	/** Attaches a context chip from an external surface (e.g. Live Browser Preview `M6.15`) and focuses the Agent Panel. */
	async attachExternalContext(attachment: AttachedContext): Promise<void> {
		this.attachments.push(attachment);
		this.postState();
		await this.focusChatSurface();
	}

	/**
	 * Interactive `/rewind` flow (`M6.8`): lets the user pick any prior turn in the active
	 * session (or jump directly via `/rewind <turn#>`) and choose between **Fork Conversation**
	 * (new session without touching files) or **Restore Checkpoint + Rewind** (revert files and
	 * truncate conversation to before that turn).
	 */
	async rewindActiveSession(turnArg?: string): Promise<void> {
		const activeAgent = await this.runtimeManager.getActiveAgentId();
		const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
		if (this.runningSessions.has(session.id)) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Cannot rewind while the agent is still running in this session. Stop the current turn first.'));
			return;
		}
		const turns = buildRewindTurns(session.messages);
		if (turns.length === 0) {
			void vscode.window.showInformationMessage(vscode.l10n.t('No previous turns available to rewind in this session.'));
			return;
		}

		let selectedTurn: RewindTurn | undefined = parseRewindTurnArg(turnArg, turns);
		if (!selectedTurn) {
			const pickItems = turns.map(turn => {
				const statusBadge = turn.checkpointId
					? vscode.l10n.t('$(archive) Checkpoint available')
					: vscode.l10n.t('$(comment) Conversation only');
				const detailParts = [turn.formattedTime];
				if (turn.changedFilesCount > 0) {
					detailParts.push(vscode.l10n.t('{0} file(s) changed', turn.changedFilesCount));
				}
				if (turn.assistantPreview) {
					detailParts.push(turn.assistantPreview);
				}
				return {
					label: vscode.l10n.t('$(history) Turn {0}: {1}', turn.turnNumber, turn.summary),
					description: statusBadge,
					detail: detailParts.join(' · '),
					turn,
				};
			});
			const picked = await vscode.window.showQuickPick(pickItems, {
				title: vscode.l10n.t('Tarot IDE — Rewind Session'),
				placeHolder: vscode.l10n.t('Select a turn to rewind or fork from'),
				matchOnDescription: true,
				matchOnDetail: true,
			});
			if (!picked) {
				return;
			}
			selectedTurn = picked.turn;
		}

		const cwd = this.resolveSessionCwd(session);
		const choices = buildRewindActionChoices(selectedTurn, Boolean(cwd));
		const actionItems = choices.map(choice => choice.kind === 'restore'
			? {
				label: vscode.l10n.t('$(discard) Restore Checkpoint + Rewind'),
				description: vscode.l10n.t('Revert workspace files and truncate conversation to before Turn {0}', selectedTurn.turnNumber),
				action: 'restore' as const,
			}
			: {
				label: vscode.l10n.t('$(repo-forked) Fork Conversation'),
				description: vscode.l10n.t('Start a new session from Turn {0} without touching files', selectedTurn.turnNumber),
				action: 'fork' as const,
			},
		);

		const actionPick = await vscode.window.showQuickPick(actionItems, {
			title: vscode.l10n.t('Tarot IDE — Turn {0} ({1})', selectedTurn.turnNumber, selectedTurn.formattedTime),
			placeHolder: vscode.l10n.t('Choose rewind action'),
		});
		if (!actionPick) {
			return;
		}

		if (actionPick.action === 'fork') {
			await this.sessionStore.forkSession(session, selectedTurn.forkUpToMessageId);
			this.attachments = [];
			this.postState();
			void vscode.window.showInformationMessage(vscode.l10n.t('Forked session from Turn {0}.', selectedTurn.turnNumber));
			return;
		}

		if (selectedTurn.checkpointId && cwd) {
			const restored = await this.checkpointService.restoreCheckpoint(cwd, session.id, selectedTurn.checkpointId);
			if (restored) {
				await this.sessionStore.truncateBeforeCheckpoint(session, selectedTurn.checkpointId);
				if (this.reviewSessionService?.getActiveSessionInfo()?.sessionId === session.id) {
					await this.reviewSessionService.markResolvedExternally();
				}
				await this.refreshChangedFiles();
				this.postState();
				void vscode.window.showInformationMessage(vscode.l10n.t('Rewound session and restored files to before Turn {0}.', selectedTurn.turnNumber));
			}
		}
	}

	async attachSelectionAndFocus(newSession = false): Promise<void> {
		if (newSession) {
			this.attachments = [];
			this.sessionStore.createSession(this.runtimeManager.getActiveAgentId(), this.mode, this.autonomy);
		}
		const editor = vscode.window.activeTextEditor;
		if (editor) {
			const fsPath = editor.document.uri.fsPath;
			const relPath = vscode.workspace.asRelativePath(editor.document.uri, false);
			if (!editor.selection.isEmpty) {
				const startLine = editor.selection.start.line + 1;
				const endLine = editor.selection.end.line + 1;
				const selectionText = editor.document.getText(editor.selection);
				this.addAttachment({
					kind: 'file',
					label: `${relPath}:${startLine}-${endLine}`,
					path: fsPath,
					selection: selectionText,
				});
			} else {
				this.addAttachment({
					kind: 'file',
					label: relPath,
					path: fsPath,
					content: editor.document.getText().slice(0, 12_000),
				});
			}
		}
		this.postState();
		await this.focusChatSurface();
		this.postMessage({ type: 'focusInput' });
	}

	async runQuickEditorAction(kind: 'fixGrammar' | 'writeComments' | 'optimize'): Promise<void> {
		await this.attachSelectionAndFocus(false);
		const prompts: Record<'fixGrammar' | 'writeComments' | 'optimize', { prompt: string; display: string }> = {
			fixGrammar: {
				prompt: 'Corrija gramática, ortografia e clareza no trecho/arquivo anexado preservando o significado e o formato original.',
				display: vscode.l10n.t('✦ Ask Tarot: Fix Grammar / Spelling'),
			},
			writeComments: {
				prompt: 'Adicione comentários técnicos concisos e úteis (JSDoc/docstrings apenas onde agregam clareza) ao código anexado, sem alterar o comportamento.',
				display: vscode.l10n.t('✦ Ask Tarot: Write Comments'),
			},
			optimize: {
				prompt: 'Analise e otimize o código anexado buscando melhor legibilidade, complexidade e segurança sem quebrar contratos existentes.',
				display: vscode.l10n.t('✦ Ask Tarot: Optimize Selection'),
			},
		};
		await this.runPrompt(prompts[kind].prompt, { displayPrompt: prompts[kind].display });
	}

	async openSessionHistory(): Promise<void> {
		if (!vscode.workspace.isTrusted) {
			vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before browsing saved session history.'));
			return;
		}
		const persisted = await this.sessionStore.listPersistedSessions();
		if (persisted.length === 0) {
			vscode.window.showInformationMessage(vscode.l10n.t('No saved sessions found in .tarot/sessions/.'));
			return;
		}
		const picked = await vscode.window.showQuickPick(
			persisted.map(s => ({
				label: s.title || s.id,
				description: `${s.activeAgentId} · ${s.mode} · ${s.messages.length} msgs`,
				detail: `${s.id} · ${new Date(s.updatedAt).toLocaleString()}`,
				session: s,
			})),
			{
				title: vscode.l10n.t('Tarot Session History (.tarot/sessions/)'),
				placeHolder: vscode.l10n.t('Search sessions by title, agent or mode...'),
				matchOnDescription: true,
				matchOnDetail: true,
			},
		);
		if (!picked) {
			return;
		}
		const openLabel = vscode.l10n.t('Open Session');
		const deleteLabel = vscode.l10n.t('Delete');
		const action = await vscode.window.showQuickPick(
			[
				{ label: openLabel, action: 'open' as const },
				{ label: deleteLabel, action: 'delete' as const },
			],
			{ title: picked.session.title || picked.session.id },
		);
		if (!action) {
			return;
		}
		if (action.action === 'delete') {
			await this.sessionStore.deletePersistedSession(picked.session.id);
			if (this.sessionStore.listSessions().some(s => s.id === picked.session.id)) {
				this.sessionStore.closeSession(picked.session.id, this.runtimeManager.getActiveAgentId());
			}
			this.postState();
			vscode.window.showInformationMessage(vscode.l10n.t('Deleted session "{0}".', picked.session.title));
			return;
		}
		const opened = this.sessionStore.openPersistedSession(picked.session);
		this.mode = opened.mode;
		this.autonomy = opened.autonomy;
		this.postState();
		await this.focusChatSurface();
	}

	async exportActiveSession(): Promise<void> {
		const session = this.sessionStore.getActiveSession(this.runtimeManager.getActiveAgentId(), this.mode, this.autonomy);
		const fmt = await vscode.window.showQuickPick(
			[
				{ label: vscode.l10n.t('Portable Archive (.zip)'), description: vscode.l10n.t('Transcript, JSON bundle, diffs and attachments'), format: 'zip' as const },
				{ label: vscode.l10n.t('Markdown (.md)'), format: 'md' as const },
				{ label: vscode.l10n.t('Structured Bundle (session.json + messages.jsonl)'), format: 'jsonl' as const },
			],
			{ title: vscode.l10n.t('Export Chat Session') },
		);
		if (!fmt) {
			return;
		}
		if (fmt.format === 'zip') {
			await this.exportActiveSessionAsZip();
			return;
		}
		if (fmt.format === 'md') {
			const uri = await vscode.window.showSaveDialog({
				defaultUri: vscode.Uri.file(`${session.id}.md`),
				filters: { Markdown: ['md'] },
			});
			if (!uri) {
				return;
			}
			await fs.writeFile(uri.fsPath, formatSessionExportMarkdown(session), 'utf8');
			vscode.window.showInformationMessage(vscode.l10n.t('Exported session to {0}.', path.basename(uri.fsPath)));
			return;
		}
		const folders = await vscode.window.showOpenDialog({
			canSelectFiles: false,
			canSelectFolders: true,
			canSelectMany: false,
			openLabel: vscode.l10n.t('Export Bundle Into Folder'),
		});
		if (!folders?.[0]) {
			return;
		}
		const outDir = path.join(folders[0].fsPath, session.id);
		await fs.mkdir(outDir, { recursive: true });
		const bundle = formatSessionExportBundle(session);
		await fs.writeFile(path.join(outDir, 'session.json'), bundle.sessionJson, 'utf8');
		await fs.writeFile(path.join(outDir, 'messages.jsonl'), bundle.messagesJsonl, 'utf8');
		vscode.window.showInformationMessage(vscode.l10n.t('Exported session.json and messages.jsonl to {0}.', outDir));
	}

	async exportActiveSessionAsZip(): Promise<void> {
		const session = this.sessionStore.getActiveSession(this.runtimeManager.getActiveAgentId(), this.mode, this.autonomy);
		const uri = await vscode.window.showSaveDialog({
			defaultUri: vscode.Uri.file(`${session.id}.zip`),
			filters: { 'ZIP Archive': ['zip'] },
		});
		if (!uri) {
			return;
		}
		const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		const binaryAttachments: SessionZipBinaryAttachment[] = [];
		if (cwd) {
			const seenPaths = new Set<string>();
			for (const msg of session.messages) {
				for (const att of msg.attachments ?? []) {
					if (!att.path || seenPaths.has(att.path)) {
						continue;
					}
					if (!isPathInsideRoot(att.path, cwd)) {
						continue;
					}
					seenPaths.add(att.path);
					try {
						const stat = await fs.stat(att.path);
						if (stat.isFile() && stat.size <= 5 * 1024 * 1024) {
							binaryAttachments.push({
								fileName: path.basename(att.path),
								data: await fs.readFile(att.path),
							});
						}
					} catch {
						// Best-effort attachment inclusion
					}
				}
			}
		}
		const zipBuffer = await createSessionZipBufferAsync(session, { binaryAttachments });
		await fs.writeFile(uri.fsPath, zipBuffer);
		vscode.window.showInformationMessage(vscode.l10n.t('Exported portable session archive to {0}.', path.basename(uri.fsPath)));
	}

	async compactActiveSession(
		interactive = false,
		guidance?: string,
		trigger?: 'auto-threshold' | 'auto-idle' | 'manual',
	): Promise<boolean> {
		const session = this.sessionStore.getActiveSession(this.runtimeManager.getActiveAgentId(), this.mode, this.autonomy);
		const cfg = vscode.workspace.getConfiguration('tarot.compaction');
		const excludeMessages = cfg.get<number>('excludeMessages', 4);
		if (session.messages.length <= excludeMessages + 1) {
			if (interactive) {
				vscode.window.showInformationMessage(vscode.l10n.t('Session is too short to compact (keeping the last {0} messages).', excludeMessages));
			}
			return false;
		}

		const trimmedGuidance = guidance?.trim() || undefined;
		if (interactive) {
			const compactLabel = vscode.l10n.t('Compact Now');
			const exportFirstLabel = vscode.l10n.t('Export Chat First');
			const promptMsg = trimmedGuidance
				? vscode.l10n.t('Compaction summarizes earlier messages with Guided Focus ("{0}") and cannot be undone. Export the chat first?', trimmedGuidance)
				: vscode.l10n.t('Compaction summarizes earlier messages and cannot be undone. Export the chat first?');
			const choice = await vscode.window.showWarningMessage(
				promptMsg,
				{ modal: true },
				compactLabel,
				exportFirstLabel,
			);
			if (!choice) {
				return false;
			}
			if (choice === exportFirstLabel) {
				await this.exportActiveSession();
			}
		}

		const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
		const hooks = vscode.workspace.isTrusted ? await this.hookEngine.discover(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath, true) : [];
		if (hooks.length > 0) {
			const pre = await runHooksForTrigger(hooks, 'PreCompaction', { cwd, session_id: session.id }, { runCommand: this.runGatedHookCommand });
			this.logHookWarnings(pre.warnings);
			if (pre.blocked) {
				vscode.window.showWarningMessage(vscode.l10n.t('Compaction cancelled by hook "{0}": {1}', pre.blockedBy?.name ?? '?', pre.blockReason ?? ''));
				return false;
			}
		}

		let postContext: string | undefined;
		if (hooks.length > 0) {
			const post = await runHooksForTrigger(hooks, 'PostCompaction', { cwd, session_id: session.id }, { runCommand: this.runGatedHookCommand });
			this.logHookWarnings(post.warnings);
			if (post.contextAppend.length > 0) {
				postContext = post.contextAppend.join('\n\n');
			}
		}

		const effectiveTrigger = trigger ?? (interactive ? 'manual' : 'auto-threshold');
		const result = compactConversationMessages(session.messages, {
			excludeMessages,
			postCompactionContext: postContext,
			guidance: trimmedGuidance,
			trigger: effectiveTrigger,
		});
		if (!result.compacted) {
			return false;
		}
		session.messages = result.messages;
		await this.sessionStore.saveSession(session);
		this.postState();
		this.outputChannel.appendLine(`[Compaction] Compacted ${result.removedCount} message(s) in ${session.id}${trimmedGuidance ? ` (Guided Focus: ${trimmedGuidance})` : ''}.`);
		if (interactive) {
			vscode.window.showInformationMessage(
				trimmedGuidance
					? vscode.l10n.t('Compacted {0} earlier message(s) with Guided Focus. Preserved: {1}', result.removedCount, result.preservedItems.join(', '))
					: vscode.l10n.t('Compacted {0} earlier message(s). Preserved: {1}', result.removedCount, result.preservedItems.join(', ')),
			);
		}
		return true;
	}

	async runPrePrReview(): Promise<void> {
		const activeAgent = this.runtimeManager.getActiveAgentId();
		const available = this.runtimeManager.getStatuses().filter(s => s.available);
		const reviewer = available.find(s => s.id !== activeAgent) ?? available[0];
		if (reviewer && reviewer.id !== activeAgent) {
			await this.runtimeManager.setActiveAgent(reviewer.id);
		}
		const diffAtt = await resolveContextProvider('gitDiff');
		const probAtt = await resolveContextProvider('problems');
		if (diffAtt) {
			this.addAttachment(diffAtt);
		}
		if (probAtt) {
			this.addAttachment(probAtt);
		}
		await this.focusChatSurface();
		await this.runPrompt(
			'Faça uma revisão Pre-PR completa das alterações atuais (#Git Diff) e diagnósticos (#Problems). Avalie corretude, riscos de segurança, cobertura de testes e aderência à Spec ativa, e entregue ao final um Evidence Summary estruturado (o que foi verificado, o que passou e eventuais bloqueios).',
			{ displayPrompt: vscode.l10n.t('🔍 Pre-PR Review ({0})', reviewer?.displayName ?? activeAgent) },
		);
	}

	/**
	 * Bugbot-style PR Review Agent (`M6.24`): reviews either the local uncommitted diff
	 * (`gitReviewService.buildLocalReviewContext` — reuses the same `diffHunkEngine.ts`, M6.1,
	 * hunks Inline Diff Review already computes) or a remote GitHub PR (`gh pr diff`, only after
	 * explicit confirmation), and posts a structured findings card into the active chat session.
	 */
	async runPrReview(): Promise<void> {
		if (!vscode.workspace.isTrusted) {
			vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before running the PR Review Agent.'));
			return;
		}
		const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!cwd) {
			return;
		}

		const sourcePick = await vscode.window.showQuickPick(
			[
				{ label: vscode.l10n.t('$(diff) Local Uncommitted Changes'), reviewSource: 'local' as const },
				{ label: vscode.l10n.t('$(github) GitHub Pull Request Number...'), reviewSource: 'remote' as const },
			],
			{ title: vscode.l10n.t('Tarot — PR Review Agent (M6.24)') },
		);
		if (!sourcePick) {
			return;
		}

		let diffText = '';
		let localFiles: ReviewFileHunkContext[] = [];
		let prNumber: number | undefined;

		if (sourcePick.reviewSource === 'local') {
			const changedFiles = await this.gitReviewService.getChangedFiles(cwd);
			if (changedFiles.length === 0) {
				vscode.window.showInformationMessage(vscode.l10n.t('No local changes to review.'));
				return;
			}
			localFiles = await this.gitReviewService.buildLocalReviewContext(cwd, changedFiles);
			diffText = formatLocalReviewDiffText(localFiles) || await this.gitReviewService.getFullDiffText(cwd);
		} else {
			const input = await vscode.window.showInputBox({
				title: vscode.l10n.t('PR Review Agent — PR Number'),
				prompt: vscode.l10n.t('Enter the GitHub PR number to review (requires the gh CLI)'),
				validateInput: v => /^\d+$/.test(v.trim()) ? null : vscode.l10n.t('Enter a numeric PR number.'),
			});
			if (!input?.trim()) {
				return;
			}
			prNumber = Number.parseInt(input.trim(), 10);
			const runLabel = vscode.l10n.t('Run gh pr diff');
			const confirm = await vscode.window.showWarningMessage(
				vscode.l10n.t('Allow Tarot to run "gh pr diff {0}" to fetch this PR\'s diff?', prNumber),
				{ modal: true },
				runLabel,
			);
			if (confirm !== runLabel) {
				return;
			}
			const remoteDiff = await this.gitReviewService.getRemotePrDiffText(cwd, prNumber);
			if (!remoteDiff) {
				vscode.window.showErrorMessage(vscode.l10n.t('Could not fetch the diff for PR #{0} (is the gh CLI installed and authenticated?).', prNumber));
				return;
			}
			diffText = remoteDiff;
		}

		if (!diffText.trim()) {
			vscode.window.showInformationMessage(vscode.l10n.t('No diff content to review.'));
			return;
		}

		const activeAgent = this.runtimeManager.getActiveAgentId();
		const adapter = this.runtimeManager.getAdapter(activeAgent);
		if (!adapter) {
			vscode.window.showWarningMessage(vscode.l10n.t('No local agent CLI available (claude, agy, codex).'));
			return;
		}

		const source: PrReviewSource = sourcePick.reviewSource === 'remote' ? { kind: 'remote', prNumber } : { kind: 'local' };
		const prompt = buildPrReviewPrompt(diffText, source);
		let collected = '';

		await vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('Tarot — PR Review Agent reviewing...'), cancellable: true },
			async (_progress, token) => {
				await adapter.run(
					{ prompt, mode: 'plan', autonomy: 'supervised', cwd, timeoutMs: getTarotConfig().timeoutMs },
					event => {
						if (event.type === 'text' && event.content) {
							collected += event.content;
						}
					},
					token,
				);
			},
		);

		let findings = parseAgentFindingsResponse(collected);
		if (source.kind === 'local') {
			findings = filterFindingsAgainstLocalHunks(findings, localFiles);
		}

		const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
		await this.sessionStore.appendMessage(session, {
			role: 'assistant',
			agentId: activeAgent,
			mode: this.mode,
			content: formatPrReviewReportMarkdown(findings, source),
			prReview: { source: source.kind, prNumber: source.prNumber, findings },
		});
		this.postState();
		await this.focusChatSurface();
	}

	/**
	 * `✦ Autofix` (`M6.24`): opens a **new** session for a single PR review finding and runs it
	 * concurrently in the background (`M6.21` — no longer blocks or is blocked by whatever else
	 * is running); the fix lands through the normal Diff Review pipeline (`M6.1`) automatically,
	 * same as any other turn that writes files.
	 */
	async runPrAutofix(messageId: string, findingId: string): Promise<void> {
		if (!vscode.workspace.isTrusted) {
			vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before running Autofix.'));
			return;
		}
		const originSession = this.sessionStore.listSessions().find(s => s.messages.some(m => m.id === messageId));
		const msg = originSession?.messages.find(m => m.id === messageId);
		const finding: PrReviewFinding | undefined = msg?.prReview?.findings.find(f => f.id === findingId);
		if (!finding || !originSession) {
			return;
		}

		finding.autofixStatus = 'running';
		this.postState();

		const activeAgent = this.runtimeManager.getActiveAgentId();
		const bgSession = this.sessionStore.createSession(activeAgent, 'vibe', this.autonomy);
		bgSession.title = vscode.l10n.t('Autofix: {0}', finding.summary.slice(0, 60));
		this.mode = 'vibe';
		this.postState();

		const prompt = buildAutofixPrompt(finding);
		const succeeded = await this.runPrompt(prompt, { displayPrompt: vscode.l10n.t('✦ Autofix: {0}', finding.summary) });
		finding.autofixStatus = succeeded ? 'applied' : 'failed';
		await this.sessionStore.saveSession(originSession);
		this.postState();
	}

	/**
	 * Background Agent via External Trigger (`M6.25`): opens a **new**, visible session scoped
	 * to an already-created isolated worktree (never the real workspace directory — the caller in
	 * `extension.ts` is responsible for creating that worktree and never calls this without one)
	 * and runs concurrently (`M6.21`) alongside whatever else is active. Returns the last
	 * assistant message's text so the caller can build a reviewable publish preview — this method
	 * never posts, pushes, or publishes anything itself.
	 */
	async runExternalTriggerSession(prompt: string, execCwd: string, displayTitle: string): Promise<{ sessionId: string; succeeded: boolean; responseText: string }> {
		const activeAgent = this.runtimeManager.getActiveAgentId();
		const bgSession = this.sessionStore.createSession(activeAgent, 'vibe', this.autonomy);
		bgSession.title = displayTitle;
		this.mode = 'vibe';
		this.postState();

		const succeeded = await this.runPrompt(prompt, { execCwd, displayPrompt: displayTitle });
		const lastAssistant = [...bgSession.messages].reverse().find(m => m.role === 'assistant');
		return { sessionId: bgSession.id, succeeded, responseText: lastAssistant?.content ?? '' };
	}

	async refreshChangedFiles(): Promise<void> {
		const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!cwd) {
			this.changedFiles = [];
			this.postState();
			return;
		}
		const gitFiles = await this.gitReviewService.getChangedFiles(cwd);
		const pendingStats = this.reviewSessionService?.hasPendingReview()
			? await this.reviewSessionService.getPendingChangedFileStats()
			: [];
		if (pendingStats.length > 0) {
			const byPath = new Map<string, ChangedFileInfo>();
			for (const p of pendingStats) {
				byPath.set(p.relativePath, p);
			}
			for (const g of gitFiles) {
				if (!byPath.has(g.relativePath)) {
					byPath.set(g.relativePath, g);
				}
			}
			this.changedFiles = Array.from(byPath.values());
		} else {
			this.changedFiles = gitFiles;
		}
		this.postState();
	}

	async introduceSpecInPanel(specDir: string, slug: string, creationKind: SpecCreationKind): Promise<void> {
		const activeAgent = this.runtimeManager.getActiveAgentId();
		const session = this.sessionStore.createSession(activeAgent, 'spec', this.autonomy);
		session.title = vscode.l10n.t('Spec: {0}', slug);
		this.mode = 'spec';

		const targetPhase: 'requirements' | 'design' = creationKind === 'feature-design-first' ? 'requirements' : 'design';
		const label = creationKind === 'feature-design-first'
			? vscode.l10n.t('Approve Design & Generate Requirements (EARS)')
			: creationKind === 'bugfix'
				? vscode.l10n.t('Approve Bugfix (EARS) & Generate Root Cause Design')
				: vscode.l10n.t('Approve Requirements (EARS) & Generate Design');

		await this.sessionStore.appendMessage(session, {
			role: 'assistant',
			agentId: activeAgent,
			mode: 'spec',
			content: vscode.l10n.t(
				'Spec **{0}** ({1}) created in `.tarot/specs/{0}/`. Review the file opened in the editor and click below when you are ready to advance to the next phase.',
				slug,
				creationKind,
			),
			approvalGate: {
				specDir,
				specSlug: slug,
				targetPhase,
				label,
				approved: false,
			},
		});

		await this.focusChatSurface();
		this.postState();
	}

	async runAnalyzeRequirements(specDir: string): Promise<void> {
		const spec = await this.specService.loadSpecContext(specDir);
		await this.setMode('spec');
		await this.focusChatSurface();
		await this.runPrompt(this.specService.buildAnalyzeRequirementsPrompt(spec), {
			displayPrompt: vscode.l10n.t('🔍 Analyze Requirements · {0}', spec.slug),
		});
	}

	async runQuickSpec(specDir: string, description: string): Promise<void> {
		const spec = await this.specService.loadSpecContext(specDir);
		const activeAgent = this.runtimeManager.getActiveAgentId();
		const session = this.sessionStore.createSession(activeAgent, 'spec', this.autonomy);
		session.title = vscode.l10n.t('Quick Spec: {0}', spec.slug);
		this.mode = 'spec';
		await this.focusChatSurface();
		this.postState();
		await this.runPrompt(this.specService.buildQuickSpecPrompt(spec, description), {
			displayPrompt: vscode.l10n.t('⚡ Quick Spec ({0}): {1}', spec.slug, description),
		});
	}

	/** Invalidates cached `.tarot/` discovery results (e.g., on Safe Mode transitions, M6.33). */
	invalidateDiscoveryCache(): void {
		this.turnDiscoveryCache.invalidate();
		void this.refreshDynamicCatalogs();
	}

	async runBatchPrompt(prompt: string, displayPrompt: string): Promise<void> {
		await this.focusChatSurface();
		await this.runPrompt(prompt, { displayPrompt });
	}

	/** Posts a workflow run summary/notification entry directly into the active parent chat session (M3.9b). */
	async postWorkflowNotification(title: string, body: string): Promise<void> {
		const activeAgent = this.runtimeManager.getActiveAgentId();
		const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
		await this.sessionStore.appendMessage(session, {
			role: 'assistant',
			agentId: activeAgent,
			mode: this.mode,
			content: `**${title}**\n\n${body}`,
		});
		this.postState();
	}

	async generateSpecFromActiveSession(): Promise<void> {
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!root) {
			vscode.window.showWarningMessage(vscode.l10n.t('Open a folder/workspace to generate a Spec.'));
			return;
		}
		const activeAgent = this.runtimeManager.getActiveAgentId();
		const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
		const confirm = await vscode.window.showInformationMessage(
			vscode.l10n.t('Start a new Spec session reusing the current conversation context?'),
			{ modal: false },
			vscode.l10n.t('Generate Spec'),
		);
		if (!confirm) {
			return;
		}
		const rawSlug = await vscode.window.showInputBox({
			title: vscode.l10n.t('Generate Spec from Session'),
			prompt: vscode.l10n.t('Slug for the new Spec under .tarot/specs/'),
			placeHolder: 'feature-from-chat',
			validateInput: v => (/^[a-z0-9][a-z0-9-_]*$/i.test(v.trim()) ? null : vscode.l10n.t('Use only letters, numbers, hyphens, and underscores.')),
		});
		if (!rawSlug) {
			return;
		}
		const slug = rawSlug.trim().toLowerCase();
		const transcript = session.messages
			.slice(-8)
			.map(m => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.slice(0, 1200)}`)
			.join('\n\n') || vscode.l10n.t('(New session)');
		const { entryFilePath } = await this.specService.createSpec(root, slug, 'feature-requirements-first');
		const doc = await vscode.workspace.openTextDocument(entryFilePath);
		await vscode.window.showTextDocument(doc, { preview: false });

		const specSession = this.sessionStore.createSession(activeAgent, 'spec', this.autonomy);
		specSession.title = vscode.l10n.t('Spec: {0}', slug);
		this.mode = 'spec';
		await this.focusChatSurface();
		this.postState();
		await this.runPrompt(this.specService.buildGenerateSpecFromChatPrompt(slug, transcript), {
			displayPrompt: vscode.l10n.t('📋 Generate Spec: {0}', slug),
		});
	}

	async runSpecTask(specDir: string, lineIndex: number, overrideAgentId?: AgentId): Promise<void> {
		if (overrideAgentId) {
			await this.runtimeManager.setActiveAgent(overrideAgentId);
		}
		const spec = await this.specService.loadSpecContext(specDir);
		const task = spec.taskSummary.tasks.find(t => t.lineIndex === lineIndex);
		if (!task) {
			vscode.window.showWarningMessage(vscode.l10n.t('Task not found in tasks.md.'));
			return;
		}
		await this.runSpecTaskInternal(specDir, task);
	}

	/**
	 * Runs **Run all Tasks** (`M6.16`): groups incomplete, mandatory (unless `includeOptional`)
	 * tasks into dependency-ordered waves (`taskGraph`/`taskRunner`) and executes independent
	 * tasks within each wave either concurrently in isolated Git worktrees (`concurrency > 1`)
	 * or sequentially in the interactive Agent Panel (`concurrency === 1`).
	 */
	async runAllSpecTasks(specDir: string, includeOptional: boolean, concurrency = 1): Promise<void> {
		const spec = await this.specService.loadSpecContext(specDir);
		const pending = spec.taskSummary.tasks.filter(t => !t.completed && (includeOptional || !t.optional));
		if (pending.length === 0) {
			vscode.window.showInformationMessage(vscode.l10n.t('No pending tasks to run in {0}.', spec.slug));
			return;
		}

		const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
		let effectiveConcurrency = Math.max(1, concurrency);
		if (effectiveConcurrency > 1 && !(await this.canUseIsolatedWorktree(cwd))) {
			vscode.window.showInformationMessage(
				vscode.l10n.t('Parallel worktree waves require a clean Git repository; falling back to sequential execution.'),
			);
			effectiveConcurrency = 1;
		}

		// Serialize tasks.md checkbox updates across parallel workers in the same wave.
		let tasksFileMutex = Promise.resolve();
		const runSerializedTaskWrite = async <T>(fn: () => Promise<T>): Promise<T> => {
			let release!: () => void;
			const prev = tasksFileMutex;
			tasksFileMutex = new Promise<void>(resolve => { release = resolve; });
			await prev;
			try {
				return await fn();
			} finally {
				release();
			}
		};

		await vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('Tarot — Run all Tasks ({0})', spec.slug), cancellable: true },
			async (progress, token) => {
				let completedCount = 0;
				const summary = await runTaskWaves(
					pending,
					async (task, ctx): Promise<boolean | TaskExecutionOutcome> => {
						if (token.isCancellationRequested) {
							return { ok: false, error: 'Cancelled' };
						}
						if (!ctx.parallel) {
							progress.report({ message: vscode.l10n.t('Wave {0}/{1} · Task #{2}: {3}', ctx.waveIndex, ctx.totalWaves, task.index, task.title) });
							const ok = await this.runSpecTaskInternal(specDir, task);
							completedCount++;
							return { ok };
						}
						progress.report({ message: vscode.l10n.t('Wave {0}/{1} (parallel) · Running #{2} ({3}/{4})', ctx.waveIndex, ctx.totalWaves, task.index, completedCount, pending.length) });
						const outcome = await this.runParallelSpecTaskInWorktree(specDir, cwd, task, token, runSerializedTaskWrite);
						completedCount++;
						return outcome;
					},
					{
						includeOptional,
						concurrency: effectiveConcurrency,
						onWaveStart: (waveIdx, totalWaves, waveTasks, parallel) => {
							this.outputChannel.appendLine(
								`[SpecWaves] Starting Wave ${waveIdx}/${totalWaves} (${parallel ? 'parallel worktrees' : 'sequential'}): ${waveTasks.map(t => `#${t.numberLabel || t.index}`).join(', ')}`,
							);
						},
					},
				);

				await this.refreshChangedFiles();
				this.postState();

				const failed = summary.results.filter(r => r.status !== 'succeeded').length;
				if (summary.parallelWavesCount > 0) {
					const reportMd = formatWaveSummaryMarkdown(spec.slug, summary);
					const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: reportMd });
					await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true });
				}
				if (failed > 0) {
					vscode.window.showWarningMessage(vscode.l10n.t('Run all Tasks finished with {0} task(s) failed or skipped (dependency not satisfied).', failed));
				} else {
					vscode.window.showInformationMessage(vscode.l10n.t('Run all Tasks completed ({0} task(s) across {1} wave(s)).', summary.results.length, summary.waveCount));
				}
			},
		);
	}

	/**
	 * Executes a single Spec task concurrently inside an isolated disposable Git worktree
	 * without colliding with other parallel tasks in the same wave (`M6.16`).
	 */
	private async runParallelSpecTaskInWorktree(
		specDir: string,
		cwd: string,
		task: SpecTask,
		token: vscode.CancellationToken,
		runSerializedTaskWrite: <T>(fn: () => Promise<T>) => Promise<T>,
	): Promise<TaskExecutionOutcome> {
		const spec = await this.specService.loadSpecContext(specDir);
		const taskKey = computeTaskCheckpointKey(task);
		const workspaceHooks = vscode.workspace.isTrusted ? await this.hookEngine.discover(cwd, true) : [];

		if (workspaceHooks.length > 0) {
			const pre = await runHooksForTrigger(workspaceHooks, 'PreTaskExecution', { cwd, tool_name: taskKey }, { matchInput: taskKey, runCommand: this.runGatedHookCommand });
			this.logHookWarnings(pre.warnings);
			if (pre.blocked) {
				return { ok: false, error: pre.blockReason ?? 'Blocked by PreTaskExecution hook' };
			}
		}

		const activeAgentId = this.runtimeManager.getActiveAgentId();
		const adapter = this.runtimeManager.getAdapter(activeAgentId);
		if (!adapter) {
			return { ok: false, error: 'No active agent adapter available' };
		}

		const worktree = await this.worktreeManager.createWorktree(cwd, taskKey);
		if (!worktree) {
			return { ok: false, error: 'Failed to create isolated Git worktree' };
		}

		const session = this.sessionStore.createSession(adapter.id, 'spec', this.autonomy, { background: true });
		session.title = `Wave Task #${task.numberLabel || task.index}: ${spec.slug}`;
		const prompt = this.specService.buildTaskExecutionPrompt(spec, task);
		const checkpointId = await this.checkpointService.createCheckpoint(worktree.path, session.id);
		if (checkpointId) {
			await recordTaskCheckpoint(specDir, taskKey, { sessionId: session.id, checkpointId, createdAt: new Date().toISOString() });
		}

		let hadError = false;
		let errorMsg: string | undefined;
		try {
			await adapter.run(
				{
					prompt,
					mode: 'spec',
					autonomy: this.autonomy,
					model: this.selectedModel,
					effort: this.selectedEffort,
					cwd: worktree.path,
					timeoutMs: getTarotConfig().timeoutMs,
				},
				event => {
					if (event.type === 'error' && event.content) {
						hadError = true;
						errorMsg = event.content;
					}
				},
				token,
			);

			if (hadError || token.isCancellationRequested) {
				return { ok: false, checkpointId, worktreeBranch: worktree.branch, error: errorMsg ?? 'Cancelled' };
			}

			const applied = await runSerializedTaskWrite(async () => {
				const okApply = await this.worktreeManager.applyWorktree(cwd, worktree, async relativePath => {
					const decision = await this.permissionsService.evaluate('fs_write', relativePath);
					return decision.effect !== 'deny';
				});
				if (okApply) {
					await markTaskCompletedInFile(path.join(specDir, 'tasks.md'), task.lineIndex);
				}
				return okApply;
			});

			if (applied && workspaceHooks.length > 0) {
				void runHooksForTrigger(workspaceHooks, 'PostTaskExecution', { cwd, tool_name: taskKey }, { matchInput: taskKey, runCommand: this.runGatedHookCommand });
			}
			return { ok: applied, checkpointId, worktreeBranch: worktree.branch, error: applied ? undefined : 'Failed to apply worktree changes' };
		} catch (err) {
			return { ok: false, checkpointId, worktreeBranch: worktree.branch, error: err instanceof Error ? err.message : String(err) };
		} finally {
			await this.worktreeManager.discardWorktree(cwd, worktree).catch(() => undefined);
		}
	}

	async runSyncFiles(specDir: string): Promise<void> {
		const spec = await this.specService.loadSpecContext(specDir);
		await this.setMode('spec');
		await this.focusChatSurface();

		const tasksFilePath = path.join(specDir, 'tasks.md');
		const previousTasksContent = await fs.readFile(tasksFilePath, 'utf8').catch(() => undefined);

		await this.runPrompt(this.specService.buildSyncFilesPrompt(spec), {
			displayPrompt: vscode.l10n.t('↻ Sync Files · {0}', spec.slug),
			onCompleted: async () => {
				if (previousTasksContent !== undefined) {
					const regenerated = await fs.readFile(tasksFilePath, 'utf8').catch(() => undefined);
					if (regenerated !== undefined && regenerated !== previousTasksContent) {
						const merged = mergeTasksMarkdown(previousTasksContent, regenerated);
						if (merged.content !== regenerated) {
							await fs.writeFile(tasksFilePath, merged.content, 'utf8');
						}
					}
				}
				const reloaded = await this.specService.loadSpecContext(specDir);
				if (reloaded.taskSummary.total === 0) {
					return undefined;
				}
				return {
					title: vscode.l10n.t('Synced task list · {0}', reloaded.slug),
					done: reloaded.taskSummary.done,
					total: reloaded.taskSummary.total,
					items: reloaded.taskSummary.tasks.map(t => ({ label: t.title, completed: t.completed })),
				};
			},
		});
	}

	/**
	 * `worktreeManager.createWorktree` starts from `git rev-parse HEAD` — if the main tree has
	 * uncommitted changes, a worktree built from HEAD would silently give the agent a stale,
	 * incomplete view of the code (missing exactly the in-progress edits a Spec task is most
	 * likely to build on). Isolation is skipped rather than risking that; the task then runs
	 * directly against the workspace, exactly as it did before this was wired up.
	 */
	private async canUseIsolatedWorktree(workspaceRoot: string): Promise<boolean> {
		if (!vscode.workspace.isTrusted) {
			return false;
		}
		const gitPath = await resolveBinaryPath('git');
		if (!gitPath) {
			return false;
		}
		const res = await execSimple(gitPath, ['-C', workspaceRoot, 'status', '--porcelain']).catch(() => undefined);
		return res?.exitCode === 0 && res.stdout.trim().length === 0;
	}

	private async runSpecTaskInternal(specDir: string, task: SpecTask): Promise<boolean> {
		const spec = await this.specService.loadSpecContext(specDir);
		const taskKey = computeTaskCheckpointKey(task);
		const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
		const workspaceHooks = vscode.workspace.isTrusted ? await this.hookEngine.discover(cwd, true) : [];

		if (workspaceHooks.length > 0) {
			const pre = await runHooksForTrigger(workspaceHooks, 'PreTaskExecution', { cwd, tool_name: taskKey }, { matchInput: taskKey, runCommand: this.runGatedHookCommand });
			this.logHookWarnings(pre.warnings);
			if (pre.blocked) {
				vscode.window.showWarningMessage(vscode.l10n.t('Hook "{0}" blocked Task #{1}: {2}', pre.blockedBy?.name ?? '?', task.index, pre.blockReason ?? ''));
				return false;
			}
		}

		await this.setMode('spec');
		await this.focusChatSurface();

		const prompt = this.specService.buildTaskExecutionPrompt(spec, task);
		const tasksFilePath = path.join(specDir, 'tasks.md');

		// Isolate the task's edits in a disposable worktree when it's safe to (M3.6.7 shipped
		// `worktreeManager.ts` but nothing ever called it — gap found in code review,
		// 2026-11-22): a failed or cancelled task then never touches the real workspace at all,
		// instead of needing a manual "Restore Checkpoint"; a successful one is merged back
		// atomically via `applyWorktree`. The interactive per-file fs_write "ask" card is skipped
		// for an isolated run — its Revert button depends on the checkpoint the worktree holds,
		// which is gone once discarded — so a hard `deny` rule is instead enforced directly as an
		// apply-time filter below; an `ask` rule has no isolated-run equivalent yet.
		const worktree: TarotWorktree | undefined = await this.canUseIsolatedWorktree(cwd)
			? await this.worktreeManager.createWorktree(cwd, taskKey)
			: undefined;

		const succeeded = await this.runPrompt(prompt, {
			displayPrompt: vscode.l10n.t('▶ Run Task #{0} ({1}): {2}', task.index, spec.slug, task.title),
			execCwd: worktree?.path,
			onCheckpointCreated: async (checkpointId, sessionId) => {
				if (checkpointId) {
					await recordTaskCheckpoint(specDir, taskKey, { sessionId, checkpointId, createdAt: new Date().toISOString() });
				}
			},
			onCompleted: async () => {
				const updated = await markTaskCompletedInFile(tasksFilePath, task.lineIndex);
				return {
					title: vscode.l10n.t('Updated task list · {0}', spec.slug),
					done: updated.done,
					total: updated.total,
					items: updated.tasks.map(t => ({ label: t.title, completed: t.completed })),
				};
			},
		});

		if (worktree) {
			if (succeeded) {
				await this.worktreeManager.applyWorktree(cwd, worktree, async relativePath => {
					const decision = await this.permissionsService.evaluate('fs_write', relativePath);
					if (decision.effect === 'deny') {
						this.outputChannel.appendLine(`[Permissions] fs_write denied, not applied from isolated task worktree: ${relativePath}`);
						return false;
					}
					return true;
				});
			}
			await this.worktreeManager.discardWorktree(cwd, worktree);
			await this.refreshChangedFiles();
		}

		if (workspaceHooks.length > 0) {
			const post = await runHooksForTrigger(workspaceHooks, 'PostTaskExecution', { cwd, tool_name: taskKey }, { matchInput: taskKey, runCommand: this.runGatedHookCommand });
			this.logHookWarnings(post.warnings);
			for (const action of post.agentActions) {
				this.queuedHookPrompts.push(action.prompt);
			}
			await this.drainQueuedHookPrompts();
		}

		return succeeded;
	}

	private async handleMessage(msg: WebviewIncomingMessage): Promise<void> {
		const activeAgent = this.runtimeManager.getActiveAgentId();
		switch (msg.type) {
			case 'ready':
				if (vscode.workspace.isTrusted) {
					await this.sessionStore.hydrateFromDisk();
				}
				await this.refreshChangedFiles();
				await this.refreshAvailableModels();
				await this.refreshDynamicCatalogs();
				this.postState();
				break;
			case 'refreshAgents':
				await this.runtimeManager.refresh();
				await this.refreshAvailableModels();
				this.postState();
				break;
			case 'selectAgent':
				if (msg.agentId) {
					await this.runtimeManager.setActiveAgent(msg.agentId);
					const session = this.sessionStore.getActiveSession(msg.agentId, this.mode, this.autonomy);
					session.activeAgentId = msg.agentId;
					this.selectedModel = 'auto';
					await this.context.globalState.update(SELECTED_MODEL_STATE_KEY, this.selectedModel);
					await this.refreshAvailableModels();
					this.postState();
				}
				break;
			case 'setModel':
				if (typeof msg.model === 'string' && msg.model.trim()) {
					this.selectedModel = msg.model.trim();
					await this.context.globalState.update(SELECTED_MODEL_STATE_KEY, this.selectedModel);
					this.postState();
				}
				break;
			case 'setEffort':
				if (msg.effort && VALID_EFFORTS.includes(msg.effort)) {
					this.selectedEffort = msg.effort;
					await this.context.globalState.update(SELECTED_EFFORT_STATE_KEY, this.selectedEffort);
					this.postState();
				}
				break;
			case 'setMode':
				if (msg.mode === 'vibe' || msg.mode === 'spec' || msg.mode === 'plan') {
					await this.setMode(msg.mode);
				}
				break;
			case 'setAutonomy':
				if (msg.autonomy === 'supervised' || msg.autonomy === 'acceptFileChanges' || msg.autonomy === 'approveForMe') {
					this.autonomy = msg.autonomy;
					const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
					session.autonomy = this.autonomy;
					this.postState();
				}
				break;
			case 'attachActiveFile':
				await this.attachActiveEditor();
				break;
			case 'attachImage':
				if (typeof msg.mimeType === 'string' && typeof msg.base64Data === 'string') {
					await this.attachImagePayload({
						mimeType: msg.mimeType,
						base64Data: msg.base64Data,
						fileName: typeof msg.fileName === 'string' ? msg.fileName : undefined,
					});
				}
				break;
			case 'attachDroppedUris':
				if (Array.isArray(msg.uris) && msg.uris.length > 0) {
					await this.attachDroppedUris(msg.uris.filter((u): u is string => typeof u === 'string'));
				}
				break;
			case 'attachDroppedFile':
				if (typeof msg.fileName === 'string' && typeof msg.content === 'string') {
					this.attachDroppedFile(msg.fileName, msg.content);
				}
				break;
			case 'attachDroppedBinaryFile':
				if (typeof msg.fileName === 'string' && typeof msg.base64Data === 'string') {
					await this.attachDroppedBinaryFile(msg.fileName, typeof msg.mimeType === 'string' ? msg.mimeType : undefined, msg.base64Data);
				}
				break;
			case 'attachDroppedFolder':
				if (typeof msg.folderName === 'string') {
					this.attachDroppedFolder(msg.folderName, typeof msg.listing === 'string' ? msg.listing : '');
				}
				break;
			case 'dismissAutoActiveFile': {
				const snap = this.captureActiveFileSnapshot();
				this.autoContextDismissedForPath = snap?.fsPath;
				this.postState();
				break;
			}
			case 'pickContextProvider':
				if (msg.kind) {
					const resolved = await resolveContextProvider(msg.kind);
					if (resolved) {
						this.addAttachment(resolved);
					}
				}
				break;
			case 'queryMentions': {
				const query = typeof msg.query === 'string' ? msg.query : '';
				const requestId = typeof msg.requestId === 'number' ? msg.requestId : 0;
				const items = await this.queryInlineMentions(query);
				this.postMessage({ type: 'mentionResults', requestId, items });
				break;
			}
			case 'attachMention':
				if (msg.kind && typeof msg.relativePath === 'string') {
					await this.attachInlineMention(msg.kind, msg.relativePath, typeof msg.label === 'string' ? msg.label : undefined);
				}
				break;
			case 'removeAttachment':
				if (typeof msg.index === 'number' && msg.index >= 0 && msg.index < this.attachments.length) {
					this.attachments.splice(msg.index, 1);
					this.postState();
				}
				break;
			case 'newSession':
				this.attachments = [];
				this.sessionStore.createSession(activeAgent, this.mode, this.autonomy);
				this.postState();
				break;
			case 'selectSession':
				if (msg.sessionId) {
					const selected = this.sessionStore.selectSession(msg.sessionId);
					if (selected) {
						this.mode = selected.mode;
						this.autonomy = selected.autonomy;
						this.resetActiveProfileForMode(selected.mode);
						this.postState();
					}
				}
				break;
			case 'closeSession':
				if (msg.sessionId) {
					this.cancelRun(msg.sessionId);
					this.promptQueue.clear(msg.sessionId);
					void this.sessionStore.syncPromptQueue(msg.sessionId, []);
					const next = this.sessionStore.closeSession(msg.sessionId, activeAgent);
					this.mode = next.mode;
					this.autonomy = next.autonomy;
					this.resetActiveProfileForMode(next.mode);
					this.postState();
				}
				break;
			case 'restoreCheckpoint':
				if (msg.checkpointId) {
					const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
					if (this.isSessionRunning(session.id)) {
						void vscode.window.showWarningMessage(vscode.l10n.t('Cannot restore checkpoint while the agent is still running in this session.'));
						break;
					}
					const cwd = this.resolveSessionCwd(session);
					if (cwd) {
						const restored = await this.checkpointService.restoreCheckpoint(cwd, session.id, msg.checkpointId);
						if (restored) {
							await this.sessionStore.truncateBeforeCheckpoint(session, msg.checkpointId);
							if (this.reviewSessionService?.getActiveSessionInfo()?.sessionId === session.id) {
								await this.reviewSessionService.markResolvedExternally();
							}
							await this.refreshChangedFiles();
							this.postState();
						}
					}
				}
				break;
			case 'forkSession':
				if (msg.messageId) {
					const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
					await this.sessionStore.forkSession(session, msg.messageId);
					this.attachments = [];
					this.postState();
				}
				break;
			case 'openHistory':
				await this.openSessionHistory();
				break;
			case 'exportSession':
				await this.exportActiveSession();
				break;
			case 'compactSession':
				await this.compactActiveSession(true);
				break;
			case 'approveSpecGate':
				if (msg.messageId) {
					await this.handleApproveSpecGate(msg.messageId);
				}
				break;
			case 'resolveFileWriteGate':
				if (msg.messageId && typeof msg.keep === 'boolean') {
					await this.handleResolveFileWriteGate(msg.messageId, msg.keep);
				}
				break;
			case 'runPendingShellCommand':
				if (msg.messageId && msg.commandId) {
					await this.handleRunPendingShellCommand(msg.messageId, msg.commandId);
				}
				break;
			case 'autofixPrFinding':
				if (msg.messageId && msg.findingId) {
					void this.runPrAutofix(msg.messageId, msg.findingId);
				}
				break;
			case 'openInEditorTab':
				await this.openInEditorTab();
				break;
			case 'toggleFocusMode':
				await this.toggleAgentFocusMode();
				break;
			case 'openFileDiff':
				if (msg.relativePath && msg.fileStatus) {
					if (this.reviewSessionService?.hasPendingFile(msg.relativePath)) {
						await this.reviewSessionService.openFile(msg.relativePath);
						break;
					}
					const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
					if (cwd) {
						await this.gitReviewService.openFileDiff(cwd, msg.relativePath, msg.fileStatus);
					}
				}
				break;
			case 'openWorkflowRun':
				if (msg.runId) {
					await vscode.commands.executeCommand('tarot.workflows.openRun', msg.runId);
				}
				break;
			case 'revertFile':
				if (msg.relativePath && msg.fileStatus) {
					if (this.reviewSessionService?.hasPendingFile(msg.relativePath)) {
						await this.reviewSessionService.rejectFile(msg.relativePath);
						break;
					}
					const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
					if (cwd) {
						const reverted = await this.gitReviewService.revertFile(cwd, msg.relativePath, msg.fileStatus);
						if (reverted) {
							await this.refreshChangedFiles();
						}
					}
				}
				break;
			case 'acceptReviewFile':
				if (msg.relativePath) {
					await this.reviewSessionService?.acceptFile(msg.relativePath);
				}
				break;
			case 'rejectReviewFile':
				if (msg.relativePath) {
					await this.reviewSessionService?.rejectFile(msg.relativePath);
				}
				break;
			case 'acceptAllReview':
				await this.reviewSessionService?.acceptAll();
				break;
			case 'rejectAllReview':
				await this.reviewSessionService?.rejectAll();
				break;
			case 'fixReviewDiagnostics':
				await this.handleFixReviewDiagnostics();
				break;
			case 'openReviewDiff':
				await this.reviewSessionService?.openActiveDiff();
				break;
			case 'refreshChangedFiles':
				await this.refreshChangedFiles();
				break;
			case 'runSlashCommand':
				if (msg.slashCommand) {
					await this.handleSlashCommand(msg.slashCommand);
				}
				break;
			case 'saveSteeringRule':
				if (msg.ruleText && msg.ruleText.trim()) {
					await this.saveLearnedSteeringRule(msg.ruleText.trim());
				}
				break;
			case 'openLink':
				if (typeof msg.url === 'string' && msg.url.trim()) {
					await this.openTranscriptLink(msg.url.trim());
				}
				break;
			case 'selectProfile':
				if (typeof msg.profileId === 'string' && !this.isSessionRunning(this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy).id)) {
					await this.selectAgentProfile(msg.profileId);
				}
				break;
			case 'cancel': {
				const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
				if (!this.runningSessions.has(session.id) && this.sessionStore.isRunningRemotely(session.id)) {
					void vscode.window.showInformationMessage(vscode.l10n.t('This session is currently running in another Tarot window.'));
					break;
				}
				this.cancelRun(session.id);
				const queuedCount = this.promptQueue.size(session.id);
				if (queuedCount > 0) {
					const clearLabel = vscode.l10n.t('Clear Queue ({0})', queuedCount);
					const keepLabel = vscode.l10n.t('Keep Queue');
					void vscode.window.showInformationMessage(
						vscode.l10n.t('Turn cancelled. You have {0} queued follow-up prompt(s).', queuedCount),
						keepLabel,
						clearLabel,
					).then(choice => {
						if (choice === clearLabel) {
							this.promptQueue.clear(session.id);
							void this.sessionStore.syncPromptQueue(session.id, []);
							this.postState();
						}
					});
				}
				break;
			}
			case 'removeQueuedPrompt':
				if (msg.queueItemId) {
					const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
					this.promptQueue.remove(session.id, msg.queueItemId);
					await this.sessionStore.syncPromptQueue(session.id, this.promptQueue.list(session.id));
					this.postState();
				}
				break;
			case 'editQueuedPrompt':
				if (msg.queueItemId && typeof msg.prompt === 'string') {
					const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
					this.promptQueue.update(session.id, msg.queueItemId, msg.prompt);
					await this.sessionStore.syncPromptQueue(session.id, this.promptQueue.list(session.id));
					this.postState();
				}
				break;
			case 'promoteQueuedPrompt':
				if (msg.queueItemId) {
					const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
					this.promptQueue.moveToFront(session.id, msg.queueItemId);
					await this.sessionStore.syncPromptQueue(session.id, this.promptQueue.list(session.id));
					this.postState();
				}
				break;
			case 'clearPromptQueue': {
				const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
				this.promptQueue.clear(session.id);
				await this.sessionStore.syncPromptQueue(session.id, []);
				this.postState();
				break;
			}
			case 'send':
				if (msg.prompt && msg.prompt.trim().length > 0) {
					await this.sendOrQueuePrompt(msg.prompt);
				}
				break;
		}
	}

	async queryInlineMentions(query: string): Promise<InlineMentionItem[]> {
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!root) {
			return [];
		}
		const trusted = vscode.workspace.isTrusted;
		const now = Date.now();
		if (
			!this.mentionScanCache
			|| this.mentionScanCache.root !== root
			|| this.mentionScanCache.trusted !== trusted
			|| now - this.mentionScanCache.at > 10_000
		) {
			const items = await scanWorkspaceMentionCandidates(root, { trusted });
			this.mentionScanCache = { root, trusted, at: now, items };
		}

		const baseMatches = searchMentionCandidates(this.mentionScanCache.items, query, 14);
		const trimmed = query.trim();
		if (trimmed.length < 2) {
			return baseMatches;
		}

		// Optionally include workspace symbols matching query (>= 2 chars)
		try {
			const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>(
				'vscode.executeWorkspaceSymbolProvider',
				trimmed,
			);
			if (Array.isArray(symbols) && symbols.length > 0) {
				const symbolItems: InlineMentionItem[] = [];
				for (const sym of symbols.slice(0, 6)) {
					if (sym.location.uri.scheme !== 'file') {
						continue;
					}
					const rel = path.relative(root, sym.location.uri.fsPath).replace(/\\/g, '/');
					if (rel.startsWith('..') || path.isAbsolute(rel) || isExcludedMentionPath(rel, trusted)) {
						continue;
					}
					symbolItems.push({
						kind: 'symbol',
						label: sym.name,
						relativePath: rel,
						absPath: sym.location.uri.fsPath,
						detail: `${rel}:${sym.location.range.start.line + 1}`,
					});
				}
				return [...baseMatches.slice(0, 10), ...symbolItems].slice(0, 15);
			}
		} catch {
			// Symbol provider unavailable; return file/folder/spec matches
		}
		return baseMatches;
	}

	async attachInlineMention(kind: InlineMentionKind, relativePath: string, label?: string): Promise<void> {
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!root) {
			return;
		}
		const trusted = vscode.workspace.isTrusted;
		if (isExcludedMentionPath(relativePath, trusted)) {
			return;
		}
		const absPath = path.resolve(root, relativePath);
		const rootResolved = path.resolve(root);
		if (!absPath.startsWith(rootResolved + path.sep) && absPath !== rootResolved) {
			return;
		}

		if (kind === 'spec') {
			if (!trusted) {
				return;
			}
			const parts: string[] = [];
			for (const name of ['requirements.md', 'bugfix.md', 'design.md', 'tasks.md']) {
				const txt = await fs.readFile(path.join(absPath, name), 'utf8').catch(() => '');
				if (txt.trim()) {
					parts.push(`#### ${name}\n${txt.slice(0, 10_000)}`);
				}
			}
			this.addAttachment({
				kind: 'spec',
				label: `spec/${label || path.basename(absPath)}`,
				path: absPath,
				content: parts.join('\n\n') || `(Empty spec: ${relativePath})`,
			});
			return;
		}

		if (kind === 'folder') {
			const entries = await fs.readdir(absPath, { withFileTypes: true }).catch(() => []);
			const listing = entries
				.filter(e => !isExcludedMentionPath(`${relativePath}/${e.name}`, trusted))
				.slice(0, 60)
				.map(e => `${e.isDirectory() ? '[dir]' : '[file]'} ${e.name}`)
				.join('\n');
			this.addAttachment({
				kind: 'folder',
				label: relativePath,
				path: absPath,
				content: listing || '(empty folder)',
			});
			return;
		}

		// file or symbol
		const raw = await fs.readFile(absPath, 'utf8').catch(() => '');
		const truncated = raw.length > 32_000 ? `${raw.slice(0, 32_000)}\n... [truncated]` : raw;
		this.addAttachment({
			kind: 'file',
			label: kind === 'symbol' && label ? `${label} (${path.basename(relativePath)})` : relativePath,
			path: absPath,
			content: truncated,
		});
	}

	getAttachments(): ReadonlyArray<{ readonly kind: string; readonly label: string; readonly previewDataUrl?: string }> {
		return this.attachments.map(a => ({ kind: a.kind, label: a.label, previewDataUrl: a.previewDataUrl }));
	}

	removeAttachmentAt(index: number): void {
		if (index >= 0 && index < this.attachments.length) {
			this.attachments.splice(index, 1);
			this.postState();
		}
	}

	async attachImagePayload(payload: ImageAttachmentPayload): Promise<boolean> {
		if (!vscode.workspace.isTrusted) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before attaching images to Tarot.'));
			return false;
		}
		const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!workspaceRoot) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Open a workspace folder before attaching images.'));
			return false;
		}
		const saved = await saveImageAttachment(workspaceRoot, payload);
		if (!saved.ok) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Could not attach image: {0}', saved.error));
			return false;
		}
		this.addAttachment({
			kind: 'image',
			label: saved.attachment.fileName,
			path: saved.attachment.absPath,
			mimeType: saved.attachment.mimeType,
			previewDataUrl: saved.attachment.previewDataUrl,
		});
		return true;
	}

	async attachDroppedUris(rawUris: readonly string[]): Promise<void> {
		if (!vscode.workspace.isTrusted) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before dropping files into Tarot.'));
			return;
		}
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		const extToMime: Record<string, string> = {
			'.png': 'image/png',
			'.jpg': 'image/jpeg',
			'.jpeg': 'image/jpeg',
			'.webp': 'image/webp',
			'.gif': 'image/gif',
		};
		const binaryDocExts = new Set([
			'.pdf', '.docx', '.doc', '.xlsx', '.xls', '.pptx', '.ppt',
			'.zip', '.tar', '.gz', '.7z', '.rar', '.wasm', '.bmp', '.ico', '.avif', '.tiff',
			'.mp3', '.mp4', '.wav', '.ogg', '.webm', '.mov', '.sqlite', '.db',
		]);

		for (const raw of rawUris.slice(0, 10)) {
			const trimmed = raw.trim();
			if (!trimmed || trimmed.startsWith('#')) {
				continue;
			}
			let fsPath: string;
			try {
				const parsed = trimmed.includes('://') ? vscode.Uri.parse(trimmed) : vscode.Uri.file(trimmed);
				if (parsed.scheme !== 'file') {
					continue;
				}
				fsPath = parsed.fsPath;
			} catch {
				continue;
			}

			const stat = await fs.stat(fsPath).catch(() => undefined);
			if (!stat) {
				continue;
			}

			const ext = path.extname(fsPath).toLowerCase();
			const imageMime = extToMime[ext];
			if (stat.isFile() && imageMime) {
				const buf = await fs.readFile(fsPath).catch(() => undefined);
				if (buf) {
					await this.attachImagePayload({
						mimeType: imageMime,
						base64Data: buf.toString('base64'),
						fileName: path.basename(fsPath),
					});
				}
				continue;
			}

			if (stat.isDirectory()) {
				const label = root ? path.relative(root, fsPath).replace(/\\/g, '/') || path.basename(fsPath) : path.basename(fsPath);
				const entries = await fs.readdir(fsPath, { withFileTypes: true }).catch(() => []);
				const listing = entries
					.slice(0, 60)
					.map(e => `${e.isDirectory() ? '[dir]' : '[file]'} ${e.name}`)
					.join('\n');
				this.addAttachment({
					kind: 'folder',
					label,
					path: fsPath,
					content: listing || '(empty folder)',
				});
				continue;
			}

			if (stat.isFile()) {
				const label = root && fsPath.startsWith(path.resolve(root) + path.sep)
					? path.relative(root, fsPath).replace(/\\/g, '/')
					: path.basename(fsPath);
				const buf = await fs.readFile(fsPath).catch(() => undefined);
				if (!buf) {
					continue;
				}
				const sampleLen = Math.min(buf.length, 4096);
				const hasNulByte = buf.subarray(0, sampleLen).includes(0);
				if (binaryDocExts.has(ext) || hasNulByte) {
					const sizeKb = Math.max(1, Math.round(stat.size / 1024));
					this.addAttachment({
						kind: 'file',
						label,
						path: fsPath,
						content: `[Document/Binary file attached at: ${fsPath} (${sizeKb} KB, ${ext || 'binary'}). Read directly from disk with your file/PDF tools.]`,
					});
					continue;
				}
				const rawText = buf.toString('utf8');
				const truncated = rawText.length > 32_000 ? `${rawText.slice(0, 32_000)}\n... [truncated]` : rawText;
				this.addAttachment({
					kind: 'file',
					label,
					path: fsPath,
					content: truncated,
				});
			}
		}
	}

	attachDroppedFile(fileName: string, content: string): void {
		if (!vscode.workspace.isTrusted) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before dropping files into Tarot.'));
			return;
		}
		const cleanName = path.basename(fileName.trim()) || 'dropped-file.txt';
		const truncated = content.length > 32_000 ? `${content.slice(0, 32_000)}\n... [truncated]` : content;
		this.addAttachment({
			kind: 'file',
			label: cleanName,
			content: truncated,
		});
	}

	async attachDroppedBinaryFile(fileName: string, mimeType: string | undefined, base64Data: string): Promise<void> {
		if (!vscode.workspace.isTrusted) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before dropping files into Tarot.'));
			return;
		}
		const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!workspaceRoot) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Open a workspace folder before attaching files.'));
			return;
		}
		const saved = await saveBinaryAttachment(workspaceRoot, { fileName, mimeType, base64Data });
		if (!saved.ok) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Could not attach file: {0}', saved.error));
			return;
		}
		const sizeKb = Math.max(1, Math.round(saved.attachment.byteLength / 1024));
		this.addAttachment({
			kind: 'file',
			label: saved.attachment.fileName,
			path: saved.attachment.absPath,
			mimeType: saved.attachment.mimeType,
			content: `[Document/Binary file attached at: ${saved.attachment.absPath} (${sizeKb} KB, ${saved.attachment.mimeType}). Read directly from disk with your file/PDF tools.]`,
		});
	}

	attachDroppedFolder(folderName: string, listing: string): void {
		if (!vscode.workspace.isTrusted) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before dropping folders into Tarot.'));
			return;
		}
		const cleanName = path.basename(folderName.trim()) || 'folder';
		this.addAttachment({
			kind: 'folder',
			label: cleanName,
			content: listing.trim() || '(empty folder)',
		});
	}

	private addAttachment(att: AttachedContext): void {
		const exists = this.attachments.some(a => a.kind === att.kind && a.label === att.label);
		if (!exists) {
			this.attachments.push(att);
			this.postState();
		}
	}

	private resolveActiveFileEditor(): vscode.TextEditor | undefined {
		if (vscode.window.activeTextEditor?.document.uri.scheme === 'file') {
			this.lastActiveFileEditor = vscode.window.activeTextEditor;
			return vscode.window.activeTextEditor;
		}
		if (this.lastActiveFileEditor && !this.lastActiveFileEditor.document.isClosed) {
			return this.lastActiveFileEditor;
		}
		const visible = vscode.window.visibleTextEditors.find(e => e.document.uri.scheme === 'file');
		if (visible) {
			this.lastActiveFileEditor = visible;
		}
		return visible;
	}

	private captureActiveFileSnapshot(): ActiveFileSnapshot | undefined {
		const editor = this.resolveActiveFileEditor();
		if (!editor || editor.document.uri.scheme !== 'file') {
			return undefined;
		}
		const fsPath = editor.document.uri.fsPath;
		const relativePath = vscode.workspace.asRelativePath(editor.document.uri, false);
		const hasSelection = !editor.selection.isEmpty;
		const selectionText = hasSelection ? editor.document.getText(editor.selection) : undefined;
		return {
			fsPath,
			relativePath,
			content: editor.document.getText(),
			selectionText,
			selectionStartLine: hasSelection ? editor.selection.start.line + 1 : undefined,
			selectionEndLine: hasSelection ? editor.selection.end.line + 1 : undefined,
		};
	}

	private getActiveAutoChip(): { readonly label: string; readonly relativePath: string; readonly hasSelection: boolean } | undefined {
		const snap = this.captureActiveFileSnapshot();
		if (!snap || this.autoContextDismissedForPath === snap.fsPath) {
			return undefined;
		}
		return buildAutoActiveFileChip(snap, this.attachments);
	}

	private syncAutoActiveFileState(): void {
		const chip = this.getActiveAutoChip();
		const key = chip ? `${chip.relativePath}::${chip.label}` : '';
		if (key !== this.lastAutoActiveChipKey) {
			this.lastAutoActiveChipKey = key;
			this.postState();
		}
	}

	private async attachActiveEditor(): Promise<void> {
		const editor = this.resolveActiveFileEditor();
		if (!editor) {
			const picked = await resolveContextProvider('file');
			if (picked) {
				this.addAttachment(picked);
			}
			return;
		}
		const fsPath = editor.document.uri.fsPath;
		const relPath = vscode.workspace.asRelativePath(editor.document.uri, false);
		const selectionText = editor.selection.isEmpty ? undefined : editor.document.getText(editor.selection);
		const content = selectionText ? undefined : editor.document.getText().slice(0, 12_000);

		this.addAttachment({
			kind: 'file',
			label: selectionText ? vscode.l10n.t('{0} (selection)', relPath) : relPath,
			path: fsPath,
			selection: selectionText,
			content,
		});
	}

	/**
	 * Requests cancellation of one running session (`M6.21`). Only signals the token — disposal
	 * and clearing the `runningSessions` entry happen once `runPrompt`'s `finally` block actually
	 * observes the cancelled run, so `wasCancelled` there is never read after the entry is gone.
	 */
	public cancelRun(sessionId: string): void {
		this.runningSessions.get(sessionId)?.cancel();
	}

	public cancelAllRuns(): void {
		for (const cts of this.runningSessions.values()) {
			cts.cancel();
		}
	}

	public cancelActiveRun(): void {
		const activeAgent = this.runtimeManager.getActiveAgentId();
		const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
		this.cancelRun(session.id);
	}

	private collectActiveFilePaths(attachments: readonly AttachedContext[]): string[] {
		const files = new Set<string>();
		const activeEditor = vscode.window.activeTextEditor;
		if (activeEditor && activeEditor.document.uri.scheme === 'file') {
			files.add(activeEditor.document.uri.fsPath);
		}
		for (const att of attachments) {
			if (att.kind === 'file' && att.path) {
				files.add(att.path);
			}
		}
		return [...files];
	}

	getSlashCommands(): readonly SlashCommandItem[] {
		return this.slashCommands;
	}

	async runSlashCommand(rawCmd: string): Promise<void> {
		await this.handleSlashCommand(rawCmd);
	}

	private async handleSlashCommand(rawCmd: string): Promise<void> {
		const activeAgent = this.runtimeManager.getActiveAgentId();
		await dispatchSlashCommand(rawCmd, {
			isTrusted: vscode.workspace.isTrusted,
			workspaceRoot: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
			slashCommands: this.slashCommands,
			agentProfiles: this.agentProfiles,
			executeCommand: async (commandId: string) => {
				await vscode.commands.executeCommand(commandId);
			},
			generateSpecFromActiveSession: () => this.generateSpecFromActiveSession(),
			setMode: (mode: AgentMode) => this.setMode(mode),
			toggleAgentFocusMode: () => this.toggleAgentFocusMode(),
			clearSession: () => {
				this.sessionStore.createSession(activeAgent, this.mode, this.autonomy);
				this.attachments = [];
				this.postState();
			},
			resolveContextProvider: (kind) => resolveContextProvider(kind),
			addAttachment: (att) => this.addAttachment(att),
			runPrompt: (prompt, options) => this.runPrompt(prompt, options),
			discoverSkills: (root, trusted) => this.skillsService.discover(root, trusted),
			discoverSteering: (root) => this.steeringService.discover(root, { trusted: vscode.workspace.isTrusted }),
			selectAgentProfile: (profileId) => this.selectAgentProfile(profileId),
			openDiff: async () => {
				if (this.reviewSessionService?.hasPendingReview()) {
					await this.reviewSessionService.openActiveDiff();
				} else {
					await vscode.commands.executeCommand('tarot.git.prePrReview');
				}
			},
			rewindSession: async (turnArg?: string) => {
				await this.rewindActiveSession(turnArg);
			},
			undoLastCheckpoint: async () => {
				const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
				if (this.runningSessions.has(session.id)) {
					void vscode.window.showWarningMessage(vscode.l10n.t('Cannot undo while the agent is still running in this session.'));
					return;
				}
				const cwd = this.resolveSessionCwd(session);
				const lastWithCheckpoint = [...session.messages].reverse().find(m => Boolean(m.checkpointId));
				if (!cwd || !lastWithCheckpoint?.checkpointId) {
					void vscode.window.showInformationMessage(vscode.l10n.t('No checkpoint available to undo in this session.'));
					return;
				}
				const restored = await this.checkpointService.restoreCheckpoint(cwd, session.id, lastWithCheckpoint.checkpointId);
				if (restored) {
					await this.sessionStore.truncateBeforeCheckpoint(session, lastWithCheckpoint.checkpointId);
					if (this.reviewSessionService?.getActiveSessionInfo()?.sessionId === session.id) {
						await this.reviewSessionService.markResolvedExternally();
					}
					await this.refreshChangedFiles();
					this.postState();
				}
			},
			compactSession: async (guidance?: string) => {
				await this.compactActiveSession(true, guidance);
			},
			recapSession: async () => {
				const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
				const userTurns = session.messages.filter(m => m.role === 'user');
				const checkpoints = session.messages.filter(m => Boolean(m.checkpointId)).length;
				const lastUser = userTurns[userTurns.length - 1]?.content.replace(/\s+/g, ' ').slice(0, 140) || vscode.l10n.t('(none yet)');
				const changedList = this.changedFiles.slice(0, 8).map(f => `\`${f.relativePath}\` (+${f.added}/-${f.removed})`).join(', ');
				const recapLines = [
					`### Session Recap — ${session.title}`,
					`- **Agent**: \`${activeAgent}\` · **Model**: \`${this.selectedModel}\` · **Mode**: \`${this.mode}\``,
					`- **Turns**: ${userTurns.length} user / ${session.messages.length} total messages · **Checkpoints**: ${checkpoints}`,
					`- **Latest request**: ${lastUser}`,
					`- **Changed files (${this.changedFiles.length})**: ${changedList || 'none'}`,
				];
				session.messages.push({
					id: `recap-${Date.now()}`,
					role: 'assistant',
					agentId: activeAgent,
					mode: this.mode,
					content: recapLines.join('\n'),
					timestamp: new Date().toISOString(),
				});
				this.postState();
			},
			openContextPicker: () => this.pickContextFromUi(),
			exportSession: () => this.exportActiveSession(),
			showHelp: async (markdown: string) => {
				const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
				session.messages.push({
					id: `help-${Date.now()}`,
					role: 'assistant',
					agentId: activeAgent,
					mode: this.mode,
					content: markdown,
					timestamp: new Date().toISOString(),
				});
				this.postState();
			},
			pickModel: async (modelArg?: string) => {
				await this.refreshAvailableModels();
				const candidates: Array<{ id: string; label: string; description?: string }> = [
					{ id: 'auto', label: 'Auto', description: vscode.l10n.t('Let the CLI pick its default model') },
					...this.availableModels.map(m => ({ id: m.id, label: m.label, description: m.id })),
				];
				let targetId: string | undefined;
				if (modelArg) {
					const q = modelArg.trim().toLowerCase();
					const direct = candidates.find(c => c.id.toLowerCase() === q || c.label.toLowerCase() === q);
					targetId = direct?.id;
				}
				if (!targetId) {
					const picked = await vscode.window.showQuickPick(
						candidates.map(c => ({
							label: c.label,
							description: c.id === this.selectedModel ? vscode.l10n.t('(current)') : c.description,
							id: c.id,
						})),
						{ placeHolder: vscode.l10n.t('Select model for {0}', activeAgent) },
					);
					targetId = picked?.id;
				}
				if (targetId) {
					this.selectedModel = targetId;
					await this.context.globalState.update(SELECTED_MODEL_STATE_KEY, targetId);
					this.postState();
				}
			},
			selectOutputStyle: async (styleArg?: string) => {
				const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
				const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
				const trusted = vscode.workspace.isTrusted;
				const styles = await this.steeringService.discoverOutputStyles(wsRoot, trusted);

				const clearTokens = new Set(['off', 'none', 'default', 'reset', 'clear']);
				const argTrimmed = styleArg?.trim();

				if (argTrimmed && clearTokens.has(argTrimmed.toLowerCase())) {
					session.outputStyleId = undefined;
					await this.sessionStore.saveSession(session);
					this.postState();
					vscode.window.showInformationMessage(vscode.l10n.t('Output style reset to default for this session.'));
					return;
				}

				let chosenId: string | undefined;
				let cleared = false;
				if (argTrimmed) {
					const direct = styles.find(
						s => s.id.toLowerCase() === argTrimmed.toLowerCase() || s.name.toLowerCase() === argTrimmed.toLowerCase(),
					);
					if (direct) {
						chosenId = direct.id;
					} else {
						vscode.window.showWarningMessage(
							vscode.l10n.t('Output style "{0}" not found. Choose an available style or create one in .tarot/steering/output-styles/.', argTrimmed),
						);
					}
				}

				if (!chosenId) {
					const picked = await vscode.window.showQuickPick(
						[
							{
								label: vscode.l10n.t('$(circle-slash) Default (no output style)'),
								description: !session.outputStyleId ? vscode.l10n.t('(current)') : vscode.l10n.t('Standard response style'),
								id: '__clear__',
							},
							...styles.map(s => ({
								label: s.name,
								description: `${s.id} · ${s.scope}${session.outputStyleId === s.id ? ` ${vscode.l10n.t('(current)')}` : ''}`,
								detail: s.description,
								id: s.id,
							})),
						],
						{ placeHolder: vscode.l10n.t('Select Output Style for the active session') },
					);
					if (!picked) {
						return;
					}
					if (picked.id === '__clear__') {
						cleared = true;
					} else {
						chosenId = picked.id;
					}
				}

				session.outputStyleId = cleared ? undefined : chosenId;
				await this.sessionStore.saveSession(session);
				this.postState();
				if (cleared) {
					vscode.window.showInformationMessage(vscode.l10n.t('Output style reset to default for this session.'));
				} else if (chosenId) {
					vscode.window.showInformationMessage(vscode.l10n.t('Output style set to "{0}" for this session.', chosenId));
				}
			},
		});
	}

	private async selectAgentProfile(profileId: string): Promise<void> {
		const profile = this.agentProfiles.find(p => p.id === profileId);
		if (!profile) {
			return;
		}
		if (profile.id === 'quick-spec') {
			await vscode.commands.executeCommand('tarot.specs.quickSpec');
			return;
		}
		if (profile.id === 'bug-fix') {
			await vscode.commands.executeCommand('tarot.specs.create');
			return;
		}
		this.activeProfileId = profile.id;
		if (profile.id === 'default') {
			this.mode = 'vibe';
		} else if (profile.id === 'spec') {
			this.mode = 'spec';
		} else if (profile.id === 'plan') {
			this.mode = 'plan';
		} else {
			this.mode = 'vibe';
		}
		if (profile.model) {
			this.selectedModel = profile.model;
		}
		const session = this.sessionStore.getActiveSession(this.runtimeManager.getActiveAgentId(), this.mode, this.autonomy);
		session.mode = this.mode;
		if (profile.welcomeMessage && session.messages.length === 0) {
			session.messages.push({
				id: `welcome-${Date.now()}`,
				role: 'assistant',
				agentId: this.runtimeManager.getActiveAgentId(),
				mode: this.mode,
				content: profile.welcomeMessage,
				timestamp: new Date().toISOString(),
			});
		}
		this.postState();
	}

	private async openTranscriptLink(rawUrl: string): Promise<void> {
		if (/^https?:\/\//i.test(rawUrl)) {
			await vscode.env.openExternal(vscode.Uri.parse(rawUrl));
			return;
		}
		if (!/^file:\/\//i.test(rawUrl)) {
			return;
		}
		try {
			const parsed = vscode.Uri.parse(rawUrl);
			let selection: vscode.Range | undefined;
			const lineMatch = /^L(\d+)(?:-L?(\d+))?$/i.exec(parsed.fragment);
			if (lineMatch) {
				const startLine = Math.max(0, Number(lineMatch[1]) - 1);
				const endLine = lineMatch[2] ? Math.max(startLine, Number(lineMatch[2]) - 1) : startLine;
				selection = new vscode.Range(startLine, 0, endLine, 0);
			}
			const doc = await vscode.workspace.openTextDocument(parsed.with({ fragment: '' }));
			await vscode.window.showTextDocument(doc, { preview: false, selection });
		} catch (err) {
			const detail = err instanceof Error ? err.message : String(err);
			vscode.window.showWarningMessage(vscode.l10n.t('Could not open link {0}: {1}', rawUrl, detail));
		}
	}

	private async handleApproveSpecGate(messageId: string): Promise<void> {
		const activeAgent = this.runtimeManager.getActiveAgentId();
		const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
		const msg = session.messages.find(m => m.id === messageId);
		if (!msg?.approvalGate || msg.approvalGate.approved) {
			return;
		}
		msg.approvalGate.approved = true;
		await this.sessionStore.saveSession(session);
		this.postState();

		const gate = msg.approvalGate;
		const spec = await this.specService.loadSpecContext(gate.specDir);
		const phasePrompt = this.specService.buildPhaseAdvancePrompt(spec, gate.targetPhase as SpecPhase);

		let nextGate: SpecApprovalGate | undefined;
		if (gate.targetPhase === 'design' || gate.targetPhase === 'requirements') {
			nextGate = {
				specDir: gate.specDir,
				specSlug: gate.specSlug,
				targetPhase: 'tasks',
				label: vscode.l10n.t('Approve & Generate Tasks Checklist'),
				approved: false,
			};
		}

		await this.runPrompt(phasePrompt, {
			displayPrompt: vscode.l10n.t('✓ {0}', gate.label),
			nextApprovalGate: nextGate,
			onCompleted: gate.targetPhase === 'tasks'
				? async () => {
					const reloaded = await this.specService.loadSpecContext(gate.specDir);
					if (reloaded.taskSummary.total === 0) {
						return undefined;
					}
					return {
						title: vscode.l10n.t('Updated task list · {0}', reloaded.slug),
						done: reloaded.taskSummary.done,
						total: reloaded.taskSummary.total,
						items: reloaded.taskSummary.tasks.map(t => ({ label: t.title, completed: t.completed })),
					};
				}
				: undefined,
		});
	}

	private async handleResolveFileWriteGate(messageId: string, keep: boolean): Promise<void> {
		const activeAgent = this.runtimeManager.getActiveAgentId();
		const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
		const msg = session.messages.find(m => m.id === messageId);
		if (!msg?.fileWriteGate || msg.fileWriteGate.resolution) {
			return;
		}
		const gate = msg.fileWriteGate;
		const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!keep && cwd) {
			const result = await this.checkpointService.restoreCheckpointFiles(cwd, gate.sessionId, gate.checkpointId, gate.files);
			if (result.skipped.length > 0) {
				vscode.window.showWarningMessage(vscode.l10n.t(
					'{0} file(s) could not be safely reverted (no backup available for a file that already existed before this turn): {1}',
					result.skipped.length, result.skipped.join(', '),
				));
			}
			await this.refreshChangedFiles();
		}
		gate.resolution = keep ? 'kept' : 'reverted';
		await this.sessionStore.saveSession(session);
		await this.reviewSessionService?.markResolvedExternally(gate.files);
		this.postState();
	}

	private async handleRunPendingShellCommand(messageId: string, commandId: string): Promise<void> {
		if (!vscode.workspace.isTrusted) {
			vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before running suggested shell commands.'));
			return;
		}
		const activeAgent = this.runtimeManager.getActiveAgentId();
		const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
		const msg = session.messages.find(m => m.id === messageId);
		const entry = msg?.pendingShellCommands?.find(c => c.id === commandId);
		if (!entry || entry.status === 'running') {
			return;
		}

		const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
		const cwd = session.worktreePath ?? session.repoRoot ?? workspaceRoot;

		entry.status = 'running';
		this.postState();

		const result = await executePendingShellCommand(
			entry.command,
			cwd,
			async (cmd) => {
				if (!this.permissionsService) {
					return { effect: 'ask' as const };
				}
				const evaluated = await this.permissionsService.evaluateShellCommand(cmd);
				const mappedEffect: 'allow' | 'ask' | 'deny' = evaluated.decision.effect === 'allow'
					? 'allow'
					: evaluated.decision.effect === 'deny'
						? 'deny'
						: 'ask';
				return { effect: mappedEffect, reason: evaluated.decision.reason };
			},
			{
				confirmAsk: async (cmd, reason) => {
					const runLabel = vscode.l10n.t('Run Command');
					const detail = reason ? `${cmd}\n\n${reason}` : cmd;
					const choice = await vscode.window.showWarningMessage(
						vscode.l10n.t('Allow Tarot to run this shell command?'),
						{ modal: true, detail },
						runLabel,
					);
					return choice === runLabel;
				},
			},
		);

		entry.status = result.status;
		entry.exitCode = result.exitCode;
		const combinedPreview = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
		entry.outputPreview = combinedPreview.length > 400 ? `${combinedPreview.slice(0, 400)}…` : combinedPreview || result.reason;
		await this.sessionStore.saveSession(session);
		this.postState();

		if (result.status === 'denied') {
			vscode.window.showWarningMessage(vscode.l10n.t('Command blocked: {0}', result.reason ?? entry.command));
			return;
		}

		const followUpPrompt = buildShellOutputFollowUpPrompt(entry.command, result);
		const displayPrompt = `▶ ${entry.command} (exit ${result.exitCode ?? '?'})`;
		if (this.isSessionRunning(session.id)) {
			const queued = this.promptQueue.enqueue(session.id, followUpPrompt, []);
			if (queued) {
				await this.sessionStore.enqueueSyncedPrompt(session.id, queued);
			}
			this.postState();
			return;
		}
		await this.runPrompt(followUpPrompt, { displayPrompt });
	}

	private async handleFixReviewDiagnostics(): Promise<void> {
		if (!vscode.workspace.isTrusted) {
			vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before asking Tarot to fix diagnostics.'));
			return;
		}
		const errors = this.reviewSessionService?.getPendingDiagnosticErrors() ?? [];
		if (errors.length === 0) {
			return;
		}
		const prompt = buildFixReviewDiagnosticsPrompt(errors);
		const displayPrompt = vscode.l10n.t('✦ Fix {0} post-edit error(s)', errors.length);
		const activeAgent = this.runtimeManager.getActiveAgentId();
		const session = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy);
		if (this.isSessionRunning(session.id)) {
			const queued = this.promptQueue.enqueue(session.id, prompt, []);
			if (queued) {
				await this.sessionStore.enqueueSyncedPrompt(session.id, queued);
			}
			this.postState();
			return;
		}
		await this.runPrompt(prompt, { displayPrompt });
	}

	private async runPrompt(
		prompt: string,
		options?: {
			displayPrompt?: string;
			nextApprovalGate?: SpecApprovalGate;
			onCompleted?: () => Promise<TaskProgressCard | undefined>;
			onCheckpointCreated?: (checkpointId: string | undefined, sessionId: string) => Promise<void>;
			/** Runs the agent (and its checkpoint/fs_write review) here instead of the workspace root — a worktree, for task isolation. Spec/Steering resolution always stays rooted at the real workspace regardless. */
			execCwd?: string;
			/** Explicit skill IDs invoked via `/skill` to force full body injection. */
			explicitSkillIds?: readonly string[];
		},
	): Promise<boolean> {
		const agentId = this.runtimeManager.getActiveAgentId();
		const adapter = this.runtimeManager.getAdapter(agentId);
		if (!adapter) {
			this.postMessage({ type: 'streamError', content: vscode.l10n.t('No adapter found for {0}.', agentId) });
			return false;
		}

		const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
		const session = this.sessionStore.getActiveSession(agentId, this.mode, this.autonomy);
		// Re-entrancy guard: this exact session is already streaming a turn (locally or in another window, M6.31).
		// Other sessions may run concurrently (`M6.21`) — only `checkSessionConcurrency` below may still block those.
		if (this.isSessionRunning(session.id)) {
			return false;
		}
		const cwd = options?.execCwd ?? session.worktreePath ?? session.repoRoot ?? workspaceRoot;
		session.activeAgentId = agentId;
		session.mode = this.mode;
		session.autonomy = this.autonomy;

		const activeRuns: ActiveSessionRunDescriptor[] = [];
		for (const runningId of this.getRunningSessionIds()) {
			const runningSession = this.sessionStore.listSessions().find(s => s.id === runningId);
			if (runningSession) {
				activeRuns.push({
					sessionId: runningId,
					mode: runningSession.mode,
					// Only the panel's own `activeProfileId` (vs. the resolved per-session `mode`) is
					// known for the *active* composer; other background sessions fall back to `mode` alone.
					profileId: runningId === session.id ? this.activeProfileId : undefined,
					cwd: this.resolveSessionCwd(runningSession) ?? workspaceRoot,
					isWorktree: Boolean(runningSession.worktreePath),
				});
			}
		}

		const concurrency = checkSessionConcurrency(
			activeRuns,
			{ sessionId: session.id, mode: this.mode, profileId: this.activeProfileId, cwd, isWorktree: Boolean(session.worktreePath) },
		);
		if (!concurrency.allowed) {
			this.postMessage({ type: 'streamError', content: concurrency.blockReason ?? vscode.l10n.t('The agent is currently busy.') });
			return false;
		}
		if (concurrency.sharedWorkspaceWarning) {
			void vscode.window.showWarningMessage(concurrency.sharedWorkspaceWarning);
		}

		// Multi-window execution lease (M6.31): guarantees at most one window executes a turn
		// for a given session at a time. If another window just acquired the lease, queue the
		// prompt in the shared queue instead of duplicating the agent run.
		const lease = await this.sessionStore.tryAcquireRunLease(session.id);
		if (!lease.acquired) {
			const queued = this.promptQueue.enqueue(session.id, prompt, this.attachments);
			this.attachments = [];
			if (queued) {
				await this.sessionStore.enqueueSyncedPrompt(session.id, queued);
			}
			this.postState();
			return false;
		}
		let leaseHeld = true;
		const releaseLeaseOnce = async (): Promise<void> => {
			if (leaseHeld) {
				leaseHeld = false;
				await this.sessionStore.releaseRunLease(session.id);
			}
		};

		try {
			// Auto-summarization near context limit or after configured idle period (M6.30)
			const compactionCfg = vscode.workspace.getConfiguration('tarot.compaction');
			const autoDecision = shouldAutoSummarizeSession({
				enabled: compactionCfg.get<boolean>('autoEnabled', true),
				messages: session.messages,
				attachments: this.attachments,
				autoThreshold: compactionCfg.get<number>('autoThreshold', 0.8),
				excludeMessages: compactionCfg.get<number>('excludeMessages', 4),
				idleMinutes: compactionCfg.get<number>('idleMinutes', 30),
			});
			if (autoDecision.shouldTrigger) {
				await this.compactActiveSession(false, undefined, autoDecision.reason);
			}

			const workspaceHooks = vscode.workspace.isTrusted ? await this.hookEngine.discover(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath, true) : [];
			let effectivePrompt = prompt;
			if (workspaceHooks.length > 0) {
				const promptSubmit = await runHooksForTrigger(
					workspaceHooks,
					'PromptSubmit',
					{ cwd, session_id: session.id, user_prompt: prompt },
					{ matchInput: prompt, inlineAgentPrompts: true, runCommand: this.runGatedHookCommand },
				);
				if (promptSubmit.blocked) {
					this.postMessage({ type: 'streamError', content: vscode.l10n.t('Blocked by hook "{0}": {1}', promptSubmit.blockedBy?.name ?? '?', promptSubmit.blockReason ?? '') });
					return false;
				}
				if (promptSubmit.contextAppend.length > 0) {
					effectivePrompt = `${prompt}\n\n${promptSubmit.contextAppend.join('\n\n')}`;
				}
				this.logHookWarnings(promptSubmit.warnings);
			}

			const historySnapshot = [...session.messages];
			const requestAttachments = [...this.attachments];
			const activeSnap = this.captureActiveFileSnapshot();
			if (activeSnap && this.autoContextDismissedForPath !== activeSnap.fsPath) {
				const autoAtt = buildAutoActiveFileAttachment(activeSnap, requestAttachments);
				if (autoAtt) {
					requestAttachments.unshift(autoAtt);
				}
			}
			this.attachments = [];
			this.autoContextDismissedForPath = undefined;

			await this.sessionStore.appendMessage(session, {
				role: 'user',
				mode: this.mode,
				content: options?.displayPrompt ?? prompt,
				attachments: requestAttachments,
			});

			const checkpointId = vscode.workspace.workspaceFolders?.[0]
				? await this.checkpointService.createCheckpoint(cwd, session.id)
				: undefined;
			if (options?.onCheckpointCreated) {
				await options.onCheckpointCreated(checkpointId, session.id);
			}

			const startedAt = Date.now();
			const turnCts = new vscode.CancellationTokenSource();
			this.runningSessions.set(session.id, turnCts);
			this.postState();
			this.postMessage({ type: 'streamStart', agentId, agentName: adapter.displayName, sessionId: session.id });

			const activeProfile = this.agentProfiles.find(p => p.id === this.activeProfileId);
			let appliedSteering: readonly string[] = [];
			let accumulatedText = '';
			let accumulatedThought = '';
			let hadError = false;
			let totalTokens: number | undefined;
			let turnUsage: TurnUsageTelemetry | undefined;
			const usedTools: string[] = [];
			// `M6.23` — per-tool start/duration relative to this turn's own start; `openToolStarts`
			// tracks open (not-yet-ended) calls per tool name as a stack, FIFO per name.
			const toolTimeline: { name: string; startedAtMs: number; durationMs?: number }[] = [];
			const openToolStarts = new Map<string, number[]>();
			let runSucceeded = false;

			try {
				const ctx = await assembleTurnSystemContext(
					{
						steeringService: this.steeringService,
						powersService: this.powersService,
						skillsService: this.skillsService,
						mcpConfigService: this.mcpConfigService,
						mcpOAuthManager: this.mcpOAuthManager,
						discoveryCache: this.turnDiscoveryCache,
					},
					{
						workspaceRoot,
						prompt,
						activeProfile,
						activeFiles: this.collectActiveFilePaths(requestAttachments),
						attachments: requestAttachments,
						explicitSkillIds: options?.explicitSkillIds,
						outputStyleId: session.outputStyleId,
					},
				);
				const steeringContext = ctx.systemContext;
				appliedSteering = ctx.appliedSteering;
				// Same Workspace Trust gate as Steering above — a cloned repo's .tarot/specs/** must not
				// auto-inject content before the user has trusted the workspace.
				const specContext = (vscode.workspace.isTrusted && !isTarotSafeModeActive())
					? await this.resolveActiveSpecContext(workspaceRoot)
					: undefined;

				this.outputChannel.appendLine(
					`[AgentPanel] Running ${adapter.id} (${this.mode}/${this.autonomy}) in ${cwd}` +
					(appliedSteering.length > 0 ? ` | steering: ${appliedSteering.join(', ')}` : '')
				);

				await adapter.run(
					{
						prompt: effectivePrompt,
						mode: this.mode,
						autonomy: this.autonomy,
						model: this.selectedModel,
						effort: this.selectedEffort,
						cwd,
						systemContext: steeringContext,
						specContext,
						attachments: requestAttachments,
						conversationHistory: historySnapshot,
						timeoutMs: getTarotConfig().timeoutMs,
					},
					event => {
						if (event.type === 'text' && event.content) {
							accumulatedText += event.content;
							this.postMessage({ type: 'streamChunk', content: event.content });
						} else if (event.type === 'thought' && event.content) {
							accumulatedThought += event.content;
							this.postMessage({ type: 'streamThought', content: event.content });
						} else if (event.type === 'tool_start' && event.toolName) {
							usedTools.push(event.toolName);
							const startedAtMs = Date.now() - startedAt;
							const idx = toolTimeline.push({ name: event.toolName, startedAtMs }) - 1;
							const stack = openToolStarts.get(event.toolName) ?? [];
							stack.push(idx);
							openToolStarts.set(event.toolName, stack);
							this.postMessage({ type: 'streamTool', toolName: event.toolName });
							if (workspaceHooks.length > 0) {
								void this.runPreToolUseHook(workspaceHooks, event.toolName, cwd, session.id, turnCts);
							}
						} else if (event.type === 'tool_end' && event.toolName) {
							const stack = openToolStarts.get(event.toolName);
							const idx = stack?.pop();
							if (typeof idx === 'number' && toolTimeline[idx]) {
								toolTimeline[idx].durationMs = Date.now() - startedAt - toolTimeline[idx].startedAtMs;
							}
							if (workspaceHooks.length > 0) {
								void this.runPostToolUseHook(workspaceHooks, event.toolName, cwd, session.id);
							}
						} else if (event.type === 'status') {
							const legacyUsage = event.metadata?.usage as { total_tokens?: number } | undefined;
							if (legacyUsage && typeof legacyUsage.total_tokens === 'number' && legacyUsage.total_tokens > 0) {
								totalTokens = legacyUsage.total_tokens;
							}
							const reportedUsage = event.metadata?.turnUsage as TurnUsageTelemetry | undefined;
							if (reportedUsage) {
								turnUsage = reportedUsage;
								if (typeof reportedUsage.totalTokens === 'number') {
									totalTokens = reportedUsage.totalTokens;
								}
							}
							if (event.content) {
								this.postMessage({ type: 'streamStatus', content: event.content });
							}
						} else if (event.type === 'error' && event.content) {
							hadError = true;
							accumulatedText += (accumulatedText ? '\n\n' : '') + vscode.l10n.t('[Error] {0}', event.content);
							this.postMessage({ type: 'streamError', content: event.content });
						}
					},
					turnCts.token,
				);
			} finally {
				const wasCancelled = turnCts.token.isCancellationRequested;
				runSucceeded = !wasCancelled && !hadError;
				const elapsedMs = Date.now() - startedAt;
				this.runningSessions.delete(session.id);
				turnCts.dispose();

				let taskProgress: TaskProgressCard | undefined;
				if (!wasCancelled && !hadError && options?.onCompleted) {
					try {
						taskProgress = await options.onCompleted();
					} catch {
						// Non-fatal
					}
				}

				// Always enforce fs_write policy whenever a checkpoint exists — even if the CLI
				// errored or was cancelled mid-turn — so denied edits cannot survive on disk (TD-31).
				const fileWriteReview = checkpointId
					? await this.reviewFileWritesForTurn(cwd, session.id, checkpointId)
					: undefined;
				const fileWriteGate = fileWriteReview?.gate;
				const inlineDiffs = !wasCancelled && !hadError && fileWriteReview && fileWriteReview.diffEntries.length > 0 && checkpointId && this.reviewSessionService
					? await this.reviewSessionService.buildInlineDiffCards(cwd, checkpointId, fileWriteReview.diffEntries).catch(() => undefined)
					: undefined;

				const pendingShellCommands = !wasCancelled && !hadError
					? extractPendingShellCommands(accumulatedText)
					: [];

				// `M6.23` — prefer the CLI's own reported cost (Claude); fall back to a local estimate
				// from token counts when the CLI never reports a dollar figure (Codex) and the active
				// model is recognized. Never overwrites a real reported value.
				if (turnUsage && typeof turnUsage.costUsd !== 'number' && this.selectedModel !== 'auto') {
					const estimatedCostUsd = estimateTurnCostUsd(this.selectedModel, turnUsage);
					if (typeof estimatedCostUsd === 'number') {
						turnUsage = { ...turnUsage, costUsd: estimatedCostUsd, costIsEstimated: true };
					}
				}

				if (accumulatedText.trim().length > 0 || usedTools.length > 0 || taskProgress || fileWriteGate || (inlineDiffs && inlineDiffs.length > 0)) {
					await this.sessionStore.appendMessage(session, {
						role: 'assistant',
						agentId,
						mode: this.mode,
						content: accumulatedText || this.summarizeToolsFallback(usedTools),
						thought: accumulatedThought || undefined,
						tools: usedTools.length > 0 ? usedTools : undefined,
						telemetry: turnUsage,
						toolTimeline: toolTimeline.length > 0 ? toolTimeline : undefined,
						appliedSteering: appliedSteering.length > 0 ? appliedSteering : undefined,
						taskProgress,
						approvalGate: !wasCancelled && !hadError ? options?.nextApprovalGate : undefined,
						fileWriteGate,
						inlineDiffs: inlineDiffs && inlineDiffs.length > 0 ? inlineDiffs : undefined,
						pendingShellCommands: pendingShellCommands.length > 0 ? pendingShellCommands : undefined,
						elapsedMs,
						totalTokens,
						checkpointId,
					});
				}

				// Release cross-window execution lease before draining any queued follow-up turns (M6.31).
				await releaseLeaseOnce();

				this.postMessage({ type: 'streamEnd' });

				// Start Cursor-style Diff Review session (M6.1) for all non-denied edits in this turn.
				// Auto-opens the Git-style `Before ↔ Agent Edit` diff editor with Accept/Reject controls
				// in both `supervised` and `acceptFileChanges` modes (only `approveForMe` stays silent).
				if (fileWriteReview && fileWriteReview.diffEntries.length > 0 && checkpointId) {
					const autoOpen = Boolean(fileWriteGate) || this.autonomy !== 'approveForMe';
					if (this.reviewSessionService) {
						try {
							await this.reviewSessionService.startReview(cwd, session.id, checkpointId, fileWriteReview.diffEntries, autoOpen);
						} catch (err) {
							const detail = err instanceof Error ? err.message : String(err);
							this.outputChannel.appendLine(`[Review] Failed to start diff review session: ${detail}`);
						}
					} else if (fileWriteGate && fileWriteGate.files.length > 0) {
						void this.openEditedFilesForReview(cwd, fileWriteGate.files.slice(0, 3));
					}
				}

				await this.refreshChangedFiles();
				if (this.changedFiles.length === 0 && fileWriteReview && fileWriteReview.changedFiles.length > 0) {
					this.changedFiles = fileWriteReview.changedFiles;
					this.postState();
				}

				if (!wasCancelled && workspaceHooks.length > 0) {
					void this.runStopHooks(workspaceHooks, cwd, session.id);
				}

				if (!wasCancelled && !hadError) {
					// Reconcile synced prompt queues so items queued from another window drain immediately.
					await this.sessionStore.reconcileSyncNow();
					this.promptQueue.replaceAll(this.sessionStore.getSyncedPromptQueues());
					const nextQueuedSessionId = this.promptQueue.size(session.id) > 0
						? session.id
						: this.sessionStore.listSessions().find(s => this.promptQueue.size(s.id) > 0)?.id;
					if (nextQueuedSessionId) {
						queueMicrotask(() => {
							void this.drainPromptQueue(nextQueuedSessionId);
						});
					}
				}

				// Background notification (`M6.21`): the user may have switched to another session
				// (or closed the panel) while this one kept streaming concurrently.
				if (!wasCancelled) {
					const stillActiveId = this.sessionStore.getActiveSession(this.runtimeManager.getActiveAgentId(), this.mode, this.autonomy).id;
					if (stillActiveId !== session.id) {
						this.notifyBackgroundSessionFinished(session.id, session.title, hadError, Boolean(fileWriteGate));
					}
				}
			}

			return runSucceeded;
		} finally {
			await releaseLeaseOnce();
		}
	}

	private async drainPromptQueue(sessionId: string): Promise<void> {
		if (this.isSessionRunning(sessionId)) {
			return;
		}
		const target = this.sessionStore.selectSession(sessionId);
		if (!target) {
			this.promptQueue.clear(sessionId);
			await this.sessionStore.syncPromptQueue(sessionId, []);
			return;
		}
		const next = this.sessionStore.hasActiveMultiWindowSync()
			? await this.sessionStore.shiftSyncedPrompt(sessionId)
			: this.promptQueue.shift(sessionId);
		if (this.sessionStore.hasActiveMultiWindowSync()) {
			this.promptQueue.replaceAll(this.sessionStore.getSyncedPromptQueues());
		}
		if (!next) {
			this.postState();
			return;
		}
		this.mode = target.mode;
		this.autonomy = target.autonomy;
		// Always replace attachments with the queued turn's snapshot so draft composer attachments never leak.
		this.attachments = [...next.attachments];
		this.postState();
		await this.runPrompt(next.prompt);
	}

	private async runPreToolUseHook(
		hooks: readonly HookDefinition[],
		toolName: string,
		cwd: string,
		sessionId: string,
		turnCts?: vscode.CancellationTokenSource,
	): Promise<void> {
		const result = await runHooksForTrigger(hooks, 'PreToolUse', { cwd, session_id: sessionId, tool_name: toolName }, { matchInput: toolName, runCommand: this.runGatedHookCommand });
		this.logHookWarnings(result.warnings);
		if (result.blocked) {
			// This session may already have moved on to a newer turn (new `turnCts`) by the time
			// this async hook result comes back — never cancel a turn that isn't the one that
			// triggered it (`M6.21`: each session's token is now independent).
			if (turnCts && this.runningSessions.get(sessionId) !== turnCts) {
				return;
			}
			this.outputChannel.appendLine(`[Hooks] PreToolUse "${result.blockedBy?.name}" denied tool "${toolName}" — cancelling the run.`);
			this.postMessage({ type: 'streamError', content: vscode.l10n.t('Hook "{0}" blocked tool "{1}"; stopping the agent.', result.blockedBy?.name ?? '?', toolName) });
			this.cancelRun(sessionId);
		}
		for (const agentAction of result.agentActions) {
			this.queuedHookPrompts.push(agentAction.prompt);
		}
	}

	private async runPostToolUseHook(hooks: readonly HookDefinition[], toolName: string, cwd: string, sessionId: string): Promise<void> {
		const result = await runHooksForTrigger(hooks, 'PostToolUse', { cwd, session_id: sessionId, tool_name: toolName }, { matchInput: toolName, runCommand: this.runGatedHookCommand });
		this.logHookWarnings(result.warnings);
		for (const action of result.agentActions) {
			this.queuedHookPrompts.push(action.prompt);
		}
	}

	private async runStopHooks(hooks: readonly HookDefinition[], cwd: string, sessionId: string): Promise<void> {
		const selected = selectHooksForTrigger(hooks, 'Stop');
		for (const hook of selected) {
			if (hook.action.type === 'command' && hook.action.confirm) {
				await this.runStopHookWithConfirm(hook, cwd, sessionId);
				continue;
			}
			if (hook.action.type === 'command' && hook.action.command) {
				const outcome = await this.runGatedHookCommand(hook.action.command, { cwd, session_id: sessionId, hook_event_name: 'Stop' }, hook.timeout);
				if (outcome.kind === 'warn') {
					this.logHookWarnings([{ hook, message: outcome.stderr || `Hook "${hook.name}" exited with code ${outcome.exitCode}.` }]);
				}
			} else if (hook.action.type === 'agent' && hook.action.prompt) {
				this.queuedHookPrompts.push(hook.action.prompt);
			}
		}

		await this.drainQueuedHookPrompts();
	}

	private async drainQueuedHookPrompts(): Promise<void> {
		if (this.queuedHookPrompts.length === 0) {
			return;
		}
		// `runBatchPrompt` always targets the active session, so only that session's run state matters here.
		const activeAgent = this.runtimeManager.getActiveAgentId();
		const activeSessionId = this.sessionStore.getActiveSession(activeAgent, this.mode, this.autonomy).id;
		if (this.runningSessions.has(activeSessionId)) {
			return;
		}
		const next = this.queuedHookPrompts.shift()!;
		await this.runBatchPrompt(next, vscode.l10n.t('🪝 Hook follow-up'));
	}

	private async runStopHookWithConfirm(hook: HookDefinition, cwd: string, sessionId: string): Promise<void> {
		const confirm = hook.action.confirm!;
		const picked = await vscode.window.showInformationMessage(
			confirm.question,
			{ modal: false },
			...confirm.options.map(o => o.label),
		);
		const option = confirm.options.find(o => o.label === picked);
		if (!option) {
			return;
		}
		const command = option.run ?? hook.action.command;
		if (!command) {
			return;
		}
		const outcome = await this.runGatedHookCommand(command, { cwd, session_id: sessionId, hook_event_name: 'Stop' }, hook.timeout);
		if (outcome.kind === 'warn') {
			this.logHookWarnings([{ hook, message: outcome.stderr || `Hook "${hook.name}" exited with code ${outcome.exitCode}.` }]);
		}
	}

	private logHookWarnings(warnings: readonly { hook: HookDefinition; message: string }[]): void {
		for (const w of warnings) {
			this.outputChannel.appendLine(`[Hooks] "${w.hook.name}" (${w.hook.trigger}): ${w.message}`);
		}
	}

	private async saveLearnedSteeringRule(ruleText: string): Promise<void> {
		if (!vscode.workspace.isTrusted) {
			vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before writing rules to .tarot/steering/.'));
			return;
		}
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!root) {
			return;
		}
		const steeringDir = path.join(root, '.tarot', 'steering');
		const filePath = path.join(steeringDir, 'pbt-rules.md');
		await fs.mkdir(steeringDir, { recursive: true });
		let existing = '';
		try {
			existing = await fs.readFile(filePath, 'utf8');
		} catch {
			existing = `---\ninclusion: always\n---\n\n# Learned Correctness & PBT Rules\n\n`;
		}
		const entry = `- ${ruleText.replace(/\r?\n/g, ' ')}\n`;
		await fs.writeFile(filePath, existing.endsWith('\n') ? `${existing}${entry}` : `${existing}\n${entry}`, 'utf8');
		vscode.window.showInformationMessage(vscode.l10n.t('Saved learned rule to .tarot/steering/pbt-rules.md.'));
	}

	/**
	 * Some CLIs close a turn with a `result.response`/equivalent that is genuinely empty even
	 * after real tool calls (confirmed with `agy`: 6 tool calls, no closing text) — the generic
	 * "no additional output" placeholder then reads as if nothing happened, when the collapsed
	 * "N tool calls" disclosure the user has to expand is the only trace of real work. Synthesize
	 * a one-line summary from the tool labels instead whenever there is at least one.
	 */
	private summarizeToolsFallback(usedTools: readonly string[]): string {
		if (usedTools.length === 0) {
			return vscode.l10n.t('(Run completed with no additional output.)');
		}
		const maxShown = 5;
		const shown = usedTools.slice(0, maxShown).join(', ');
		return usedTools.length > maxShown
			? vscode.l10n.t('Completed {0} action(s): {1}, and {2} more.', usedTools.length, shown, usedTools.length - maxShown)
			: vscode.l10n.t('Completed {0} action(s): {1}.', usedTools.length, shown);
	}

	private async refreshAvailableModels(): Promise<void> {
		this.availableModels = await this.runtimeManager.listModelsForAgent();
		if (
			this.selectedModel !== 'auto'
			&& this.availableModels.length > 0
			&& !this.availableModels.some(m => m.id === this.selectedModel)
		) {
			const staleModel = this.selectedModel;
			this.selectedModel = 'auto';
			await this.context.globalState.update(SELECTED_MODEL_STATE_KEY, 'auto');
			this.outputChannel.appendLine(
				`[AgentPanel] Saved model "${staleModel}" is no longer offered by ${this.runtimeManager.getActiveAgentId()}; falling back to Auto.`,
			);
		}
	}

	private async refreshDynamicCatalogs(): Promise<void> {
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		const snapshot = await resolveDynamicCatalogs(
			{
				discoverCustomAgents: (wsRoot, trusted) => this.customAgentService.discover(wsRoot, trusted),
				discoverSkills: (wsRoot, trusted) => this.skillsService.discover(wsRoot, trusted),
				discoverSteering: (wsRoot) => this.steeringService.discover(wsRoot, { trusted: vscode.workspace.isTrusted }),
			},
			{ workspaceRoot: root, trusted: vscode.workspace.isTrusted },
		);
		this.agentProfiles = snapshot.agentProfiles;
		this.manualSteeringCommands = snapshot.manualSteeringCommands;
		this.slashCommands = snapshot.slashCommands;
	}

	/**
	 * Post-hoc `fs_write` enforcement for a completed turn (gap found in code review,
	 * 2026-11-22): `fs_write` was defined in the policy schema but never evaluated anywhere, so
	 * nothing ever actually gated what a BYOA agent wrote to disk. Tarot cannot deny the write
	 * before it happens (`policyEngine.ts::getEnforcementKind`), but it CAN enforce the final
	 * state — every file this turn's checkpoint diff shows as changed is evaluated: `deny`
	 * reverts it immediately and silently (logged, not surfaced as a card — the policy already
	 * said no), `ask` surfaces a real approval card naming the files, with a revert path that
	 * actually works (`checkpointService.restoreCheckpointFiles`, scoped to exactly those files).
	 */
	private async openEditedFilesForReview(cwd: string, relativePaths: readonly string[]): Promise<void> {
		let isGitRepo = false;
		try {
			await fs.access(path.join(cwd, '.git'));
			isGitRepo = true;
		} catch {
			isGitRepo = false;
		}
		for (const rel of relativePaths) {
			try {
				const matched = this.changedFiles.find(f => f.relativePath === rel);
				if (isGitRepo && matched && matched.status === 'M') {
					await this.gitReviewService.openFileDiff(cwd, rel, 'M');
				} else {
					const absPath = path.join(cwd, rel);
					await fs.access(absPath);
					const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(absPath));
					await vscode.window.showTextDocument(doc, { preview: false, preserveFocus: true });
				}
			} catch {
				// Best-effort: skip deleted or unreadable files
			}
		}
	}

	private async reviewFileWritesForTurn(
		cwd: string,
		sessionId: string,
		checkpointId: string,
	): Promise<{ gate?: FileWriteApprovalGate; changedFiles: ChangedFileInfo[]; diffEntries: CheckpointDiffEntry[] } | undefined> {
		const activeProfile = this.agentProfiles.find(p => p.id === this.activeProfileId);
		return reviewFileWritesForTurn(
			{ checkpointService: this.checkpointService, permissionsService: this.permissionsService, outputChannel: this.outputChannel },
			{ cwd, sessionId, checkpointId, profilePermissions: activeProfile?.permissions, autonomy: this.autonomy, headless: false },
		);
	}

	/**
	 * Surfaces `.tarot/specs/**` content automatically, the same way Steering is auto-resolved,
	 * so a plain chat turn is aware of an existing Spec instead of asking questions the user
	 * already answered in requirements.md (gap found in code review, 2026-11-22). Prefers the
	 * Spec that owns the active editor's file; falls back to the only Spec in the workspace when
	 * there is exactly one; with 2+ unrelated Specs, lists their names instead of guessing which
	 * one applies.
	 */
	private async resolveActiveSpecContext(root: string): Promise<string | undefined> {
		const specs = await this.specService.listSpecs(root);
		if (specs.length === 0) {
			return undefined;
		}
		const activeFilePath = vscode.window.activeTextEditor?.document.uri.fsPath;
		const activeSpec = activeFilePath
			? specs.find(s => activeFilePath === s.dirPath || activeFilePath.startsWith(s.dirPath + path.sep))
			: undefined;
		const target = activeSpec ?? (specs.length === 1 ? specs[0] : undefined);
		if (target) {
			const loaded = await this.specService.loadSpecContext(target.dirPath);
			return loaded.contextText;
		}
		const list = specs.map(s => `- ${s.slug} (${s.taskSummary.done}/${s.taskSummary.total} tasks)`).join('\n');
		return `Multiple Specs exist in this workspace and none matches the active editor. Ask the user which one applies instead of assuming:\n${list}`;
	}

	private postState(): void {
		const activeAgentId = this.runtimeManager.getActiveAgentId();
		const activeSession = this.sessionStore.getActiveSession(activeAgentId, this.mode, this.autonomy);
		const sessions = this.sessionStore.listSessions().map(s => ({
			id: s.id,
			title: s.title,
			mode: s.mode,
			isRunning: this.isSessionRunning(s.id),
		}));

		const meter = computeContextMeter(activeSession.messages, this.attachments);
		this.postMessage({
			type: 'state',
			agents: this.runtimeManager.getStatuses(),
			activeAgentId,
			models: this.availableModels,
			selectedModel: this.selectedModel,
			selectedEffort: this.selectedEffort,
			mode: this.mode,
			activeProfileId: this.activeProfileId,
			agentProfiles: this.agentProfiles.map(p => ({ id: p.id, name: p.name, description: p.description, origin: p.origin })),
			autonomy: this.autonomy,
			permissionEnforcement: { kind: getEnforcementKind(activeAgentId), detail: describeAdvisoryTranslation(activeAgentId) },
			isFocusMode: this.isFocusMode,
			plainTextMode: vscode.workspace.getConfiguration('tarot.accessibility').get<boolean>('plainTextMode', false),
			isRunning: this.isSessionRunning(activeSession.id),
			runningSessionIds: this.getRunningSessionIds(),
			activeSessionId: activeSession.id,
			sessions,
			attachments: this.attachments.map(a => ({ kind: a.kind, label: a.label, previewDataUrl: a.previewDataUrl })),
			promptQueue: this.promptQueue.toViewItems(activeSession.id),
			autoActiveFile: this.getActiveAutoChip(),
			manualSteeringCommands: this.manualSteeringCommands,
			slashCommands: this.slashCommands,
			changedFiles: this.changedFiles,
			pendingReviewFiles: this.reviewSessionService?.getPendingFiles().map(f => f.relativePath) ?? [],
			pendingDiagnosticErrorCount: this.reviewSessionService?.getPendingDiagnosticErrors().length ?? 0,
			messages: activeSession.messages,
			contextPercent: meter.percent,
			contextUsedTokens: meter.usedTokens,
			contextWindowTokens: meter.windowTokens,
			contextIsReal: meter.isRealTokens,
		});
		this.stateChangeListener?.();
	}

	private postMessage(payload: Record<string, unknown>): void {
		if (this.view) {
			void this.view.webview.postMessage(payload);
		}
		if (this.editorPanel) {
			void this.editorPanel.webview.postMessage(payload);
		}
		const msgType = typeof payload.type === 'string' ? payload.type : '';
		if (this.streamEventListener && msgType.startsWith('stream')) {
			this.streamEventListener(payload);
		}
	}

	private buildHtml(webview: vscode.Webview): string {
		return buildAgentPanelHtml(webview, this.extensionUri);
	}

	private changedFilesRefreshTimer: ReturnType<typeof setTimeout> | undefined;

	private scheduleRefreshChangedFiles(delayMs = 200): void {
		if (this.changedFilesRefreshTimer) {
			clearTimeout(this.changedFilesRefreshTimer);
		}
		this.changedFilesRefreshTimer = setTimeout(() => {
			this.changedFilesRefreshTimer = undefined;
			void this.refreshChangedFiles();
		}, delayMs);
	}

	dispose(): void {
		if (this.changedFilesRefreshTimer) {
			clearTimeout(this.changedFilesRefreshTimer);
			this.changedFilesRefreshTimer = undefined;
		}
		this.cancelAllRuns();
		this.editorPanel?.dispose();
		this.editorPanel = undefined;
		for (const d of this.disposables) {
			d.dispose();
		}
	}
}
