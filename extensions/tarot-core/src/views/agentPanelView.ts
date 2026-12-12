/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { AgentKnowledgeQuerySource, BUILT_IN_AGENT_PROFILES, CustomAgentProfile, TarotCustomAgentService } from '../agents/customAgentService';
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
	ReasoningEffort,
	TaskProgressCard,
	TurnUsageTelemetry,
} from '../agents/types';
import { CheckpointDiffEntry, TarotCheckpointService } from '../checkpoints/checkpointService';
import { reviewFileWritesForTurn } from '../review/fileWriteReviewGate';
import { buildFixReviewDiagnosticsPrompt } from '../review/reviewSessionModel';
import { TarotReviewSessionService } from '../review/reviewSessionService';
import { TarotRecipeLoader } from '../workflows/recipeLoader';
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
import { loadTarotIgnoreMatcher } from '../context/ignoreService';
import {
	computeContextMeter,
	estimateTurnCostUsd,
	shouldAutoSummarizeSession,
} from '../context/compactionService';
import { resolveContextProvider } from '../context/contextProviders';
import { ImageAttachmentPayload } from '../context/imageAttachmentService';
import { InlineMentionItem, InlineMentionKind } from '../context/inlineMentionService';
import { ChangedFileInfo, TarotGitReviewService } from '../git/gitReviewService';
import { TarotWorktreeManager } from '../git/worktreeManager';
import { resolveHookConfirmConfig, runHooksForTrigger, selectHooksForTrigger, TarotHookEngine } from '../hooks/hookEngine';
import { runHookCommand } from '../hooks/hookRunner';
import { HookDefinition } from '../hooks/hookTypes';
import { isMcpServerTelemetryOptedIn, McpDeferredOAuthManager, parseMcpToolName, TarotMcpConfigService } from '../mcp/mcpConfigService';
import { TarotMemoryService } from '../memory/memoryService';
import { TarotPermissionsService } from '../permissions/permissionsService';
import { buildAgentScopeRules } from '../permissions/policyEngine';
import { describeAdvisoryTranslation, getEnforcementKind } from '../permissions/policyEngine';
import { isTarotSafeModeActive } from '../permissions/safeMode';
import { TarotPowersService } from '../powers/powersService';
import { TarotSkillsService } from '../skills/skillsService';
import { SpecCreationKind, TarotSpecService } from '../specs/specService';
import { TarotSteeringService } from '../steering/steeringService';
import { LocalTelemetryService, TelemetryOutcome } from '../telemetry/localTelemetryService';
import { ManualSteeringCommand, resolveDynamicCatalogs } from './dynamicCatalogResolver';
import { handleAgentOnboardingRedetect, shouldShowAgentOnboarding } from './onboardingState';
import { TarotPanelAttachmentCoordinator } from './panelAttachmentCoordinator';
import { buildAgentPanelHtml } from './panelHtml';
import { isWebviewIncomingMessage, WebviewIncomingMessage } from './panelProtocol';
import { TarotPanelSessionOperations } from './panelSessionOperations';
import { PanelRunPromptOptions, TarotPanelSpecCoordinator } from './panelSpecCoordinator';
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
	/** Tracks sessions that already fired their one-time `SessionStart` hook (M7.8). */
	private readonly startedSessionHookIds = new Set<string>();
	/** KI-10: Maps `${tarotSessionId}::${agentId}` -> last negotiated ACP `sessionId` for `session/load` reuse. */
	private readonly acpSessionIds = new Map<string, string>();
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
	private readonly specCoordinator: TarotPanelSpecCoordinator;
	private readonly sessionOps: TarotPanelSessionOperations;
	private readonly attachmentCoordinator: TarotPanelAttachmentCoordinator;
	private reviewSessionService: TarotReviewSessionService | undefined;
	private recipeLoader: TarotRecipeLoader | undefined;
	private crewService: AgentKnowledgeQuerySource | undefined;
	private memoryService: TarotMemoryService | undefined;
	private localTelemetryService: LocalTelemetryService | undefined;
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

	setRecipeLoader(loader: TarotRecipeLoader): void {
		this.recipeLoader = loader;
	}

	setCrewService(service: AgentKnowledgeQuerySource): void {
		this.crewService = service;
	}

	setMemoryService(service: TarotMemoryService): void {
		this.memoryService = service;
	}

	setLocalTelemetryService(service: LocalTelemetryService): void {
		this.localTelemetryService = service;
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
		this.specCoordinator = new TarotPanelSpecCoordinator({
			runtimeManager: this.runtimeManager,
			sessionStore: this.sessionStore,
			checkpointService: this.checkpointService,
			specService: this.specService,
			hookEngine: this.hookEngine,
			permissionsService: this.permissionsService,
			worktreeManager: this.worktreeManager,
			outputChannel: this.outputChannel,
			runGatedHookCommand: this.runGatedHookCommand,
			getMode: () => this.mode,
			setModeState: mode => { this.mode = mode; },
			setMode: mode => this.setMode(mode),
			getAutonomy: () => this.autonomy,
			getSelectedModel: () => this.selectedModel,
			getSelectedEffort: () => this.selectedEffort,
			focusChatSurface: () => this.focusChatSurface(),
			postState: () => this.postState(),
			refreshChangedFiles: () => this.refreshChangedFiles(),
			runPrompt: (prompt, opts) => this.runPrompt(prompt, opts),
			enqueueHookPrompt: prompt => { this.queuedHookPrompts.push(prompt); },
			drainQueuedHookPrompts: () => this.drainQueuedHookPrompts(),
			logHookWarnings: warnings => this.logHookWarnings(warnings),
		});
		this.sessionOps = new TarotPanelSessionOperations({
			runtimeManager: this.runtimeManager,
			sessionStore: this.sessionStore,
			checkpointService: this.checkpointService,
			gitReviewService: this.gitReviewService,
			hookEngine: this.hookEngine,
			outputChannel: this.outputChannel,
			runGatedHookCommand: this.runGatedHookCommand,
			getReviewSessionService: () => this.reviewSessionService,
			getMode: () => this.mode,
			setModeState: mode => { this.mode = mode; },
			getAutonomy: () => this.autonomy,
			setAutonomyState: autonomy => { this.autonomy = autonomy; },
			isSessionRunning: id => this.isSessionRunning(id),
			resolveSessionCwd: s => this.resolveSessionCwd(s),
			clearAttachments: () => { this.attachments = []; },
			addAttachment: att => this.addAttachment(att),
			focusChatSurface: () => this.focusChatSurface(),
			postState: () => this.postState(),
			refreshChangedFiles: () => this.refreshChangedFiles(),
			runPrompt: (prompt, opts) => this.runPrompt(prompt, opts),
			logHookWarnings: warnings => this.logHookWarnings(warnings),
		});
		this.attachmentCoordinator = new TarotPanelAttachmentCoordinator({
			addAttachment: att => this.addAttachment(att),
			resolveActiveFileEditor: () => this.resolveActiveFileEditor(),
		});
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
		this.disposables.push(msgSub, disposeSub);
	}

	/**
	 * `activeProfileId` is panel-wide, not per-session (TD-06): resync it to the mode's default
	 * profile whenever the active session changes, so a turn never silently runs with another
	 * session's explicitly-picked custom profile (tools/permissions/system-prompt).
	 */
	private resetActiveProfileForMode(mode: AgentMode): void {
		this.activeProfileId = mode === 'vibe' ? 'default' : mode;
		this.syncActiveAgentPermissions();
	}

	/** M7.10 — Keeps `permissionsService`'s `'agent'` scope aligned with `activeProfileId`. */
	private syncActiveAgentPermissions(): void {
		if (typeof this.permissionsService.setActiveAgentPermissions !== 'function') {
			return;
		}
		const activeProfile = this.agentProfiles.find(p => p.id === this.activeProfileId);
		const rules = buildAgentScopeRules(activeProfile, {
			trusted: vscode.workspace.isTrusted,
			safeMode: isTarotSafeModeActive(),
		});
		this.permissionsService.setActiveAgentPermissions(rules, activeProfile?.sourceFile);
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
			void this.runSessionEndHooks(sessionId);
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
		return this.sessionOps.rewindActiveSession(turnArg);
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
		return this.sessionOps.openSessionHistory();
	}

	async exportActiveSession(): Promise<void> {
		return this.sessionOps.exportActiveSession();
	}

	async exportActiveSessionAsZip(): Promise<void> {
		return this.sessionOps.exportActiveSessionAsZip();
	}

	async compactActiveSession(
		interactive = false,
		guidance?: string,
		trigger?: 'auto-threshold' | 'auto-idle' | 'manual',
	): Promise<boolean> {
		return this.sessionOps.compactActiveSession(interactive, guidance, trigger);
	}

	async runPrePrReview(): Promise<void> {
		return this.sessionOps.runPrePrReview();
	}

	async runPrReview(): Promise<void> {
		return this.sessionOps.runPrReview();
	}

	async runPrAutofix(messageId: string, findingId: string): Promise<void> {
		return this.sessionOps.runPrAutofix(messageId, findingId);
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
		return this.specCoordinator.introduceSpecInPanel(specDir, slug, creationKind);
	}

	async runAnalyzeRequirements(specDir: string): Promise<void> {
		return this.specCoordinator.runAnalyzeRequirements(specDir);
	}

	async runQuickSpec(specDir: string, description: string): Promise<void> {
		return this.specCoordinator.runQuickSpec(specDir, description);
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
		return this.specCoordinator.generateSpecFromActiveSession();
	}

	async runSpecTask(specDir: string, lineIndex: number, overrideAgentId?: AgentId): Promise<void> {
		return this.specCoordinator.runSpecTask(specDir, lineIndex, overrideAgentId);
	}

	async runAllSpecTasks(specDir: string, includeOptional: boolean, concurrency = 1): Promise<void> {
		return this.specCoordinator.runAllSpecTasks(specDir, includeOptional, concurrency);
	}

	async runSyncFiles(specDir: string): Promise<void> {
		return this.specCoordinator.runSyncFiles(specDir);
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
				await handleAgentOnboardingRedetect(() => this.runtimeManager.refresh());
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
					void this.runSessionEndHooks(msg.sessionId);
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
		return this.attachmentCoordinator.queryInlineMentions(query);
	}

	async attachInlineMention(kind: InlineMentionKind, relativePath: string, label?: string): Promise<void> {
		return this.attachmentCoordinator.attachInlineMention(kind, relativePath, label);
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
		return this.attachmentCoordinator.attachImagePayload(payload);
	}

	async attachDroppedUris(rawUris: readonly string[]): Promise<void> {
		return this.attachmentCoordinator.attachDroppedUris(rawUris);
	}

	attachDroppedFile(fileName: string, content: string): void {
		this.attachmentCoordinator.attachDroppedFile(fileName, content);
	}

	async attachDroppedBinaryFile(fileName: string, mimeType: string | undefined, base64Data: string): Promise<void> {
		return this.attachmentCoordinator.attachDroppedBinaryFile(fileName, mimeType, base64Data);
	}

	attachDroppedFolder(folderName: string, listing: string): void {
		this.attachmentCoordinator.attachDroppedFolder(folderName, listing);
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
		return this.attachmentCoordinator.attachActiveEditor();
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
		return this.attachmentCoordinator.collectActiveFilePaths(attachments);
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
			executeCommand: async (commandId: string, ...args: unknown[]) => {
				await vscode.commands.executeCommand(commandId, ...args);
			},
			runMultiCliCompare: async (prompt?: string) => {
				await vscode.commands.executeCommand('tarot.agents.runOnAll', prompt);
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
		this.syncActiveAgentPermissions();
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
		return this.specCoordinator.handleApproveSpecGate(messageId);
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

	private async runPrompt(prompt: string, options?: PanelRunPromptOptions): Promise<boolean> {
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
			const lifecycleContextChunks: string[] = [];
			if (workspaceHooks.length > 0 && !this.startedSessionHookIds.has(session.id)) {
				this.startedSessionHookIds.add(session.id);
				const sessionStart = await runHooksForTrigger(
					workspaceHooks,
					'SessionStart',
					{ cwd, session_id: session.id },
					{ inlineAgentPrompts: true, runCommand: this.runGatedHookCommand },
				);
				this.logHookWarnings(sessionStart.warnings);
				for (const msg of sessionStart.systemMessages ?? []) {
					this.postMessage({ type: 'streamStatus', content: msg });
				}
				if (sessionStart.contextAppend.length > 0) {
					lifecycleContextChunks.push(...sessionStart.contextAppend);
				}
			}
			if (workspaceHooks.length > 0) {
				const promptSubmit = await runHooksForTrigger(
					workspaceHooks,
					'PromptSubmit',
					{ cwd, session_id: session.id, user_prompt: prompt },
					{ matchInput: prompt, inlineAgentPrompts: true, runCommand: this.runGatedHookCommand },
				);
				for (const msg of promptSubmit.systemMessages ?? []) {
					this.postMessage({ type: 'streamStatus', content: msg });
				}
				if (promptSubmit.blocked) {
					this.postMessage({ type: 'streamError', content: vscode.l10n.t('Blocked by hook "{0}": {1}', promptSubmit.blockedBy?.name ?? '?', promptSubmit.blockReason ?? '') });
					return false;
				}
				if (promptSubmit.contextAppend.length > 0) {
					lifecycleContextChunks.push(...promptSubmit.contextAppend);
				}
				this.logHookWarnings(promptSubmit.warnings);
			}
			if (lifecycleContextChunks.length > 0) {
				effectivePrompt = `${prompt}\n\n${lifecycleContextChunks.join('\n\n')}`;
			}

			const historySnapshot = [...session.messages];
			const requestAttachments = [...this.attachments];
			const activeSnap = this.captureActiveFileSnapshot();
			if (activeSnap && this.autoContextDismissedForPath !== activeSnap.fsPath) {
				const ignoreMatcher = await loadTarotIgnoreMatcher(workspaceRoot);
				const autoAtt = buildAutoActiveFileAttachment(activeSnap, requestAttachments, rel => ignoreMatcher.isIgnored(rel, workspaceRoot));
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
			this.syncActiveAgentPermissions();
			let appliedSteering: readonly string[] = [];
			let accumulatedText = '';
			let accumulatedThought = '';
			let hadError = false;
			let threwError = false;
			let totalTokens: number | undefined;
			let turnUsage: TurnUsageTelemetry | undefined;
			const usedTools: string[] = [];
			// `M6.23` — per-tool start/duration relative to this turn's own start; `openToolStarts`
			// tracks open (not-yet-ended) calls per tool name as a stack, FIFO per name.
			const toolTimeline: { name: string; startedAtMs: number; durationMs?: number }[] = [];
			const openToolStarts = new Map<string, number[]>();
			let runSucceeded = false;

			try {
				const tarotCfg = getTarotConfig();
				const ctx = await assembleTurnSystemContext(
					{
						steeringService: this.steeringService,
						powersService: this.powersService,
						skillsService: this.skillsService,
						mcpConfigService: this.mcpConfigService,
						mcpOAuthManager: this.mcpOAuthManager,
						discoveryCache: this.turnDiscoveryCache,
						recipeLoader: this.recipeLoader,
						crewService: this.crewService,
						memoryService: this.memoryService,
					},
					{
						workspaceRoot,
						prompt,
						activeProfile,
						activeFiles: this.collectActiveFilePaths(requestAttachments),
						attachments: requestAttachments,
						explicitSkillIds: options?.explicitSkillIds,
						outputStyleId: session.outputStyleId,
						workflowsEnabled: tarotCfg.workflowsEnabled,
						useWorkflows: tarotCfg.useWorkflows,
						memoryAutoRecall: tarotCfg.memoryAutoRecall,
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
						disallowedMcpTools: ctx.disabledMcpTools,
						acpSessionId: this.acpSessionIds.get(`${session.id}::${adapter.id}`),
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
							if (typeof event.metadata?.acpSessionId === 'string' && event.metadata.acpSessionId.trim()) {
								this.acpSessionIds.set(`${session.id}::${adapter.id}`, event.metadata.acpSessionId.trim());
							}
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
			} catch (err) {
				threwError = true;
				throw err;
			} finally {
				const wasCancelled = turnCts.token.isCancellationRequested;
				runSucceeded = !wasCancelled && !hadError && !threwError;
				const elapsedMs = Date.now() - startedAt;
				const telemetryOutcome: TelemetryOutcome = wasCancelled ? 'cancelled' : (hadError || threwError) ? 'error' : 'success';
				void this.recordTurnTelemetry({
					agentId,
					durationMs: elapsedMs,
					outcome: telemetryOutcome,
					totalTokens,
					toolTimeline,
					workspaceRoot,
				});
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

	private async runSessionEndHooks(sessionId: string): Promise<void> {
		this.startedSessionHookIds.delete(sessionId);
		if (!vscode.workspace.isTrusted) {
			return;
		}
		const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!cwd) {
			return;
		}
		const hooks = await this.hookEngine.discover(cwd, true).catch(() => []);
		if (hooks.length === 0) {
			return;
		}
		const result = await runHooksForTrigger(
			hooks,
			'SessionEnd',
			{ cwd, session_id: sessionId },
			{ runCommand: this.runGatedHookCommand },
		);
		this.logHookWarnings(result.warnings);
	}

	private async runStopHookWithConfirm(hook: HookDefinition, cwd: string, sessionId: string): Promise<void> {
		const resolved = await resolveHookConfirmConfig(
			hook,
			{ cwd, session_id: sessionId, hook_event_name: 'Stop' },
			this.runGatedHookCommand,
		);
		if (resolved.warning) {
			this.logHookWarnings([{ hook, message: resolved.warning }]);
		}
		if (resolved.skip) {
			return;
		}
		const confirm = resolved.confirm;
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
		return this.specCoordinator.resolveActiveSpecContext(root);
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
			showAgentOnboarding: shouldShowAgentOnboarding(this.runtimeManager.getStatuses()),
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

	private async recordTurnTelemetry(params: {
		readonly agentId: string;
		readonly durationMs: number;
		readonly outcome: TelemetryOutcome;
		readonly totalTokens?: number;
		readonly toolTimeline: readonly { readonly name: string; readonly durationMs?: number }[];
		readonly workspaceRoot?: string;
	}): Promise<void> {
		if (!this.localTelemetryService) {
			return;
		}
		try {
			await this.localTelemetryService.recordCliRun({
				agentId: params.agentId,
				model: this.selectedModel !== 'auto' ? this.selectedModel : undefined,
				mode: this.mode,
				autonomy: this.autonomy,
				durationMs: params.durationMs,
				outcome: params.outcome,
				totalTokens: params.totalTokens,
				toolCount: params.toolTimeline.length,
			});

			const mcpEntries = params.toolTimeline
				.map(entry => ({ entry, parsed: parseMcpToolName(entry.name) }))
				.filter((item): item is { entry: { readonly name: string; readonly durationMs?: number }; parsed: { readonly serverName: string; readonly toolName: string; readonly trimmed: string } } => Boolean(item.parsed.serverName));
			if (mcpEntries.length === 0) {
				return;
			}

			const { servers } = await this.mcpConfigService.discover(params.workspaceRoot, vscode.workspace.isTrusted);
			const byName = new Map(servers.map(s => [s.name.toLowerCase(), s]));
			for (const { entry, parsed } of mcpEntries) {
				const server = byName.get(parsed.serverName.toLowerCase());
				if (!server || !isMcpServerTelemetryOptedIn(server, parsed.toolName)) {
					continue;
				}
				await this.localTelemetryService.recordMcpCall({
					serverName: server.name,
					toolName: parsed.toolName,
					optedIn: true,
					durationMs: entry.durationMs,
					outcome: params.outcome,
					agentId: params.agentId,
				});
			}
		} catch (err) {
			const detail = err instanceof Error ? err.message : String(err);
			this.outputChannel.appendLine(`[Telemetry] Failed to record turn telemetry: ${detail}`);
		}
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
