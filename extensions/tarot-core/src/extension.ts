/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { TarotCustomAgentService, upgradeLegacyAgentJson } from './agents/customAgentService';
import { buildDoctorReportMarkdown, DoctorReportEnvironment } from './agents/doctorReport';
import { MultiRunCandidateInput, TarotMultiRunCoordinator } from './agents/multiRun';
import { execSimple, resolveBinaryPath } from './agents/processRunner';
import { AgentRuntimeManager } from './agents/runtimeManager';
import { TarotSessionStore } from './agents/sessionStore';
import { AgentId } from './agents/types';
import { TarotCheckpointService } from './checkpoints/checkpointService';
import { registerCrewAutomationCommands } from './commands/crewAutomationCommands';
import { registerCrewCommands } from './commands/crewCommands';
import {
	buildNlHookPrompt,
	buildNlSchedulePrompt,
	writeValidatedHookFile,
	writeValidatedScheduleFile,
} from './commands/nlConfigGenerator';
import { registerNlToShellCommand } from './commands/nlToShellCommand';
import { registerPowersAndSkillsCommands } from './commands/powersAndSkillsCommands';
import { registerScheduleAndLessonsCommands } from './commands/scheduleAndLessonsCommands';
import { registerSpecCommands } from './commands/specCommands';
import { registerWorkflowCommands } from './commands/workflowCommands';
import { setKiroInteropEnabled } from './config/kiroInterop';
import { getAutocompleteConfig, getTarotConfig } from './config/tarotConfig';
import { TarotAppsAndRemoteService } from './crew/appsAndRemoteService';
import { TarotCrewService } from './crew/crewService';
import { TarotDevServerService } from './crew/devServerService';
import { TarotGatewayService } from './crew/gatewayService';
import { TarotHeartbeatService } from './crew/heartbeatService';
import {
	buildFimPrompt,
	buildFimRequestUrl,
	buildOllamaRequestBody,
	buildOpenAiCompatibleRequestBody,
	extractFimContextWindow,
	parseOllamaResponseText,
	parseOpenAiCompatibleResponseText,
	sanitizeFimCompletion,
} from './editors/fimCompletionProvider';
import { buildSelectionActionPrompt } from './editors/inlineEditHelpers';
import { TarotInlineEditService } from './editors/inlineEditService';
import { TarotCodeActionProvider } from './editors/tarotCodeActionProvider';
import { buildTerminalFixPrompt, TerminalErrorContext } from './editors/terminalQuickFixModel';
import {
	TAROT_TERMINAL_FIX_COMMAND,
	TAROT_TERMINAL_QUICK_FIX_ID,
	TarotTerminalQuickFixProvider,
} from './editors/terminalQuickFixProvider';
import { TAROT_GIT_HEAD_SCHEME, TarotGitHeadContentProvider, TarotGitReviewService } from './git/gitReviewService';
import { TarotWorktreeManager } from './git/worktreeManager';
import {
	buildExternalTriggerPrompt,
	createEmptyExternalTriggerCheckpoint,
	ExternalTriggerMatch,
	extractMentionedComments,
	formatPendingPublishPreview,
	parseGithubComments,
	recordProcessedComments,
} from './integrations/externalTriggerListener';
import {
	detectGitPushTransition,
	expandGitHookPrompt,
	GitEventSnapshot,
	KeyedHookQueue,
	runGitEventHooks,
	runHooksForTrigger,
	TarotHookEngine,
} from './hooks/hookEngine';
import { GitHookTrigger, HookTrigger, isGitHookTrigger, normalizeTrigger } from './hooks/hookTypes';
import { TarotMcpCatalogService } from './mcp/mcpCatalogService';
import {
	expandApprovedMcpEnvVars,
	isMcpToolDisabled,
	McpDeferredOAuthManager,
	partitionReadyAndPendingMcpServers,
	setApprovedMcpEnvVars,
	TarotMcpConfigService,
} from './mcp/mcpConfigService';
import { exportTarotWorkspace, importExternalWorkspaceToTarot } from './interop/workspaceMigration';
import { TarotMemoryService } from './memory/memoryService';
import { TarotPermissionsService } from './permissions/permissionsService';
import {
	applyExternalPermissionsImport,
	getDefaultExternalUserPermissionsPath,
	previewExternalPermissionsImport,
} from './permissions/externalPermissionsImporter';
import { createAcpApprovalBridge, PermissionDecisionSource, PermissionRequestHookCallback } from './agents/permissionBridge';
import { SAFE_MODE_ENV_VAR, setTarotSafeModeController, TarotSafeModeController } from './permissions/safeMode';
import { buildBwrapSpawnSpec, DEFAULT_LINUX_SANDBOX_CONFIG, setLinuxSandboxConfig } from './permissions/sandboxRunner';
import { TarotTrustService } from './permissions/trustService';
import { TarotPowersService } from './powers/powersService';
import { TarotScheduleService } from './schedule/scheduleService';
import { TarotSkillsService } from './skills/skillsService';
import { SpecMarkdownReviewCodeLensProvider } from './specs/markdownReviewCodeLensProvider';
import { TarotSpecService } from './specs/specService';
import { SpecTaskCodeLensProvider } from './specs/taskCodeLensProvider';
import { SpecTaskDecorator } from './specs/taskDecorations';
import { SteeringInclusion, TarotSteeringService } from './steering/steeringService';
import { LocalTelemetryService } from './telemetry/localTelemetryService';
import { TarotAgentPanelProvider } from './views/agentPanelView';
import { openAiToolsControlCenter } from './views/aiToolsControlCenter';
import { CrewAutomationTreeProvider } from './views/crewAutomationView';
import {
	CrewmatesTreeProvider,
	CrewMemoryKnowledgeTreeProvider,
	CrewSchedulesTreeProvider,
	CrewTasksTreeProvider,
} from './views/crewView';
import { TarotFocusModeManager } from './views/focusModeView';
import { validateLocalPreviewUrl } from './views/browserPreviewModel';
import { TarotBrowserPreviewManager } from './views/browserPreviewPanel';
import { AvailablePowersTreeProvider, InstalledPowersTreeProvider } from './views/powersView';
import { RecipesTreeProvider, TarotRecipePreviewPanel } from './views/recipesView';
import { SessionsTreeProvider } from './views/sessionsView';
import { CustomAgentsTreeProvider, SkillsTreeProvider } from './views/skillsAndAgentsView';
import { TarotSubagentsDagPanel } from './views/subagentsPanel';
import { TarotMultiRunPanel } from './views/multiRunPanel';
import { HooksTreeProvider, LocalAgentsTreeProvider, McpServersTreeProvider, SpecsTreeProvider, SteeringTreeProvider } from './views/tarotSidebarViews';
import {
	TAROT_CHECKPOINT_BEFORE_SCHEME,
	TarotCheckpointBeforeContentProvider,
	TarotReviewSessionService,
} from './review/reviewSessionService';
import {
	TarotHookCustomEditorProvider,
	TarotHookVisualEditorPanel,
	TarotMcpCustomEditorProvider,
	TarotMcpVisualEditorPanel,
	TarotScheduleCustomEditorProvider,
	TarotScheduleVisualEditorPanel,
} from './views/visualConfigEditors';
import { WorkflowRunsTreeProvider } from './views/workflowRunsView';
import { TarotRecipeLoader } from './workflows/recipeLoader';
import { TarotWorkflowRunStore } from './workflows/runStore';
import { TarotWorkflowEngine } from './workflows/workflowEngine';

let outputChannel: vscode.OutputChannel | undefined;
let activeLocalTelemetryService: LocalTelemetryService | undefined;

async function ensureWorkspaceFolder(): Promise<string | undefined> {
	const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
	if (!root) {
		vscode.window.showWarningMessage(vscode.l10n.t('Open a folder/workspace in Tarot IDE to create artifacts under .tarot/.'));
	}
	return root;
}

class TarotEmptyContentProvider implements vscode.TextDocumentContentProvider {
	provideTextDocumentContent(): string {
		return '';
	}
}

function delayOrCancel(ms: number, token: vscode.CancellationToken): Promise<void> {
	if (ms <= 0) {
		return Promise.resolve();
	}
	return new Promise(resolve => {
		const timer = setTimeout(resolve, ms);
		const sub = token.onCancellationRequested(() => {
			clearTimeout(timer);
			sub.dispose();
			resolve();
		});
	});
}

async function requestOllamaFim(endpoint: string, model: string, prefix: string, suffix: string, signal: AbortSignal): Promise<string> {
	const res = await fetch(buildFimRequestUrl(endpoint, 'ollama'), {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(buildOllamaRequestBody(model, buildFimPrompt(prefix, suffix, model))),
		signal,
	});
	return res.ok ? parseOllamaResponseText(await res.json()) : '';
}

async function requestOpenAiCompatibleFim(endpoint: string, model: string, prefix: string, suffix: string, signal: AbortSignal): Promise<string> {
	const res = await fetch(buildFimRequestUrl(endpoint, 'openai-compatible'), {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(buildOpenAiCompatibleRequestBody(model, prefix, suffix)),
		signal,
	});
	return res.ok ? parseOpenAiCompatibleResponseText(await res.json()) : '';
}

/**
 * Ghost-text Tab Autocomplete (`M6.22`) — 100% opt-in (`tarot.autocomplete.enabled`, default
 * `false`) and 100% local: the configured endpoint is validated with the same loopback-only
 * check as Live Browser Preview (`M6.15`, `validateLocalPreviewUrl`) before every request, so
 * this can never silently call out to a public model API regardless of what a workspace or
 * user setting tries to point it at.
 */
const tarotFimCompletionProvider: vscode.InlineCompletionItemProvider = {
	async provideInlineCompletionItems(document, position, _context, token) {
		const cfg = getAutocompleteConfig();
		if (!cfg.enabled || !vscode.workspace.isTrusted) {
			return undefined;
		}

		const endpointCheck = validateLocalPreviewUrl(cfg.endpoint);
		if (!endpointCheck.ok) {
			return undefined;
		}

		await delayOrCancel(cfg.debounceMs, token);
		if (token.isCancellationRequested) {
			return undefined;
		}

		const offset = document.offsetAt(position);
		const { prefix, suffix } = extractFimContextWindow(document.getText(), offset, cfg.maxContextChars);

		const controller = new AbortController();
		const cancelSub = token.onCancellationRequested(() => controller.abort());
		try {
			const text = cfg.provider === 'ollama'
				? await requestOllamaFim(endpointCheck.normalizedUrl, cfg.model, prefix, suffix, controller.signal)
				: await requestOpenAiCompatibleFim(endpointCheck.normalizedUrl, cfg.model, prefix, suffix, controller.signal);
			if (token.isCancellationRequested) {
				return undefined;
			}
			const cleaned = sanitizeFimCompletion(text, suffix);
			if (!cleaned) {
				return undefined;
			}
			return [new vscode.InlineCompletionItem(cleaned, new vscode.Range(position, position))];
		} catch {
			return undefined;
		} finally {
			cancelSub.dispose();
		}
	},
};

export function activate(context: vscode.ExtensionContext): void {
	outputChannel = vscode.window.createOutputChannel('Tarot IDE');
	outputChannel.appendLine('Tarot Core extension activated.');

	const localTelemetryService = new LocalTelemetryService({
		onWarn: msg => outputChannel?.appendLine(msg),
	});
	activeLocalTelemetryService = localTelemetryService;
	void localTelemetryService.enforceRetention().catch(err => {
		outputChannel?.appendLine(`[Telemetry] Retention check failed: ${err instanceof Error ? err.message : String(err)}`);
	});

	// M6.33: Safe Mode controller — boots active on `TAROT_SAFE_MODE=1` or `tarot.safeMode: true`,
	// disabling AGENTS.md/Steering, Hooks, MCP, Skills, Powers, and Custom Agents until explicit confirmation.
	const initialSafeModeSetting = vscode.workspace.getConfiguration('tarot').get<boolean>('safeMode', false);
	const safeModeController = new TarotSafeModeController({
		env: process.env,
		settingEnabled: initialSafeModeSetting,
	});
	setTarotSafeModeController(safeModeController);
	context.subscriptions.push(new vscode.Disposable(() => setTarotSafeModeController(undefined)));
	if (safeModeController.isActive()) {
		outputChannel.appendLine(`[SafeMode] Booted in Safe Mode (source=${safeModeController.getState().source}). AGENTS.md, Steering, Hooks, MCP, and Skills are disabled.`);
	}

	// KI-01, KI-19 & KI-22: Sync pure config mirrors for external interop, MCP env allowlist, and Linux OS sandbox.
	setKiroInteropEnabled(getTarotConfig().externalToolsInteropEnabled);
	setApprovedMcpEnvVars(getTarotConfig().approvedMcpEnvVars);
	setLinuxSandboxConfig(getTarotConfig().sandbox);
	context.subscriptions.push(
		vscode.workspace.onDidChangeConfiguration(e => {
			if (e.affectsConfiguration('tarot.interop.externalTools.enabled')) {
				setKiroInteropEnabled(getTarotConfig().externalToolsInteropEnabled);
			}
			if (e.affectsConfiguration('tarot.mcp.approvedEnvVars')) {
				setApprovedMcpEnvVars(getTarotConfig().approvedMcpEnvVars);
			}
			if (e.affectsConfiguration('tarot.sandbox')) {
				setLinuxSandboxConfig(getTarotConfig().sandbox);
			}
		}),
		new vscode.Disposable(() => {
			setKiroInteropEnabled(true);
			setApprovedMcpEnvVars([]);
			setLinuxSandboxConfig(DEFAULT_LINUX_SANDBOX_CONFIG);
		}),
	);

	const trustService = new TarotTrustService();
	const permissionsService = new TarotPermissionsService(trustService, outputChannel, safeModeController);
	const mcpConfigService = new TarotMcpConfigService();
	const mcpCatalogService = new TarotMcpCatalogService();
	const mcpOAuthManager = new McpDeferredOAuthManager(context.secrets);

	const runPermissionRequestHooks: PermissionRequestHookCallback = async (toolName, _capability, target) => {
		if (!vscode.workspace.isTrusted) {
			return { blocked: false };
		}
		const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!cwd) {
			return { blocked: false };
		}
		const hooks = await hookEngine.discover(cwd, true).catch(() => []);
		if (hooks.length === 0) {
			return { blocked: false };
		}
		const summary = await runHooksForTrigger(
			hooks,
			'PermissionRequest',
			{ cwd, tool_name: toolName, file_path: target },
			{
				matchInput: toolName,
				runCommand: permissionsService.createGatedRunCommand(outputChannel!, { headless: true }),
			},
		);
		for (const w of summary.warnings) {
			outputChannel!.appendLine(`[Hooks] "${w.hook.name}" (PermissionRequest): ${w.message}`);
		}
		if (summary.blocked) {
			outputChannel!.appendLine(`[Hooks] PermissionRequest "${summary.blockedBy?.name}" denied "${toolName}": ${summary.blockReason ?? ''}`);
			return { blocked: true, reason: summary.blockReason };
		}
		return { blocked: false };
	};

	const permissionBridgeSource: PermissionDecisionSource = {
		evaluate: (capability, value) => permissionsService.evaluate(capability, value),
		evaluateShellCommand: command => permissionsService.evaluateShellCommand(command),
		promptApproval: (capability, description, matchPatterns) => permissionsService.promptApproval(capability, description, matchPatterns),
		onPermissionRequest: runPermissionRequestHooks,
		isMcpToolDisabled: async toolName => {
			const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			const { servers } = await mcpConfigService.discover(cwd, vscode.workspace.isTrusted).catch(() => ({ servers: [] }));
			return isMcpToolDisabled(toolName, servers).disabled;
		},
	};

	const runtimeManager = new AgentRuntimeManager(context, outputChannel, {
		// M7.3 + M7.8 + KI-16: real pre-write/pre-command approval bridge with PermissionRequest hooks & MCP disabledTools.
		evaluatePermission: createAcpApprovalBridge(permissionBridgeSource),
		getMcpServers: async cwd => {
			if (!vscode.workspace.isTrusted) {
				return [];
			}
			const { servers } = await mcpConfigService.discover(cwd, vscode.workspace.isTrusted);
			// M6.28: Exclude OAuth servers still awaiting sign-in so they never block ready MCPs.
			const { ready } = partitionReadyAndPendingMcpServers(servers, s => mcpOAuthManager.getStatus(s));
			const acpServers: Record<string, unknown>[] = [];
			const sandboxNetworkDecision = await permissionsService.evaluate('sandbox_network', cwd).catch(() => ({ effect: 'ask' }));
			const allowSandboxNet = sandboxNetworkDecision.effect === 'allow';
			for (const s of ready) {
				if (s.transport === 'stdio' && s.command) {
					const envExpanded = expandApprovedMcpEnvVars(s.env);
					const wrapped = buildBwrapSpawnSpec(s.command, s.args ?? [], {
						cwd,
						allowNetwork: allowSandboxNet,
					});
					if (wrapped.blocked) {
						outputChannel?.appendLine(`[Sandbox] Skipping MCP server "${s.name}": ${wrapped.reason}`);
						continue;
					}
					acpServers.push({
						name: s.name,
						command: wrapped.bin,
						args: [...wrapped.args],
						env: Object.entries(envExpanded.resolved).map(([name, value]) => ({ name, value })),
						...(s.timeoutMs ? { timeout: s.timeoutMs } : {}),
					});
				} else if (s.transport === 'remote' && s.url) {
					const headersExpanded = expandApprovedMcpEnvVars(s.headers);
					acpServers.push({
						name: s.name,
						type: s.transportSubtype ?? 'http',
						url: s.url,
						headers: Object.entries(headersExpanded.resolved).map(([name, value]) => ({ name, value })),
						...(s.timeoutMs ? { timeout: s.timeoutMs } : {}),
					});
				}
			}
			return acpServers;
		},
	}, permissionBridgeSource);
	const sessionStore = new TarotSessionStore();
	const checkpointService = new TarotCheckpointService();
	const steeringService = new TarotSteeringService();
	const specService = new TarotSpecService();
	const gitReviewService = new TarotGitReviewService();
	const worktreeManager = new TarotWorktreeManager();
	const skillsService = new TarotSkillsService();
	const customAgentService = new TarotCustomAgentService();
	const powersService = new TarotPowersService(skillsService);
	const recipeLoader = new TarotRecipeLoader(path.join(context.extensionUri.fsPath, 'recipes'));
	const workflowRunStore = new TarotWorkflowRunStore();
	const workflowEngine = new TarotWorkflowEngine(workflowRunStore);
	const scheduleService = new TarotScheduleService();
	const crewService = new TarotCrewService();
	const memoryService = new TarotMemoryService();
	const heartbeatService = new TarotHeartbeatService();
	const gatewayService = new TarotGatewayService();
	const appsAndRemoteService = new TarotAppsAndRemoteService();
	const hookEngine = new TarotHookEngine((filePath, errors) => {
		for (const err of errors) {
			outputChannel!.appendLine(`[Hooks] ${filePath}: ${err}`);
		}
		const openLabel = vscode.l10n.t('Open File');
		void vscode.window.showWarningMessage(
			vscode.l10n.t('{0} error(s) loading hooks from {1} — see the Tarot IDE output channel for details.', errors.length, path.basename(filePath)),
			openLabel,
		).then(choice => {
			if (choice === openLabel) {
				void vscode.workspace.openTextDocument(filePath).then(doc => vscode.window.showTextDocument(doc));
			}
		});
	});
	const fileHookQueue = new KeyedHookQueue(250);
	const specCodeLensProvider = new SpecTaskCodeLensProvider();
	const markdownReviewCodeLensProvider = new SpecMarkdownReviewCodeLensProvider();
	const specTaskDecorator = new SpecTaskDecorator();

	// Left Sidebar (Kiro-style) TreeViews
	const specsProvider = new SpecsTreeProvider(specService, context.extensionUri);
	const hooksProvider = new HooksTreeProvider(hookEngine, context.extensionUri);
	const steeringProvider = new SteeringTreeProvider(steeringService, context.extensionUri);
	const agentsProvider = new LocalAgentsTreeProvider(runtimeManager, context.extensionUri);
	const mcpProvider = new McpServersTreeProvider(mcpConfigService, context.extensionUri, mcpCatalogService, mcpOAuthManager);
	const workflowRunsProvider = new WorkflowRunsTreeProvider(workflowRunStore, context.extensionUri);
	const recipesProvider = new RecipesTreeProvider(recipeLoader, context.extensionUri);
	const installedPowersProvider = new InstalledPowersTreeProvider(powersService, context.extensionUri);
	const availablePowersProvider = new AvailablePowersTreeProvider(powersService, context.extensionUri);
	const skillsProvider = new SkillsTreeProvider(skillsService, powersService, context.extensionUri);
	const customAgentsProvider = new CustomAgentsTreeProvider(customAgentService, context.extensionUri);
	const crewmatesProvider = new CrewmatesTreeProvider(crewService, context.extensionUri);
	const crewTasksProvider = new CrewTasksTreeProvider(crewService, context.extensionUri);
	const crewMemoryKnowledgeProvider = new CrewMemoryKnowledgeTreeProvider(crewService);
	const crewSchedulesProvider = new CrewSchedulesTreeProvider(scheduleService, context.extensionUri);
	const crewAutomationProvider = new CrewAutomationTreeProvider(heartbeatService, gatewayService, appsAndRemoteService);

	// Right Secondary Side Bar (Kiro-style) Agent Panel
	const agentPanelProvider = new TarotAgentPanelProvider(
		context,
		context.extensionUri,
		runtimeManager,
		sessionStore,
		checkpointService,
		steeringService,
		specService,
		gitReviewService,
		hookEngine,
		permissionsService,
		worktreeManager,
		skillsService,
		customAgentService,
		powersService,
		mcpConfigService,
		outputChannel,
		mcpOAuthManager,
	);
	agentPanelProvider.setLocalTelemetryService(localTelemetryService);

	const sessionsProvider = new SessionsTreeProvider(
		sessionStore,
		context.extensionUri,
		() => agentPanelProvider.getRunningSessionIds(),
	);

	const focusModeManager = new TarotFocusModeManager(
		context.extensionUri,
		sessionStore,
		runtimeManager,
		sessionsProvider,
		worktreeManager,
		specService,
		gitReviewService,
		workflowRunStore,
		{
			sendPrompt: async prompt => { await agentPanelProvider.sendOrQueuePrompt(prompt); },
			cancelRun: () => agentPanelProvider.cancelActiveRun(),
			newSession: mode => agentPanelProvider.createNewSession(mode),
			selectSession: async sessionId => { await agentPanelProvider.openSessionById(sessionId); },
			deleteSession: async sessionId => agentPanelProvider.deleteSessionById(sessionId),
			getQueuedPromptCount: sessionId => agentPanelProvider.getQueuedPromptCount(sessionId),
			selectAgent: async agentId => { await runtimeManager.setActiveAgent(agentId); },
			setMode: async mode => { await agentPanelProvider.setMode(mode); },
			setAutonomy: autonomy => agentPanelProvider.setAutonomy(autonomy),
			pickContext: async () => { await agentPanelProvider.pickContextFromUi(); },
			openFileDiff: async relativePath => { await agentPanelProvider.openChangedFileDiff(relativePath); },
			getRunningSessionIds: () => agentPanelProvider.getRunningSessionIds(),
			getActiveMode: () => agentPanelProvider.getMode(),
			getActiveAutonomy: () => agentPanelProvider.getAutonomy(),
			getSlashCommands: () => agentPanelProvider.getSlashCommands(),
			runSlashCommand: async rawCmd => { await agentPanelProvider.runSlashCommand(rawCmd); },
			getAttachments: () => agentPanelProvider.getAttachments(),
			attachImage: payload => agentPanelProvider.attachImagePayload(payload),
			attachDroppedUris: uris => agentPanelProvider.attachDroppedUris(uris),
			attachDroppedFile: (fileName, content) => agentPanelProvider.attachDroppedFile(fileName, content),
			attachDroppedBinaryFile: (fileName, mimeType, base64Data) => agentPanelProvider.attachDroppedBinaryFile(fileName, mimeType, base64Data),
			attachDroppedFolder: (folderName, listing) => agentPanelProvider.attachDroppedFolder(folderName, listing),
			removeAttachment: index => agentPanelProvider.removeAttachmentAt(index),
			queryMentions: query => agentPanelProvider.queryInlineMentions(query),
			attachMention: (kind, relativePath, label) => agentPanelProvider.attachInlineMention(kind, relativePath, label),
		},
		context.globalState,
	);

	const browserPreviewManager = new TarotBrowserPreviewManager(
		context.extensionUri,
		{
			attachPreviewContext: attachment => agentPanelProvider.attachExternalContext(attachment),
			outputChannel,
		},
	);
	context.subscriptions.push(browserPreviewManager);

	agentPanelProvider.setFocusModeHooks(
		() => focusModeManager.toggle(),
		() => {
			sessionsProvider.refresh();
			focusModeManager.schedulePostState();
		},
		payload => focusModeManager.postStreamEvent(payload),
		() => focusModeManager.isOpen(),
	);

	const focusModeStatusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 95);
	focusModeStatusBar.text = `$(layout-centered) ${vscode.l10n.t('Focus Mode')}`;
	focusModeStatusBar.tooltip = vscode.l10n.t('Toggle Tarot Agent Focus Mode (Ctrl+Shift+M)');
	focusModeStatusBar.command = 'tarot.agent.toggleFocusMode';
	focusModeStatusBar.show();

	// M6.33: Persistent high-visibility Status Bar indicator while Safe Mode is active.
	const safeModeStatusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 1000);
	safeModeStatusBar.command = 'tarot.safeMode.toggle';
	safeModeStatusBar.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
	const updateSafeModeStatusBar = () => {
		const st = safeModeController.getState();
		if (st.active) {
			safeModeStatusBar.text = `$(shield) ${vscode.l10n.t('Tarot Safe Mode')}`;
			safeModeStatusBar.tooltip = st.envActivated
				? vscode.l10n.t('Tarot Safe Mode is active (started via {0}). AGENTS.md, Steering, Hooks, MCP, and Skills are disabled. Click to exit.', SAFE_MODE_ENV_VAR)
				: vscode.l10n.t('Tarot Safe Mode is active. AGENTS.md, Steering, Hooks, MCP, and Skills are disabled. Click to exit.');
			safeModeStatusBar.show();
		} else {
			safeModeStatusBar.hide();
		}
	};
	updateSafeModeStatusBar();
	context.subscriptions.push(safeModeStatusBar);

	const subagentsDagPanel = new TarotSubagentsDagPanel(runtimeManager, outputChannel, checkpointService, permissionsService, hookEngine, steeringService);
	const multiRunCoordinator = new TarotMultiRunCoordinator(worktreeManager);
	const multiRunPanel = new TarotMultiRunPanel(multiRunCoordinator, permissionsService, outputChannel);
	const recipePreviewPanel = new TarotRecipePreviewPanel(() => recipesProvider.refresh());
	const hookVisualEditor = new TarotHookVisualEditorPanel(() => hooksProvider.refresh());
	const scheduleVisualEditor = new TarotScheduleVisualEditorPanel(scheduleService, () => crewSchedulesProvider.refresh());
	const mcpVisualEditor = new TarotMcpVisualEditorPanel(mcpConfigService, () => mcpProvider.refresh(), mcpOAuthManager);
	const checkpointBeforeProvider = new TarotCheckpointBeforeContentProvider();
	const reviewSessionService = new TarotReviewSessionService(
		checkpointService,
		checkpointBeforeProvider,
		() => agentPanelProvider.refreshChangedFiles(),
	);
	agentPanelProvider.setReviewSessionService(reviewSessionService);
	agentPanelProvider.setRecipeLoader(recipeLoader);
	agentPanelProvider.setCrewService(crewService);
	agentPanelProvider.setMemoryService(memoryService);
	const inlineEditService = new TarotInlineEditService({
		runtimeManager,
		checkpointService,
		permissionsService,
		reviewSessionService,
		outputChannel,
	});
	const codeActionRegistration = vscode.languages.registerCodeActionsProvider(
		{ scheme: 'file' },
		new TarotCodeActionProvider(),
		{ providedCodeActionKinds: TarotCodeActionProvider.providedCodeActionKinds },
	);
	let terminalQuickFixRegistration: vscode.Disposable | undefined;
	if (typeof vscode.window.registerTerminalQuickFixProvider === 'function') {
		try {
			terminalQuickFixRegistration = vscode.window.registerTerminalQuickFixProvider(
				TAROT_TERMINAL_QUICK_FIX_ID,
				new TarotTerminalQuickFixProvider(),
			);
		} catch (err) {
			outputChannel.appendLine(`[TerminalQuickFix] Skipping registration: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	// M6.22 — Tab Autocomplete (Ghost-Text FIM): always registered, but 100% opt-in and a no-op
	// unless `tarot.autocomplete.enabled` is explicitly turned on by the user.
	const fimCompletionRegistration = vscode.languages.registerInlineCompletionItemProvider(
		{ pattern: '**' },
		tarotFimCompletionProvider,
	);
	const autocompleteStatusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 94);
	autocompleteStatusBar.command = 'tarot.autocomplete.toggle';
	const refreshAutocompleteStatusBar = () => {
		const enabled = getAutocompleteConfig().enabled;
		autocompleteStatusBar.text = enabled ? '$(sparkle) FIM' : '$(circle-slash) FIM';
		autocompleteStatusBar.tooltip = enabled
			? vscode.l10n.t('Tarot Tab Autocomplete is on (local FIM) — click to turn off')
			: vscode.l10n.t('Tarot Tab Autocomplete is off (opt-in, local-only) — click to turn on');
	};
	refreshAutocompleteStatusBar();
	autocompleteStatusBar.show();
	const autocompleteConfigSub = vscode.workspace.onDidChangeConfiguration(e => {
		if (e.affectsConfiguration('tarot.autocomplete.enabled')) {
			refreshAutocompleteStatusBar();
		}
	});
	const autocompleteToggleCommand = vscode.commands.registerCommand('tarot.autocomplete.toggle', async () => {
		const cfg = vscode.workspace.getConfiguration('tarot.autocomplete');
		await cfg.update('enabled', !getAutocompleteConfig().enabled, vscode.ConfigurationTarget.Global);
	});
	const accessibilityPlainTextToggleCommand = vscode.commands.registerCommand('tarot.accessibility.togglePlainTextMode', async () => {
		const cfg = vscode.workspace.getConfiguration('tarot.accessibility');
		const next = !cfg.get<boolean>('plainTextMode', false);
		await cfg.update('plainTextMode', next, vscode.ConfigurationTarget.Global);
		vscode.window.showInformationMessage(
			next
				? vscode.l10n.t('Tarot Plain-Text Accessibility Mode enabled.')
				: vscode.l10n.t('Tarot Plain-Text Accessibility Mode disabled.'),
		);
	});
	const devServerService = new TarotDevServerService();
	const devServerTerminals = new Map<string, vscode.Terminal>();
	const terminalCloseSub = vscode.window.onDidCloseTerminal(term => {
		for (const [id, t] of devServerTerminals.entries()) {
			if (t === term) {
				devServerTerminals.delete(id);
			}
		}
	});

	// M6.25 — Background Agents via External Trigger (@tarot mentions). In-memory for this IDE
	// session only (no persisted checkpoint across restarts) and manual-check-only by design: no
	// periodic timer is started here, even when the capability below is allowed — see
	// EVOLUTION_PLAN_V2.md for why automatic background polling is intentionally out of scope.
	let externalTriggerCheckpoint = createEmptyExternalTriggerCheckpoint(new Date().toISOString());
	interface PendingExternalPublish {
		readonly match: ExternalTriggerMatch;
		readonly worktreeBranch: string;
		readonly sessionId: string;
		readonly responseText: string;
	}
	const pendingExternalPublishes: PendingExternalPublish[] = [];

	async function reviewPendingExternalPublishes(): Promise<void> {
		if (pendingExternalPublishes.length === 0) {
			vscode.window.showInformationMessage(vscode.l10n.t('No pending external-trigger responses to review.'));
			return;
		}
		const picked = await vscode.window.showQuickPick(
			pendingExternalPublishes.map((p, idx) => ({
				label: vscode.l10n.t('#{0} by @{1}', p.match.issueOrPrNumber, p.match.author),
				description: p.worktreeBranch,
				idx,
			})),
			{ title: vscode.l10n.t('Tarot — Pending External-Trigger Responses') },
		);
		if (!picked) {
			return;
		}
		const pending = pendingExternalPublishes[picked.idx];
		const doc = await vscode.workspace.openTextDocument({
			language: 'markdown',
			content: formatPendingPublishPreview(pending.match, pending.responseText, pending.worktreeBranch),
		});
		await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true });

		// Re-checked here (not just in checkExternalTriggersNow): trust could have been revoked
		// between preparing this response and reviewing it.
		if (!vscode.workspace.isTrusted) {
			vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before publishing to GitHub.'));
			return;
		}

		const publishLabel = vscode.l10n.t('Post Reply to GitHub');
		const confirm = await vscode.window.showWarningMessage(
			vscode.l10n.t('Post this response as a comment on issue/PR #{0}? This publishes to a remote GitHub repository.', pending.match.issueOrPrNumber),
			{ modal: true },
			publishLabel,
		);
		if (confirm !== publishLabel) {
			return;
		}
		const root = await ensureWorkspaceFolder();
		const ghBin = root ? await resolveBinaryPath('gh') : undefined;
		if (!root || !ghBin) {
			return;
		}
		const commentRes = await execSimple(
			ghBin,
			['-C', root, 'issue', 'comment', String(pending.match.issueOrPrNumber), '--body', pending.responseText || vscode.l10n.t('(no response generated)')],
			20_000,
		);
		if (commentRes.exitCode !== 0) {
			vscode.window.showErrorMessage(vscode.l10n.t('Failed to post comment: {0}', commentRes.stderr.trim()));
			return;
		}
		const stillPendingIdx = pendingExternalPublishes.indexOf(pending);
		if (stillPendingIdx !== -1) {
			pendingExternalPublishes.splice(stillPendingIdx, 1);
		}
		vscode.window.showInformationMessage(vscode.l10n.t('Posted the reply to issue/PR #{0}.', pending.match.issueOrPrNumber));
	}

	async function checkExternalTriggersNow(): Promise<void> {
		if (!vscode.workspace.isTrusted) {
			vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before checking external triggers.'));
			return;
		}
		const decision = await permissionsService.evaluate('external_trigger', 'github-mention', { headless: true });
		if (decision.effect !== 'allow') {
			vscode.window.showWarningMessage(
				vscode.l10n.t('External triggers (@tarot mentions) are disabled by default. Add an explicit "external_trigger": "allow" rule to permissions.yaml to enable them.'),
			);
			return;
		}
		const root = await ensureWorkspaceFolder();
		if (!root) {
			return;
		}
		const ghBin = await resolveBinaryPath('gh');
		if (!ghBin) {
			vscode.window.showWarningMessage(vscode.l10n.t('The gh CLI is required for external triggers.'));
			return;
		}

		const res = await execSimple(ghBin, ['-C', root, 'api', 'repos/{owner}/{repo}/issues/comments?sort=created&direction=desc&per_page=50'], 20_000);
		if (res.exitCode !== 0) {
			outputChannel!.appendLine(`[ExternalTrigger] gh api failed: ${res.stderr.trim()}`);
			vscode.window.showErrorMessage(vscode.l10n.t('Could not fetch GitHub comments (is this a GitHub repository and is gh authenticated?).'));
			return;
		}
		let rawComments: unknown;
		try {
			rawComments = JSON.parse(res.stdout);
		} catch {
			return;
		}

		const matches = extractMentionedComments(parseGithubComments(rawComments), {
			alreadyProcessedIds: new Set(externalTriggerCheckpoint.processedCommentIds),
		}).slice(0, 3); // cap how many are acted on per check — keeps surprise bounded

		externalTriggerCheckpoint = recordProcessedComments(externalTriggerCheckpoint, matches.map(m => m.id), new Date().toISOString());

		if (matches.length === 0) {
			vscode.window.showInformationMessage(vscode.l10n.t('No new @tarot mentions found.'));
			return;
		}

		await vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('Tarot — running {0} external-trigger session(s)...', matches.length) },
			async () => {
				for (const match of matches) {
					const worktree = await worktreeManager.createWorktree(root, `extrig-${match.id}`);
					if (!worktree) {
						outputChannel!.appendLine(`[ExternalTrigger] Failed to create an isolated worktree for comment ${match.id}; skipping.`);
						continue;
					}
					const prompt = buildExternalTriggerPrompt(match);
					const title = vscode.l10n.t('External: #{0} by @{1}', match.issueOrPrNumber, match.author);
					const result = await agentPanelProvider.runExternalTriggerSession(prompt, worktree.path, title);
					pendingExternalPublishes.push({
						match,
						worktreeBranch: worktree.branch,
						sessionId: result.sessionId,
						responseText: result.responseText,
					});
				}
			},
		);

		const reviewLabel = vscode.l10n.t('Review & Publish');
		const choice = await vscode.window.showInformationMessage(
			vscode.l10n.t('Prepared {0} response(s) to @tarot mention(s). Nothing was published yet.', matches.length),
			reviewLabel,
		);
		if (choice === reviewLabel) {
			await reviewPendingExternalPublishes();
		}
	}

	context.subscriptions.push(
		focusModeStatusBar,
		codeActionRegistration,
		fimCompletionRegistration,
		autocompleteStatusBar,
		autocompleteConfigSub,
		autocompleteToggleCommand,
		accessibilityPlainTextToggleCommand,
		...(terminalQuickFixRegistration ? [terminalQuickFixRegistration] : []),
		registerNlToShellCommand({ runtimeManager, permissionsService, outputChannel }),
		subagentsDagPanel,
		multiRunPanel,
		recipePreviewPanel,
		hookVisualEditor,
		scheduleVisualEditor,
		mcpVisualEditor,
		checkpointBeforeProvider,
		reviewSessionService,
		vscode.workspace.registerTextDocumentContentProvider(
			TAROT_CHECKPOINT_BEFORE_SCHEME,
			checkpointBeforeProvider,
		),
		vscode.languages.registerCodeLensProvider({ scheme: 'file' }, reviewSessionService),
		vscode.commands.registerCommand('tarot.review.open', async () => {
			if (!reviewSessionService.hasPendingReview()) {
				vscode.window.showInformationMessage(vscode.l10n.t('No pending agent file changes to review.'));
				return;
			}
			await reviewSessionService.openActiveDiff();
		}),
		vscode.commands.registerCommand('tarot.review.acceptFile', async (arg?: string | vscode.Uri) => {
			await reviewSessionService.acceptFile(arg);
		}),
		vscode.commands.registerCommand('tarot.review.rejectFile', async (arg?: string | vscode.Uri) => {
			await reviewSessionService.rejectFile(arg);
		}),
		vscode.commands.registerCommand('tarot.review.acceptHunk', async (relativePath?: string, hunkIndex?: number) => {
			if (typeof relativePath === 'string' && typeof hunkIndex === 'number') {
				await reviewSessionService.acceptHunk(relativePath, hunkIndex);
			}
		}),
		vscode.commands.registerCommand('tarot.review.rejectHunk', async (relativePath?: string, hunkIndex?: number) => {
			if (typeof relativePath === 'string' && typeof hunkIndex === 'number') {
				await reviewSessionService.rejectHunk(relativePath, hunkIndex);
			}
		}),
		vscode.commands.registerCommand('tarot.review.acceptAll', async () => {
			await reviewSessionService.acceptAll();
		}),
		vscode.commands.registerCommand('tarot.review.rejectAll', async () => {
			await reviewSessionService.rejectAll();
		}),
		vscode.commands.registerCommand('tarot.review.nextFile', async () => {
			await reviewSessionService.nextFile();
		}),
		vscode.window.registerCustomEditorProvider(
			'tarot.scheduleCustomEditor',
			new TarotScheduleCustomEditorProvider(scheduleService, () => crewSchedulesProvider.refresh()),
			{ webviewOptions: { retainContextWhenHidden: true } },
		),
		vscode.window.registerCustomEditorProvider(
			'tarot.hookCustomEditor',
			new TarotHookCustomEditorProvider(() => hooksProvider.refresh()),
			{ webviewOptions: { retainContextWhenHidden: true } },
		),
		vscode.window.registerCustomEditorProvider(
			'tarot.mcpCustomEditor',
			new TarotMcpCustomEditorProvider(mcpConfigService, () => mcpProvider.refresh()),
			{ webviewOptions: { retainContextWhenHidden: true } },
		),
		terminalCloseSub,
		vscode.commands.registerCommand('tarot.hooks.openEditor', async (hook?: import('./hooks/hookTypes').HookDefinition) => {
			if (hook?.sourceFile) {
				await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(hook.sourceFile), 'tarot.hookCustomEditor');
			} else if (hook) {
				hookVisualEditor.show(hook);
			}
		}),
		vscode.commands.registerCommand('tarot.schedule.openEditor', async (job?: import('./schedule/scheduleService').ScheduledJobDefinition) => {
			if (job?.sourceFile) {
				await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(job.sourceFile), 'tarot.scheduleCustomEditor');
			} else if (job) {
				await scheduleVisualEditor.show(job);
			}
		}),
		vscode.commands.registerCommand('tarot.workflows.previewRecipe', (loaded?: import('./workflows/workflowTypes').LoadedRecipe) => {
			if (loaded) {
				recipePreviewPanel.show(loaded);
			}
		}),
		vscode.commands.registerCommand('tarot.subagents.runDag', () => {
			subagentsDagPanel.show();
		}),
		vscode.commands.registerCommand('tarot.devServers.manage', async () => {
			if (!vscode.workspace.isTrusted) {
				vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace to manage Dev Servers.'));
				return;
			}
			const root = await ensureWorkspaceFolder();
			if (!root) {
				return;
			}
			const scripts = await devServerService.discoverScripts(root);
			if (scripts.length === 0) {
				vscode.window.showInformationMessage(vscode.l10n.t('No dev server scripts (dev/start/serve/preview/watch) found in package.json.'));
				return;
			}
			const picked = await vscode.window.showQuickPick(
				scripts.map(s => {
					const running = devServerTerminals.has(s.id);
					return {
						label: `${running ? '$(debug-stop)' : '$(play)'} ${s.name}`,
						description: running ? vscode.l10n.t('Running — click to stop') : s.command,
						script: s,
					};
				}),
				{ title: vscode.l10n.t('Manage Dev Servers') },
			);
			if (!picked) {
				return;
			}
			const existing = devServerTerminals.get(picked.script.id);
			if (existing) {
				existing.dispose();
				devServerTerminals.delete(picked.script.id);
				vscode.window.showInformationMessage(vscode.l10n.t('Stopped Dev Server "{0}".', picked.script.name));
				return;
			}
			const term = vscode.window.createTerminal({
				name: `Tarot Dev: ${picked.script.name}`,
				cwd: picked.script.packageDir,
			});
			devServerTerminals.set(picked.script.id, term);
			term.show(true);
			term.sendText(`pnpm run ${picked.script.name}`);
		}),
	);

	const workflowCommands = registerWorkflowCommands({
		extensionUri: context.extensionUri,
		runtimeManager,
		checkpointService,
		permissionsService,
		recipeLoader,
		workflowRunStore,
		workflowEngine,
		workflowRunsProvider,
		getAgentPanelProvider: () => agentPanelProvider,
		ensureWorkspaceFolder,
		outputChannel,
	});

	const specCommands = registerSpecCommands({
		specService,
		runtimeManager,
		checkpointService,
		gitReviewService,
		permissionsService,
		specsProvider,
		specCodeLensProvider,
		markdownReviewCodeLensProvider,
		agentPanelProvider,
		ensureWorkspaceFolder,
	});

	const scheduleAndLessonsCommands = registerScheduleAndLessonsCommands({
		scheduleService,
		runtimeManager,
		sessionStore,
		checkpointService,
		permissionsService,
		steeringService,
		skillsService,
		steeringProvider,
		sessionsProvider,
		ensureWorkspaceFolder,
		outputChannel,
	});

	const powersAndSkillsCommands = registerPowersAndSkillsCommands({
		powersService,
		skillsService,
		customAgentService,
		installedPowersProvider,
		availablePowersProvider,
		skillsProvider,
		customAgentsProvider,
		mcpProvider,
		agentPanelProvider,
		ensureWorkspaceFolder,
	});

	const crewCommands = registerCrewCommands({
		crewService,
		customAgentService,
		scheduleService,
		runtimeManager,
		gitReviewService,
		checkpointService,
		permissionsService,
		agentPanelProvider,
		crewmatesProvider,
		crewTasksProvider,
		crewMemoryKnowledgeProvider,
		crewSchedulesProvider,
		ensureWorkspaceFolder,
		outputChannel,
	});

	const crewAutomationCommands = registerCrewAutomationCommands({
		context,
		crewService,
		heartbeatService,
		gatewayService,
		appsAndRemoteService,
		permissionsService,
		agentPanelProvider,
		crewAutomationProvider,
		ensureWorkspaceFolder,
		outputChannel,
	});

	context.subscriptions.push(
		outputChannel,
		runtimeManager,
		trustService,
		permissionsService,
		heartbeatService,
		gatewayService,
		specsProvider,
		hooksProvider,
		steeringProvider,
		agentsProvider,
		mcpProvider,
		workflowRunsProvider,
		recipesProvider,
		installedPowersProvider,
		availablePowersProvider,
		skillsProvider,
		customAgentsProvider,
		crewmatesProvider,
		crewTasksProvider,
		crewMemoryKnowledgeProvider,
		crewSchedulesProvider,
		crewAutomationProvider,
		sessionsProvider,
		focusModeManager,
		agentPanelProvider,
		specCodeLensProvider,
		markdownReviewCodeLensProvider,
		specTaskDecorator,
		...powersAndSkillsCommands,
		...crewCommands,
		...crewAutomationCommands,
		vscode.window.registerTreeDataProvider('tarot.views.sessions', sessionsProvider),
		vscode.workspace.registerTextDocumentContentProvider(TAROT_GIT_HEAD_SCHEME, new TarotGitHeadContentProvider()),
		vscode.workspace.registerTextDocumentContentProvider('tarot-empty', new TarotEmptyContentProvider()),
		vscode.languages.registerCodeLensProvider(
			[
				{ language: 'markdown', pattern: '**/.tarot/specs/*/tasks.md' },
				{ language: 'markdown', pattern: '**/.kiro/specs/*/tasks.md' },
			],
			specCodeLensProvider,
		),
		vscode.languages.registerCodeLensProvider(
			[
				{ language: 'markdown', pattern: '**/.tarot/specs/*/*.md' },
				{ language: 'markdown', pattern: '**/.kiro/specs/*/*.md' },
			],
			markdownReviewCodeLensProvider,
		),
		vscode.window.registerTreeDataProvider('tarot.views.specs', specsProvider),
		vscode.window.registerTreeDataProvider('tarot.views.hooks', hooksProvider),
		vscode.window.registerTreeDataProvider('tarot.views.steering', steeringProvider),
		vscode.window.registerTreeDataProvider('tarot.views.agents', agentsProvider),
		vscode.window.registerTreeDataProvider('tarot.views.mcp', mcpProvider),
		vscode.window.registerTreeDataProvider('tarot.views.workflowRuns', workflowRunsProvider),
		vscode.window.registerTreeDataProvider('tarot.views.recipes', recipesProvider),
		vscode.window.registerTreeDataProvider('tarot.views.powers', installedPowersProvider),
		vscode.window.registerTreeDataProvider('tarot.views.availablePowers', availablePowersProvider),
		vscode.window.registerTreeDataProvider('tarot.views.skills', skillsProvider),
		vscode.window.registerTreeDataProvider('tarot.views.customAgents', customAgentsProvider),
		vscode.window.registerTreeDataProvider('tarot.views.crewmates', crewmatesProvider),
		vscode.window.registerTreeDataProvider('tarot.views.crewTasks', crewTasksProvider),
		vscode.window.registerTreeDataProvider('tarot.views.crewMemory', crewMemoryKnowledgeProvider),
		vscode.window.registerTreeDataProvider('tarot.views.crewSchedules', crewSchedulesProvider),
		vscode.window.registerTreeDataProvider('tarot.views.crewChannels', crewAutomationProvider),
		vscode.window.registerWebviewViewProvider(TarotAgentPanelProvider.viewId, agentPanelProvider, {
			webviewOptions: { retainContextWhenHidden: true },
		}),

		vscode.commands.registerCommand('tarot.welcome', () => {
			const available = runtimeManager.getStatuses().filter(s => s.available).map(s => s.id);
			const agentsText = available.length > 0
				? vscode.l10n.t('Agents detected: {0}.', available.join(', '))
				: vscode.l10n.t('No agent CLI detected on PATH.');
			vscode.window.showInformationMessage(vscode.l10n.t('Welcome to Tarot IDE! {0}', agentsText));
		}),

		vscode.commands.registerCommand('tarot.agents.refresh', async () => {
			await runtimeManager.refresh();
		}),

		vscode.commands.registerCommand('tarot.aiTools.controlCenter', async () => {
			await openAiToolsControlCenter({
				runtimeManager,
				mcpConfigService,
				localTelemetryService,
				outputChannel,
			});
		}),

		vscode.commands.registerCommand('tarot.agents.select', async () => {
			await runtimeManager.showAgentQuickPick();
		}),

		vscode.commands.registerCommand('tarot.agents.selectById', async (agentId?: AgentId) => {
			if (!agentId) {
				await runtimeManager.showAgentQuickPick();
				return;
			}
			const status = runtimeManager.getStatuses().find(s => s.id === agentId);
			if (status && !status.available) {
				vscode.window.showWarningMessage(vscode.l10n.t('{0} is not installed. {1}', status.displayName, status.installHint ?? ''));
				return;
			}
			await runtimeManager.setActiveAgent(agentId);
		}),

		vscode.commands.registerCommand('tarot.agents.upgradeLegacy', async (filterId?: string) => {
			if (!vscode.workspace.isTrusted) {
				void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before upgrading workspace custom agent files.'));
				return;
			}
			const workspaceRoot = await ensureWorkspaceFolder();
			if (!workspaceRoot) {
				return;
			}
			const profiles = await customAgentService.discover(workspaceRoot, true);
			const candidates: Array<{ id: string; sourceFile: string; origin: 'user' | 'workspace'; raw: string; legacyFields: readonly string[]; upgradedJson: string; warnings: readonly string[] }> = [];
			for (const p of profiles) {
				if (p.origin === 'builtIn' || !p.sourceFile || !p.sourceFile.toLowerCase().endsWith('.json')) {
					continue;
				}
				if (filterId && p.id.toLowerCase() !== filterId.trim().toLowerCase()) {
					continue;
				}
				const raw = await fs.readFile(p.sourceFile, 'utf8').catch(() => undefined);
				if (!raw) {
					continue;
				}
				const upgraded = upgradeLegacyAgentJson(raw, p.origin, p.sourceFile);
				if (upgraded && upgraded.changed) {
					candidates.push({
						id: p.id,
						sourceFile: p.sourceFile,
						origin: p.origin,
						raw,
						legacyFields: upgraded.legacyFields,
						upgradedJson: upgraded.upgradedJson,
						warnings: upgraded.warnings,
					});
				}
			}
			if (candidates.length === 0) {
				void vscode.window.showInformationMessage(vscode.l10n.t('No legacy custom agent JSON files requiring schema upgrade were found.'));
				return;
			}
			const picked = candidates.length === 1
				? candidates[0]
				: (await vscode.window.showQuickPick(
					candidates.map(c => ({
						label: c.id,
						description: c.legacyFields.join(', '),
						detail: c.sourceFile,
						candidate: c,
					})),
					{ placeHolder: vscode.l10n.t('Select a legacy custom agent to upgrade into .tarot/agents/') },
				))?.candidate;
			if (!picked) {
				return;
			}
			const safeRelId = picked.id.replace(/\\/g, '/').split('/').filter(seg => seg && seg !== '.' && seg !== '..').join('/');
			const targetPath = path.join(customAgentService.getWorkspaceAgentsDir(workspaceRoot), `${safeRelId || 'upgraded-agent'}.json`);
			await fs.mkdir(path.dirname(targetPath), { recursive: true });
			await fs.writeFile(targetPath, picked.upgradedJson, 'utf8');
			customAgentsProvider.refresh();
			const doc = await vscode.workspace.openTextDocument(targetPath);
			await vscode.window.showTextDocument(doc);
			const warnNote = picked.warnings.length > 0 ? ` (${picked.warnings.join(' ')})` : '';
			void vscode.window.showInformationMessage(vscode.l10n.t('Upgraded custom agent "{0}" to .tarot/agents/.{1}', picked.id, warnNote));
		}),

		vscode.commands.registerCommand('tarot.memory.manage', async () => {
			const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			const isTrusted = vscode.workspace.isTrusted;
			const entries = await memoryService.discover(workspaceRoot, isTrusted);

			const actions: Array<{ label: string; description: string; action: 'addWs' | 'addGlobal' | 'open' | 'delete'; entryPath?: string }> = [
				{ label: `$(add) ${vscode.l10n.t('Add Workspace Memory')}`, description: '.tarot/memory/', action: 'addWs' },
				{ label: `$(globe) ${vscode.l10n.t('Add Global Memory')}`, description: '~/.tarot/memory/', action: 'addGlobal' },
				...entries.map(e => ({
					label: `$(bookmark) ${e.title}`,
					description: `${e.scope} · ${e.category} · recall:${e.recall}`,
					action: 'open' as const,
					entryPath: e.filePath,
				})),
			];

			const pick = await vscode.window.showQuickPick(actions, {
				placeHolder: vscode.l10n.t('Manage Local Cross-Session Memory ({0} entries)', entries.length),
			});
			if (!pick) {
				return;
			}
			if (pick.action === 'open' && pick.entryPath) {
				const doc = await vscode.workspace.openTextDocument(pick.entryPath);
				await vscode.window.showTextDocument(doc);
				return;
			}
			if (pick.action === 'addWs' && (!workspaceRoot || !isTrusted)) {
				void vscode.window.showWarningMessage(vscode.l10n.t('Open and trust a workspace folder to save workspace memory in .tarot/memory/.'));
				return;
			}
			const noteText = await vscode.window.showInputBox({
				prompt: vscode.l10n.t('Enter a convention, preference, or debugging note to remember across sessions'),
				placeHolder: vscode.l10n.t('e.g. Always run pnpm test before pushing'),
			});
			if (!noteText?.trim()) {
				return;
			}
			const targetDir = pick.action === 'addWs'
				? memoryService.getWorkspaceMemoryDir(workspaceRoot!)
				: memoryService.getGlobalMemoryDir();
			const saved = await memoryService.saveMemory(targetDir, noteText);
			const doc = await vscode.workspace.openTextDocument(saved.filePath);
			await vscode.window.showTextDocument(doc);
			void vscode.window.showInformationMessage(vscode.l10n.t('Saved local memory "{0}".', saved.id));
		}),

		vscode.commands.registerCommand('tarot.workspace.importExternal', async () => {
			if (!vscode.workspace.isTrusted) {
				void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before importing external workspace configuration into .tarot/.'));
				return;
			}
			const workspaceRoot = await ensureWorkspaceFolder();
			if (!workspaceRoot) {
				return;
			}
			const report = await importExternalWorkspaceToTarot(workspaceRoot);
			specsProvider.refresh();
			steeringProvider.refresh();
			hooksProvider.refresh();
			customAgentsProvider.refresh();
			skillsProvider.refresh();
			installedPowersProvider.refresh();
			recipesProvider.refresh();
			mcpProvider.refresh();
			const doc = await vscode.workspace.openTextDocument({ content: report.summaryMarkdown, language: 'markdown' });
			await vscode.window.showTextDocument(doc, { preview: true });
		}),

		vscode.commands.registerCommand('tarot.workspace.exportCompatible', async () => {
			if (!vscode.workspace.isTrusted) {
				void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before exporting .tarot/ configuration.'));
				return;
			}
			const workspaceRoot = await ensureWorkspaceFolder();
			if (!workspaceRoot) {
				return;
			}
			const targetDir = await vscode.window.showInputBox({
				prompt: vscode.l10n.t('Enter target directory name inside the workspace (e.g. .agent-export)'),
				value: '.tarot-export',
				validateInput: v => (!v.trim() || v.includes('/') || v.includes('\\') || v.trim() === '.tarot' || v.trim() === '.' || v.trim() === '..')
					? vscode.l10n.t('Provide a single directory name other than .tarot')
					: undefined,
			});
			if (!targetDir?.trim()) {
				return;
			}
			const result = await exportTarotWorkspace(workspaceRoot, targetDir.trim());
			void vscode.window.showInformationMessage(
				vscode.l10n.t('Exported {0} file(s) to {1}/ ({2} existing skipped).', result.exportedFiles.length, targetDir.trim(), result.skippedExisting.length),
			);
		}),

		vscode.commands.registerCommand('tarot.agents.runOnAll', async (initialPrompt?: string) => {
			const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			if (!workspaceRoot) {
				vscode.window.showWarningMessage(vscode.l10n.t('Open a Git workspace folder to compare multiple CLIs in isolated worktrees.'));
				return;
			}
			if (runtimeManager.getStatuses().length === 0) {
				await runtimeManager.refresh();
			}
			const available = runtimeManager.getStatuses().filter(s => s.available);
			if (available.length < 2) {
				vscode.window.showWarningMessage(
					vscode.l10n.t('At least 2 installed local AI CLIs are required for multi-CLI comparison (detected: {0}).', available.length),
				);
				return;
			}
			const pickedAgents = await vscode.window.showQuickPick(
				available.map((s, idx) => ({
					label: s.displayName,
					description: s.version ?? s.id,
					detail: s.resolvedPath,
					agentId: s.id,
					picked: idx < 3,
				})),
				{
					canPickMany: true,
					title: vscode.l10n.t('Tarot IDE — Select 2–3 CLIs to Compare'),
					placeHolder: vscode.l10n.t('Pick 2 or 3 installed CLIs to run in parallel worktrees'),
				},
			);
			if (!pickedAgents || pickedAgents.length < 2) {
				if (pickedAgents && pickedAgents.length === 1) {
					vscode.window.showWarningMessage(vscode.l10n.t('Select at least 2 CLIs to compare.'));
				}
				return;
			}
			const promptText = (typeof initialPrompt === 'string' && initialPrompt.trim().length > 0)
				? initialPrompt.trim()
				: (await vscode.window.showInputBox({
					title: vscode.l10n.t('Tarot IDE — Compare CLIs (Run on All)'),
					prompt: vscode.l10n.t('Enter the prompt to execute across the selected CLIs in isolated worktrees'),
					placeHolder: vscode.l10n.t('e.g., Refactor parseConfig to validate empty keys and add unit tests'),
				}))?.trim();
			if (!promptText) {
				return;
			}
			const candidates: MultiRunCandidateInput[] = [];
			for (const p of pickedAgents.slice(0, 3)) {
				const adapter = runtimeManager.getAdapter(p.agentId);
				if (adapter) {
					candidates.push({
						agentId: p.agentId,
						displayName: p.label,
						adapter,
					});
				}
			}
			if (candidates.length < 2) {
				vscode.window.showWarningMessage(vscode.l10n.t('Could not resolve adapters for at least 2 selected CLIs.'));
				return;
			}
			await multiRunPanel.startComparison({
				workspaceRoot,
				prompt: promptText,
				mode: agentPanelProvider.getMode(),
				autonomy: agentPanelProvider.getAutonomy(),
				timeoutMs: getTarotConfig().timeoutMs,
				candidates,
			});
		}),

		vscode.commands.registerCommand('tarot.doctor', async () => {
			await runtimeManager.refresh();
			const env: DoctorReportEnvironment = {
				tarotVersion: String(context.extension.packageJSON?.version ?? 'unknown'),
				vscodeVersion: vscode.version,
				platform: process.platform,
				arch: process.arch,
				osRelease: os.release(),
				workspaceTrusted: vscode.workspace.isTrusted,
				uiLanguage: vscode.env.language,
			};
			const content = buildDoctorReportMarkdown(runtimeManager.getStatuses(), env);
			const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content });
			await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true });
		}),

		vscode.commands.registerCommand('tarot.agentPanel.open', async () => {
			await vscode.commands.executeCommand(`${TarotAgentPanelProvider.viewId}.focus`);
		}),

		vscode.commands.registerCommand('tarot.agent.sendSelection', async () => {
			await agentPanelProvider.attachSelectionAndFocus(false);
		}),

		vscode.commands.registerCommand('tarot.agent.sendSelectionToNewSession', async () => {
			await agentPanelProvider.attachSelectionAndFocus(true);
		}),

		vscode.commands.registerCommand('tarot.agent.quickAction.fixGrammar', async () => {
			await agentPanelProvider.runQuickEditorAction('fixGrammar');
		}),

		vscode.commands.registerCommand('tarot.agent.quickAction.writeComments', async () => {
			await agentPanelProvider.runQuickEditorAction('writeComments');
		}),

		vscode.commands.registerCommand('tarot.agent.quickAction.optimize', async () => {
			await agentPanelProvider.runQuickEditorAction('optimize');
		}),

		vscode.commands.registerCommand('tarot.editor.inlineEdit', async (prefilledInstruction?: string) => {
			await inlineEditService.runInlineEdit(vscode.window.activeTextEditor, typeof prefilledInstruction === 'string' ? prefilledInstruction : undefined);
		}),

		vscode.commands.registerCommand('tarot.editor.fixDiagnostic', async (uri?: vscode.Uri, range?: vscode.Range, diagnostics?: readonly vscode.Diagnostic[]) => {
			const editor = vscode.window.activeTextEditor;
			const targetUri = uri ?? editor?.document.uri;
			if (!targetUri) {
				return;
			}
			const targetRange = range ?? editor?.selection ?? new vscode.Range(0, 0, 0, 0);
			const targetDiags = diagnostics && diagnostics.length > 0
				? diagnostics
				: vscode.languages.getDiagnostics(targetUri).filter(d =>
					d.severity <= vscode.DiagnosticSeverity.Warning
					&& Boolean(d.range.intersection(targetRange)),
				);
			if (targetDiags.length === 0) {
				void vscode.window.showInformationMessage(vscode.l10n.t('No errors or warnings found at the current cursor position.'));
				return;
			}
			await inlineEditService.runDiagnosticFix(targetUri, targetRange, targetDiags);
		}),

		vscode.commands.registerCommand(TAROT_TERMINAL_FIX_COMMAND, async (payload?: TerminalErrorContext) => {
			if (!vscode.workspace.isTrusted) {
				void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before asking Tarot to fix terminal errors.'));
				return;
			}
			const context: TerminalErrorContext = payload ?? {
				commandLine: '',
				outputLines: [],
			};
			const prompt = buildTerminalFixPrompt(context);
			await vscode.commands.executeCommand(`${TarotAgentPanelProvider.viewId}.focus`);
			await agentPanelProvider.runExternalPrompt(prompt);
		}),

		vscode.commands.registerCommand('tarot.editor.explainSelection', async (uri?: vscode.Uri, range?: vscode.Range) => {
			if (!vscode.workspace.isTrusted) {
				void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before asking Tarot to explain code.'));
				return;
			}
			const editor = vscode.window.activeTextEditor;
			const doc = uri ? await vscode.workspace.openTextDocument(uri) : editor?.document;
			const targetRange = range ?? editor?.selection;
			if (!doc || !targetRange || targetRange.isEmpty || doc.uri.scheme !== 'file') {
				return;
			}
			const wsRoot = vscode.workspace.getWorkspaceFolder(doc.uri)?.uri.fsPath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			const relPath = wsRoot ? path.relative(wsRoot, doc.uri.fsPath).replace(/\\/g, '/') : path.basename(doc.uri.fsPath);
			const prompt = buildSelectionActionPrompt('explain', {
				relativePath: relPath,
				languageId: doc.languageId,
				range: { startLine: targetRange.start.line + 1, endLine: targetRange.end.line + 1 },
				selectedText: doc.getText(targetRange),
			});
			await vscode.commands.executeCommand(`${TarotAgentPanelProvider.viewId}.focus`);
			await agentPanelProvider.runExternalPrompt(prompt);
		}),

		vscode.commands.registerCommand('tarot.editor.refactorSelection', async (uri?: vscode.Uri, range?: vscode.Range) => {
			const editor = vscode.window.activeTextEditor;
			if (uri && range && (!editor || editor.document.uri.toString() !== uri.toString())) {
				const doc = await vscode.workspace.openTextDocument(uri);
				const shown = await vscode.window.showTextDocument(doc);
				shown.selection = new vscode.Selection(range.start, range.end);
				await inlineEditService.runInlineEdit(shown, 'Refatore o trecho selecionado para melhorar legibilidade, tipagem e manutenibilidade sem alterar comportamento.');
				return;
			}
			await inlineEditService.runInlineEdit(editor, 'Refatore o trecho selecionado para melhorar legibilidade, tipagem e manutenibilidade sem alterar comportamento.');
		}),

		vscode.commands.registerCommand('tarot.sessions.history', async () => {
			await agentPanelProvider.openSessionHistory();
		}),

		vscode.commands.registerCommand('tarot.sessions.export', async () => {
			await agentPanelProvider.exportActiveSession();
		}),

		vscode.commands.registerCommand('tarot.sessions.compact', async () => {
			await agentPanelProvider.compactActiveSession(true);
		}),

		vscode.commands.registerCommand('tarot.sessions.new', async () => {
			agentPanelProvider.createNewSession();
			sessionsProvider.refresh();
			await vscode.commands.executeCommand(`${TarotAgentPanelProvider.viewId}.focus`);
		}),

		vscode.commands.registerCommand('tarot.sessions.search', async () => {
			const query = await vscode.window.showInputBox({
				title: vscode.l10n.t('Search Sessions'),
				prompt: vscode.l10n.t('Filter by title, repo, agent, branch or status (leave empty to clear)'),
				value: sessionsProvider.getSearchQuery(),
			});
			if (query !== undefined) {
				sessionsProvider.setSearchQuery(query);
			}
		}),

		vscode.commands.registerCommand('tarot.sessions.filter', async () => {
			const picked = await vscode.window.showQuickPick(
				[
					{ label: vscode.l10n.t('All sessions'), filter: 'all' as const },
					{ label: vscode.l10n.t('Needs input'), filter: 'needsInput' as const },
					{ label: vscode.l10n.t('Parked (awaiting approval)'), filter: 'parked' as const },
					{ label: vscode.l10n.t('Active (running)'), filter: 'active' as const },
					{ label: vscode.l10n.t('Spec sessions'), filter: 'spec' as const },
				],
				{ title: vscode.l10n.t('Filter Sessions') },
			);
			if (picked) {
				sessionsProvider.setFilter(picked.filter);
			}
		}),

		vscode.commands.registerCommand('tarot.sessions.open', async (sessionId?: string) => {
			if (!sessionId) {
				return;
			}
			await agentPanelProvider.openSessionById(sessionId);
			if (focusModeManager.isOpen()) {
				await focusModeManager.postState();
			} else {
				await vscode.commands.executeCommand(`${TarotAgentPanelProvider.viewId}.focus`);
			}
		}),

		vscode.commands.registerCommand('tarot.sessions.delete', async (itemOrId?: string | { sessionId?: string }) => {
			const sessionId = typeof itemOrId === 'string' ? itemOrId : itemOrId?.sessionId;
			if (!sessionId) {
				return;
			}
			const deleted = await agentPanelProvider.deleteSessionById(sessionId);
			if (deleted) {
				sessionsProvider.refresh();
				if (focusModeManager.isOpen()) {
					await focusModeManager.postState();
				}
			}
		}),

		vscode.commands.registerCommand('tarot.agentConfig.open', async () => {
			const picked = await vscode.window.showQuickPick(
				[
					{ label: vscode.l10n.t('Custom Agents — Create Custom Agent'), command: 'tarot.agents.createCustom' },
					{ label: vscode.l10n.t('Steering — Generate Foundational Steering Docs'), command: 'tarot.steering.generate' },
					{ label: vscode.l10n.t('Skills — Import Agent Skill'), command: 'tarot.skills.import' },
					{ label: vscode.l10n.t('MCP Servers — Open MCP Configuration'), command: 'tarot.mcp.openConfig' },
					{ label: vscode.l10n.t('Permissions — Open User Permissions'), command: 'tarot.permissions.openUserPermissions' },
					{ label: vscode.l10n.t('Permissions — Open Workspace Permissions'), command: 'tarot.permissions.openWorkspacePermissions' },
				],
				{ title: vscode.l10n.t('Tarot IDE — Agent Config') },
			);
			if (picked) {
				await vscode.commands.executeCommand(picked.command);
			}
		}),

		vscode.commands.registerCommand('tarot.settings.open', async () => {
			await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:tarot.tarot-core');
		}),

		vscode.commands.registerCommand('tarot.git.prePrReview', async () => {
			if (vscode.workspace.isTrusted) {
				const allowed = await runGitEventAutomation('on:pull_request', { headless: true });
				if (!allowed) {
					return;
				}
			}
			await agentPanelProvider.runPrePrReview();
		}),

		vscode.commands.registerCommand('tarot.review.generatePrReport', async () => {
			if (vscode.workspace.isTrusted) {
				const allowed = await runGitEventAutomation('on:pull_request', { headless: true });
				if (!allowed) {
					return;
				}
			}
			await agentPanelProvider.runPrReview();
		}),

		vscode.commands.registerCommand('tarot.review.pushAutofixAndUpdatePr', async () => {
			if (!vscode.workspace.isTrusted) {
				vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before pushing or updating a PR.'));
				return;
			}
			const root = await ensureWorkspaceFolder();
			if (!root) {
				return;
			}
			const prInput = await vscode.window.showInputBox({
				title: vscode.l10n.t('Push Autofix — PR Number'),
				prompt: vscode.l10n.t('GitHub PR number to comment on after pushing (leave empty to only push)'),
				validateInput: v => (!v.trim() || /^\d+$/.test(v.trim())) ? null : vscode.l10n.t('Enter a numeric PR number or leave empty.'),
			});
			if (prInput === undefined) {
				return;
			}
			const pushLabel = vscode.l10n.t('Push & Comment');
			const confirm = await vscode.window.showWarningMessage(
				vscode.l10n.t('Push the current branch to its remote{0}?', prInput.trim() ? vscode.l10n.t(' and comment on PR #{0}', prInput.trim()) : ''),
				{ modal: true },
				pushLabel,
			);
			if (confirm !== pushLabel) {
				return;
			}
			const gitBin = await resolveBinaryPath('git');
			if (!gitBin) {
				vscode.window.showWarningMessage(vscode.l10n.t('Git not found on PATH.'));
				return;
			}
			const pushRes = await execSimple(gitBin, ['-C', root, 'push'], 30_000);
			if (pushRes.exitCode !== 0) {
				vscode.window.showErrorMessage(vscode.l10n.t('git push failed: {0}', pushRes.stderr.trim() || vscode.l10n.t('unknown error')));
				return;
			}
			if (prInput.trim()) {
				const ghBin = await resolveBinaryPath('gh');
				if (ghBin) {
					await execSimple(ghBin, ['-C', root, 'pr', 'comment', prInput.trim(), '--body', vscode.l10n.t('Pushed an autofix for a Tarot PR Review Agent finding.')], 20_000);
				}
			}
			// M6.26: fire `on:push` (and `on:pull_request` when tied to a PR) hooks in trusted Git repos.
			const postPushSnap = await gitReviewService.getGitEventSnapshot(root);
			if (postPushSnap?.headSha) {
				lastObservedPushSha = postPushSnap.headSha;
				lastGitSnapshot = postPushSnap;
			}
			await runGitEventAutomation('on:push', { headless: true });
			if (prInput.trim()) {
				const prNum = Number.parseInt(prInput.trim(), 10);
				await runGitEventAutomation('on:pull_request', {
					headless: true,
					prNumber: Number.isFinite(prNum) ? prNum : undefined,
				});
			}
			vscode.window.showInformationMessage(vscode.l10n.t('Pushed successfully.'));
		}),

		vscode.commands.registerCommand('tarot.integrations.checkExternalTriggers', async () => {
			await checkExternalTriggersNow();
		}),

		vscode.commands.registerCommand('tarot.integrations.reviewExternalTriggers', async () => {
			await reviewPendingExternalPublishes();
		}),

		...workflowCommands.disposables,
		...specCommands,
		...scheduleAndLessonsCommands,

		vscode.commands.registerCommand('tarot.agent.openInEditorTab', async () => {
			await agentPanelProvider.openInEditorTab();
		}),

		vscode.commands.registerCommand('tarot.agent.toggleFocusMode', async () => {
			await agentPanelProvider.toggleAgentFocusMode();
		}),

		vscode.commands.registerCommand('tarot.agent.rewind', async () => {
			await agentPanelProvider.rewindActiveSession();
		}),

		vscode.commands.registerCommand('tarot.agent.exportZip', async () => {
			await agentPanelProvider.exportActiveSessionAsZip();
		}),

		vscode.commands.registerCommand('tarot.browserPreview.open', async (urlArg?: string) => {
			if (typeof urlArg === 'string' && urlArg.trim()) {
				await browserPreviewManager.open(urlArg.trim());
				return;
			}
			const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			const suggestions = root ? await devServerService.suggestPreviewUrls(root) : [{ label: 'Default localhost:3000', url: 'http://localhost:3000/' }];
			const customSentinel = '__custom__';
			const picked = await vscode.window.showQuickPick(
				[
					...suggestions.map(s => ({ label: `$(globe) ${s.label}`, description: s.url, url: s.url })),
					{ label: vscode.l10n.t('$(edit) Enter custom localhost URL...'), description: 'http://localhost:<port>', url: customSentinel },
				],
				{ title: vscode.l10n.t('Tarot IDE — Live Browser Preview (localhost)') },
			);
			if (!picked) {
				return;
			}
			let targetUrl = picked.url;
			if (targetUrl === customSentinel) {
				const input = await vscode.window.showInputBox({
					title: vscode.l10n.t('Tarot IDE — Local Preview URL'),
					prompt: vscode.l10n.t('Enter a localhost / 127.0.0.1 URL'),
					value: 'http://localhost:3000/',
				});
				if (!input?.trim()) {
					return;
				}
				targetUrl = input.trim();
			}
			await browserPreviewManager.open(targetUrl);
		}),

		vscode.commands.registerCommand('tarot.git.generateCommitMessage', async () => {
			const root = await ensureWorkspaceFolder();
			if (!root) {
				return;
			}
			await gitReviewService.generateAiCommitMessage(root, runtimeManager, outputChannel!);
		}),

		vscode.commands.registerCommand('tarot.steering.create', async () => {
			const scopePick = await vscode.window.showQuickPick(
				[
					{ label: vscode.l10n.t('Workspace (.tarot/steering/)'), description: vscode.l10n.t('Rules versioned in this repository'), scope: 'workspace' as const },
					{ label: vscode.l10n.t('Global (~/.tarot/steering/)'), description: vscode.l10n.t('Personal rules applied to every project'), scope: 'global' as const },
				],
				{ title: vscode.l10n.t('Tarot IDE — Steering Scope') },
			);
			if (!scopePick) {
				return;
			}

			let targetDir: string;
			if (scopePick.scope === 'workspace') {
				const root = await ensureWorkspaceFolder();
				if (!root) {
					return;
				}
				targetDir = steeringService.getWorkspaceSteeringDir(root);
			} else {
				targetDir = steeringService.getGlobalSteeringDir();
			}

			const rawName = await vscode.window.showInputBox({
				title: vscode.l10n.t('Tarot IDE — New Steering'),
				prompt: vscode.l10n.t('Rules file name (e.g. product, tech, structure, api-style)'),
				placeHolder: 'tech',
			});
			if (!rawName) {
				return;
			}

			const inclusionPick = await vscode.window.showQuickPick(
				[
					{ label: 'always', description: vscode.l10n.t('Included in every turn (default)'), value: 'always' as SteeringInclusion },
					{ label: 'fileMatch', description: vscode.l10n.t('Included when the active editor or #File matches a glob'), value: 'fileMatch' as SteeringInclusion },
					{ label: 'auto', description: vscode.l10n.t('Included automatically when relevant to the prompt'), value: 'auto' as SteeringInclusion },
					{ label: 'manual', description: vscode.l10n.t('Included only when referenced as #name or through #Steering'), value: 'manual' as SteeringInclusion },
				],
				{ title: vscode.l10n.t('Tarot IDE — Inclusion Mode') },
			);
			if (!inclusionPick) {
				return;
			}

			let fileMatchPattern: string | undefined;
			if (inclusionPick.value === 'fileMatch') {
				fileMatchPattern = await vscode.window.showInputBox({
					title: vscode.l10n.t('Tarot IDE — fileMatchPattern Glob'),
					prompt: vscode.l10n.t('Glob pattern (e.g. src/**/*.ts, *.tsx)'),
					value: 'src/**/*.ts',
				});
				if (!fileMatchPattern) {
					return;
				}
			}

			const fileName = rawName.trim().endsWith('.md') ? rawName.trim() : `${rawName.trim()}.md`;
			const stem = fileName.replace(/\.md$/i, '');
			const frontmatterLines = [`inclusion: ${inclusionPick.value}`];
			if (fileMatchPattern) {
				frontmatterLines.push(`fileMatchPattern: "${fileMatchPattern.trim()}"`);
			}
			frontmatterLines.push(`description: "Regras de ${stem} para agentes locais"`);

			await fs.mkdir(targetDir, { recursive: true });
			const filePath = path.join(targetDir, fileName);
			await fs.writeFile(
				filePath,
				`---\n${frontmatterLines.join('\n')}\n---\n\n# Steering — ${stem}\n\nDescreva as convenções e regras que todos os agentes (claude, agy, codex) devem seguir.\n`,
				'utf8',
			);
			steeringProvider.refresh();
			const doc = await vscode.workspace.openTextDocument(filePath);
			await vscode.window.showTextDocument(doc);
		}),

		vscode.commands.registerCommand('tarot.steering.generate', async () => {
			const root = await ensureWorkspaceFolder();
			if (!root) {
				return;
			}
			await steeringService.ensureFoundationalTemplates(root);
			steeringProvider.refresh();

			const available = runtimeManager.getStatuses().filter(s => s.available);
			if (available.length === 0) {
				vscode.window.showInformationMessage(
					vscode.l10n.t('Templates product.md, tech.md and structure.md created in .tarot/steering/. Install a local CLI (claude, agy or codex) for automatic filling.')
				);
				return;
			}

			const fillWithAgent = vscode.l10n.t('Fill With Agent');
			const editManually = vscode.l10n.t('Edit Manually');
			const confirm = await vscode.window.showInformationMessage(
				vscode.l10n.t('Templates created in .tarot/steering/ (product.md, tech.md, structure.md). Do you want the active agent to analyze the workspace and fill them in?'),
				fillWithAgent,
				editManually,
			);
			if (confirm === fillWithAgent) {
				const prompt = steeringService.buildGenerateSteeringPrompt(root);
				await agentPanelProvider.runExternalPrompt(prompt, 'vibe');
			} else if (confirm === editManually) {
				const doc = await vscode.workspace.openTextDocument(path.join(root, '.tarot', 'steering', 'product.md'));
				await vscode.window.showTextDocument(doc);
			}
		}),

		vscode.commands.registerCommand('tarot.steering.importExternalRules', async () => {
			if (!vscode.workspace.isTrusted) {
				void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before importing external rules into .tarot/steering/.'));
				return;
			}
			const root = await ensureWorkspaceFolder();
			if (!root) {
				return;
			}
			const imported = await steeringService.importExternalRulesToSteering(root);
			if (imported.length === 0) {
				void vscode.window.showInformationMessage(vscode.l10n.t('No external rules (CLAUDE.md, .cursor/rules/*.mdc, .cursorrules, .windsurfrules, .github/copilot-instructions.md, .github/instructions/*.instructions.md) were found in this workspace.'));
				return;
			}
			steeringProvider.refresh();
			void vscode.window.showInformationMessage(vscode.l10n.t('Imported {0} external rule file(s) into .tarot/steering/.', imported.length));
		}),

		vscode.commands.registerCommand('tarot.hooks.createNaturalLanguage', async () => {
			if (!vscode.workspace.isTrusted) {
				void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before creating Agent Hooks.'));
				return;
			}
			const root = await ensureWorkspaceFolder();
			if (!root) {
				return;
			}
			const description = (await vscode.window.showInputBox({
				title: vscode.l10n.t('Ask Tarot to Create Agent Hook'),
				prompt: vscode.l10n.t('Describe when this hook should run and what it should do'),
				placeHolder: vscode.l10n.t('e.g., Run pnpm run lint whenever a TypeScript file is saved'),
				ignoreFocusOut: true,
			}))?.trim();
			if (!description) {
				return;
			}
			const adapter = runtimeManager.getAdapter(runtimeManager.getActiveAgentId());
			if (!adapter) {
				void vscode.window.showErrorMessage(vscode.l10n.t('No local Tarot agent CLI is available. Install claude, codex, or agy first.'));
				return;
			}

			let collected = '';
			let runError: string | undefined;
			await vscode.window.withProgress(
				{
					location: vscode.ProgressLocation.Notification,
					title: vscode.l10n.t('Tarot is generating Hook configuration...'),
					cancellable: true,
				},
				async (_progress, token) => {
					try {
						await adapter.run(
							{
								prompt: buildNlHookPrompt(description),
								mode: 'plan',
								autonomy: 'supervised',
								cwd: root,
								timeoutMs: 90_000,
							},
							event => {
								if (event.type === 'text' && event.content) {
									collected += event.content;
								} else if (event.type === 'error' && event.content) {
									runError = event.content;
								}
							},
							token,
						);
					} catch (err) {
						runError = err instanceof Error ? err.message : String(err);
					}
				},
			);

			if (runError) {
				void vscode.window.showErrorMessage(vscode.l10n.t('Failed to generate Hook: {0}', runError));
				return;
			}

			const written = await writeValidatedHookFile(root, collected);
			if (!written.ok) {
				void vscode.window.showErrorMessage(vscode.l10n.t('Generated Hook JSON was rejected: {0}', written.errors.join(' ')));
				return;
			}
			hooksProvider.refresh();
			await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(written.filePath), 'tarot.hookCustomEditor');
			void vscode.window.showInformationMessage(vscode.l10n.t('Created Agent Hook "{0}".', written.hookName));
		}),

		vscode.commands.registerCommand('tarot.schedule.createNaturalLanguage', async () => {
			if (!vscode.workspace.isTrusted) {
				void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before creating Scheduled Jobs.'));
				return;
			}
			const root = await ensureWorkspaceFolder();
			if (!root) {
				return;
			}
			const description = (await vscode.window.showInputBox({
				title: vscode.l10n.t('Ask Tarot to Create Scheduled Job'),
				prompt: vscode.l10n.t('Describe the schedule cadence and command/prompt to run'),
				placeHolder: vscode.l10n.t('e.g., Run pnpm test every weekday at 9am'),
				ignoreFocusOut: true,
			}))?.trim();
			if (!description) {
				return;
			}
			const adapter = runtimeManager.getAdapter(runtimeManager.getActiveAgentId());
			if (!adapter) {
				void vscode.window.showErrorMessage(vscode.l10n.t('No local Tarot agent CLI is available. Install claude, codex, or agy first.'));
				return;
			}

			let collected = '';
			let runError: string | undefined;
			await vscode.window.withProgress(
				{
					location: vscode.ProgressLocation.Notification,
					title: vscode.l10n.t('Tarot is generating Schedule configuration...'),
					cancellable: true,
				},
				async (_progress, token) => {
					try {
						await adapter.run(
							{
								prompt: buildNlSchedulePrompt(description),
								mode: 'plan',
								autonomy: 'supervised',
								cwd: root,
								timeoutMs: 90_000,
							},
							event => {
								if (event.type === 'text' && event.content) {
									collected += event.content;
								} else if (event.type === 'error' && event.content) {
									runError = event.content;
								}
							},
							token,
						);
					} catch (err) {
						runError = err instanceof Error ? err.message : String(err);
					}
				},
			);

			if (runError) {
				void vscode.window.showErrorMessage(vscode.l10n.t('Failed to generate Schedule: {0}', runError));
				return;
			}

			const written = await writeValidatedScheduleFile(root, collected);
			if (!written.ok) {
				void vscode.window.showErrorMessage(vscode.l10n.t('Generated Schedule JSON was rejected: {0}', written.errors.join(' ')));
				return;
			}
			crewSchedulesProvider.refresh();
			await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(written.filePath), 'tarot.scheduleCustomEditor');
			void vscode.window.showInformationMessage(vscode.l10n.t('Created Scheduled Job "{0}".', written.jobName));
		}),

		vscode.commands.registerCommand('tarot.hooks.create', async () => {
			const root = await ensureWorkspaceFolder();
			if (!root) {
				return;
			}
			const rawName = await vscode.window.showInputBox({
				title: vscode.l10n.t('Tarot IDE — New Agent Hook'),
				prompt: vscode.l10n.t('Hook identifier (e.g. update-tests-on-save)'),
				placeHolder: 'update-tests-on-save',
			});
			if (!rawName) {
				return;
			}
			const id = rawName.trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-');
			const dir = path.join(root, '.tarot', 'hooks');
			await fs.mkdir(dir, { recursive: true });
			const filePath = path.join(dir, `${id}.json`);
			// Hook schema `v1`: several hooks per file, `matcher` is a regex on the file path and
			// the action is either a `command` or an `agent` loop. Authored prompts stay PT-BR.
			const template = {
				version: 'v1',
				hooks: [
					{
						name: id,
						description: 'Revisa o arquivo salvo e ajusta ou cria testes quando necessário.',
						enabled: true,
						trigger: 'PostFileSave',
						matcher: '\\.(ts|tsx)$',
						timeout: 60,
						action: {
							type: 'agent',
							prompt: 'Verifique se o arquivo alterado {{file}} precisa de ajustes ou atualização de testes.',
						},
					},
				],
			};
			await fs.writeFile(filePath, JSON.stringify(template, null, 2) + '\n', 'utf8');
			hooksProvider.refresh();
			const doc = await vscode.workspace.openTextDocument(filePath);
			await vscode.window.showTextDocument(doc);
		}),

		vscode.commands.registerCommand('tarot.hooks.toggle', async (item?: { hook?: { sourceFile: string; name: string; enabled: boolean } }) => {
			const hook = item?.hook;
			if (!hook) {
				return;
			}
			const nextEnabled = !hook.enabled;
			const confirmLabel = nextEnabled ? vscode.l10n.t('Enable') : vscode.l10n.t('Disable');
			const confirm = await vscode.window.showWarningMessage(
				vscode.l10n.t('{0} hook "{1}" in {2}?', confirmLabel, hook.name, path.basename(hook.sourceFile)),
				{ modal: true },
				confirmLabel,
			);
			if (confirm !== confirmLabel) {
				return;
			}
			const ok = await hookEngine.setHookEnabled(hook.sourceFile, hook.name, nextEnabled);
			if (ok) {
				hooksProvider.refresh();
			} else {
				vscode.window.showErrorMessage(vscode.l10n.t('Could not update hook "{0}".', hook.name));
			}
		}),

		vscode.commands.registerCommand('tarot.hooks.runManual', async (item?: { hook?: { action: { type: 'command' | 'agent'; command?: string; prompt?: string }; name: string; timeout: number; trigger?: HookTrigger } }) => {
			const hook = item?.hook;
			if (!hook) {
				return;
			}
			if (safeModeController.isActive()) {
				vscode.window.showWarningMessage(vscode.l10n.t('Tarot Safe Mode is active — hooks are disabled. Exit Safe Mode first to run hooks.'));
				return;
			}
			if (!vscode.workspace.isTrusted) {
				vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before running hooks.'));
				return;
			}
			const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			if (!root) {
				return;
			}
			let gitSnapshot: GitEventSnapshot | undefined;
			if (hook.trigger && isGitHookTrigger(hook.trigger)) {
				gitSnapshot = await gitReviewService.getGitEventSnapshot(root);
				if (!gitSnapshot) {
					vscode.window.showWarningMessage(vscode.l10n.t('Hook "{0}" ({1}) can only run inside a Git repository.', hook.name, hook.trigger));
					return;
				}
			}
			if (hook.action.type === 'agent' && hook.action.prompt) {
				const promptText = hook.trigger && isGitHookTrigger(hook.trigger) && gitSnapshot
					? expandGitHookPrompt(hook.action.prompt, hook.trigger, gitSnapshot)
					: hook.action.prompt;
				await agentPanelProvider.runBatchPrompt(promptText, vscode.l10n.t('🪝 Hook: {0}', hook.name));
				return;
			}
			if (hook.action.type === 'command' && hook.action.command) {
				const runCtx = hook.trigger && isGitHookTrigger(hook.trigger) && gitSnapshot
					? {
						cwd: root,
						hook_event_name: hook.trigger,
						git_branch: gitSnapshot.branch,
						git_remote: gitSnapshot.upstream,
						git_head_sha: gitSnapshot.headSha,
						git_changed_files: hook.trigger === 'on:pre-commit' && gitSnapshot.stagedFiles.length > 0
							? gitSnapshot.stagedFiles
							: gitSnapshot.changedFiles,
					}
					: { cwd: root, hook_event_name: 'Manual' };
				const outcome = await permissionsService.createGatedRunCommand(outputChannel!)(hook.action.command, runCtx, hook.timeout);
				if (outcome.kind === 'ok') {
					outputChannel!.appendLine(`[Hooks] "${hook.name}" (manual): ${outcome.stdout || '(no output)'}`);
					vscode.window.showInformationMessage(vscode.l10n.t('Hook "{0}" ran successfully.', hook.name));
				} else {
					const message = outcome.kind === 'timeout' ? vscode.l10n.t('timed out') : outcome.stderr;
					vscode.window.showWarningMessage(vscode.l10n.t('Hook "{0}" failed: {1}', hook.name, message || vscode.l10n.t('unknown error')));
				}
			}
		}),

		vscode.commands.registerCommand('tarot.hooks.runGitEvent', async (triggerArg?: string) => {
			if (safeModeController.isActive()) {
				vscode.window.showWarningMessage(vscode.l10n.t('Tarot Safe Mode is active — Git/PR hooks are disabled. Exit Safe Mode first.'));
				return;
			}
			if (!vscode.workspace.isTrusted) {
				vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before running Git/PR hooks.'));
				return;
			}
			const normalizedArg = typeof triggerArg === 'string' ? normalizeTrigger(triggerArg) : undefined;
			let selectedTrigger: GitHookTrigger | undefined = normalizedArg && isGitHookTrigger(normalizedArg) ? normalizedArg : undefined;
			if (!selectedTrigger) {
				const picked = await vscode.window.showQuickPick(
					[
						{ label: 'on:pre-commit', description: vscode.l10n.t('Run hooks targeting staged changes before committing'), trigger: 'on:pre-commit' as GitHookTrigger },
						{ label: 'on:push', description: vscode.l10n.t('Run hooks for branch push events'), trigger: 'on:push' as GitHookTrigger },
						{ label: 'on:pull_request', description: vscode.l10n.t('Run hooks for Pull Request review / submission events'), trigger: 'on:pull_request' as GitHookTrigger },
					],
					{ title: vscode.l10n.t('Run Git / PR Automation Hooks') },
				);
				if (!picked) {
					return;
				}
				selectedTrigger = picked.trigger;
			}
			await runGitEventAutomation(selectedTrigger, { headless: false, notifyIfNone: true });
		}),

		vscode.commands.registerCommand('tarot.permissions.importExternal', async () => {
			const defaultExternal = getDefaultExternalUserPermissionsPath();
			let sourcePath: string | undefined;
			const hasDefault = await fs.access(defaultExternal).then(() => true, () => false);
			if (hasDefault) {
				const choice = await vscode.window.showQuickPick(
					[
						{ label: vscode.l10n.t('Import detected external user permissions'), description: defaultExternal, mode: 'default' as const },
						{ label: vscode.l10n.t('Choose a permissions.yaml file...'), description: vscode.l10n.t('Browse filesystem'), mode: 'browse' as const },
					],
					{ placeHolder: vscode.l10n.t('Select source permissions file to preview before importing into ~/.tarot/settings/permissions.yaml') },
				);
				if (!choice) {
					return;
				}
				sourcePath = choice.mode === 'default' ? defaultExternal : undefined;
			}
			if (!sourcePath) {
				const uris = await vscode.window.showOpenDialog({
					canSelectMany: false,
					filters: { YAML: ['yaml', 'yml'] },
					openLabel: vscode.l10n.t('Preview Permissions Import'),
				});
				sourcePath = uris?.[0]?.fsPath;
			}
			if (!sourcePath) {
				return;
			}

			const targetPath = trustService.getUserPermissionsPath();
			const preview = await previewExternalPermissionsImport(sourcePath, targetPath);
			if (preview.errors.length > 0 && preview.incomingRules.length === 0) {
				void vscode.window.showErrorMessage(vscode.l10n.t('Could not parse permissions file: {0}', preview.errors[0]));
				return;
			}
			if (preview.newRules.length === 0) {
				void vscode.window.showInformationMessage(vscode.l10n.t('All {0} permission rules are already present in ~/.tarot/settings/permissions.yaml.', preview.duplicateCount));
				return;
			}

			const previewSnippet = preview.previewLines.slice(0, 12).join('\n') + (preview.previewLines.length > 12 ? `\n... (+${preview.previewLines.length - 12} more)` : '');
			const confirmLabel = vscode.l10n.t('Merge {0} Rule(s)', preview.newRules.length);
			const answer = await vscode.window.showWarningMessage(
				vscode.l10n.t('Review and confirm merging {0} new permission rule(s) into ~/.tarot/settings/permissions.yaml:\n\n{1}', preview.newRules.length, previewSnippet),
				{ modal: true },
				confirmLabel,
			);
			if (answer !== confirmLabel) {
				return;
			}

			const result = await applyExternalPermissionsImport(preview);
			permissionsService.invalidate();
			const doc = await vscode.workspace.openTextDocument(result.targetPath);
			await vscode.window.showTextDocument(doc);
			void vscode.window.showInformationMessage(vscode.l10n.t('Imported {0} permission rule(s) into ~/.tarot/settings/permissions.yaml.', result.addedCount));
		}),

		vscode.commands.registerCommand('tarot.permissions.openUserPermissions', async () => {
			const filePath = trustService.getUserPermissionsPath();
			await fs.mkdir(path.dirname(filePath), { recursive: true });
			try {
				await fs.access(filePath);
			} catch {
				await fs.writeFile(filePath, 'version: 1\nrules: []\n', 'utf8');
			}
			const doc = await vscode.workspace.openTextDocument(filePath);
			await vscode.window.showTextDocument(doc);
		}),

		vscode.commands.registerCommand('tarot.permissions.openWorkspacePermissions', async () => {
			const root = await ensureWorkspaceFolder();
			if (!root) {
				return;
			}
			if (!trustService.requireTrustedOrWarn(vscode.l10n.t('Trust this workspace before editing its permissions.'))) {
				return;
			}
			const filePath = trustService.getWorkspacePermissionsPath(root);
			await fs.mkdir(path.dirname(filePath), { recursive: true });
			try {
				await fs.access(filePath);
			} catch {
				await fs.writeFile(filePath, 'version: 1\nrules: []\n', 'utf8');
			}
			const doc = await vscode.workspace.openTextDocument(filePath);
			await vscode.window.showTextDocument(doc);
		}),

		vscode.commands.registerCommand('tarot.skills.import', async () => {
			const scopePick = await vscode.window.showQuickPick(
				[
					{ label: vscode.l10n.t('Workspace (.tarot/skills/)'), scope: 'workspace' as const },
					{ label: vscode.l10n.t('Global (~/.tarot/skills/)'), scope: 'global' as const },
				],
				{ title: vscode.l10n.t('Import Skill — Target Scope') },
			);
			if (!scopePick) {
				return;
			}
			let targetDir: string;
			if (scopePick.scope === 'workspace') {
				const root = await ensureWorkspaceFolder();
				if (!root) {
					return;
				}
				targetDir = skillsService.getWorkspaceSkillsDir(root);
			} else {
				targetDir = skillsService.getGlobalSkillsDir();
			}

			const sourcePick = await vscode.window.showQuickPick(
				[
					{ label: vscode.l10n.t('Local Folder (containing SKILL.md)'), sourceKind: 'local' as const },
					{ label: vscode.l10n.t('GitHub / GitLab Repository URL'), sourceKind: 'git' as const },
				],
				{ title: vscode.l10n.t('Import Skill — Source') },
			);
			if (!sourcePick) {
				return;
			}
			try {
				let imported;
				if (sourcePick.sourceKind === 'local') {
					const picked = await vscode.window.showOpenDialog({
						canSelectFiles: false,
						canSelectFolders: true,
						canSelectMany: false,
						openLabel: vscode.l10n.t('Select Skill Folder'),
					});
					if (!picked?.[0]) {
						return;
					}
					imported = await skillsService.importFromLocalFolder(picked[0].fsPath, targetDir);
				} else {
					const url = await vscode.window.showInputBox({
						title: vscode.l10n.t('Import Skill from Git URL'),
						prompt: vscode.l10n.t('Enter a GitHub or GitLab repository URL (subpath /tree/<branch>/<path> supported)'),
						placeHolder: 'https://github.com/org/repo/tree/main/skills/my-skill',
					});
					if (!url?.trim()) {
						return;
					}
					imported = await skillsService.importFromGitUrl(url.trim(), targetDir);
				}
				vscode.window.showInformationMessage(vscode.l10n.t('Imported skill "{0}".', imported.name));
				const doc = await vscode.workspace.openTextDocument(imported.skillFilePath);
				await vscode.window.showTextDocument(doc);
			} catch (err) {
				vscode.window.showErrorMessage(vscode.l10n.t('Could not import skill: {0}', err instanceof Error ? err.message : String(err)));
			}
		}),

		vscode.commands.registerCommand('tarot.mcp.openConfig', async () => {
			await mcpVisualEditor.show();
		}),

		vscode.commands.registerCommand('tarot.mcp.oauthSignIn', async (serverNameArg?: string) => {
			if (safeModeController.isActive()) {
				vscode.window.showWarningMessage(vscode.l10n.t('Tarot Safe Mode is active — exit Safe Mode before signing in to MCP servers.'));
				return;
			}
			const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			const { servers } = await mcpConfigService.discover(root, vscode.workspace.isTrusted);
			const oauthServers = servers.filter(s => s.oauth?.required);
			if (oauthServers.length === 0) {
				vscode.window.showInformationMessage(vscode.l10n.t('No OAuth-enabled MCP servers configured.'));
				return;
			}
			let target = serverNameArg
				? oauthServers.find(s => s.name.toLowerCase() === serverNameArg.trim().toLowerCase())
				: undefined;
			if (!target) {
				const picked = await vscode.window.showQuickPick(
					oauthServers.map(s => ({
						label: s.name,
						description: mcpOAuthManager.getStatus(s),
						detail: s.url ?? s.command,
						server: s,
					})),
					{ title: vscode.l10n.t('Complete MCP OAuth Sign-In (Non-Blocking)') },
				);
				if (!picked) {
					return;
				}
				target = picked.server;
			}

			// Mark pending immediately in the background without blocking chat or other MCPs.
			if (mcpOAuthManager.getStatus(target) !== 'authenticated') {
				mcpOAuthManager.startDeferredSignIn(target.name);
			}

			if (target.oauth?.authUrl) {
				const openBrowserLabel = vscode.l10n.t('Open Sign-In URL');
				const enterTokenLabel = vscode.l10n.t('Enter Token Directly');
				const step = await vscode.window.showInformationMessage(
					vscode.l10n.t('MCP server "{0}" requires OAuth sign-in ({1}). Your chat and other MCP servers stay usable while pending.', target.name, target.oauth.authUrl),
					openBrowserLabel,
					enterTokenLabel,
				);
				if (!step) {
					return;
				}
				if (step === openBrowserLabel) {
					await vscode.env.openExternal(vscode.Uri.parse(target.oauth.authUrl));
				}
			}

			// Password-masked input; token is stored ONLY in OS Keychain / SecretStorage (never logged or written to .tarot/).
			const token = await vscode.window.showInputBox({
				title: vscode.l10n.t('MCP OAuth Sign-In — {0}', target.name),
				prompt: vscode.l10n.t('Paste the OAuth access token (stored securely in OS Keychain / SecretStorage, never written to .tarot/)'),
				password: true,
				ignoreFocusOut: true,
			});
			if (!token?.trim()) {
				return;
			}
			await mcpOAuthManager.completeSignIn(target.name, token);
			outputChannel!.appendLine(`[MCP OAuth] Completed sign-in for "${target.name}" (token stored in SecretStorage).`);
			mcpProvider.refresh();
			agentPanelProvider.invalidateDiscoveryCache();
			vscode.window.showInformationMessage(vscode.l10n.t('Signed in to MCP server "{0}".', target.name));
		}),

		vscode.commands.registerCommand('tarot.mcp.oauthSignOut', async (serverNameArg?: string) => {
			const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			const { servers } = await mcpConfigService.discover(root, vscode.workspace.isTrusted);
			const oauthServers = servers.filter(s => s.oauth?.required);
			let targetName = serverNameArg?.trim();
			if (!targetName) {
				if (oauthServers.length === 0) {
					vscode.window.showInformationMessage(vscode.l10n.t('No OAuth-enabled MCP servers configured.'));
					return;
				}
				const picked = await vscode.window.showQuickPick(
					oauthServers.map(s => ({ label: s.name, description: mcpOAuthManager.getStatus(s) })),
					{ title: vscode.l10n.t('Sign Out of MCP Server') },
				);
				targetName = picked?.label;
			}
			if (!targetName) {
				return;
			}
			await mcpOAuthManager.signOut(targetName);
			outputChannel!.appendLine(`[MCP OAuth] Cleared SecretStorage credentials for "${targetName}".`);
			mcpProvider.refresh();
			agentPanelProvider.invalidateDiscoveryCache();
			vscode.window.showInformationMessage(vscode.l10n.t('Signed out of MCP server "{0}" (status: Pending Sign-In).', targetName));
		}),

		vscode.commands.registerCommand('tarot.mcp.installFromCatalog', async (serverId?: string) => {
			if (safeModeController.isActive()) {
				vscode.window.showWarningMessage(vscode.l10n.t('Tarot Safe Mode is active — exit Safe Mode before installing MCP servers.'));
				return;
			}
			if (!vscode.workspace.isTrusted) {
				vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before installing servers from .tarot/settings/mcp-catalog.json.'));
				return;
			}
			const root = await ensureWorkspaceFolder();
			if (!root) {
				return;
			}
			const catalog = await mcpCatalogService.discoverCatalog(root, true);
			if (!catalog.exists || catalog.entries.length === 0) {
				vscode.window.showInformationMessage(vscode.l10n.t('No team MCP catalog entries found in .tarot/settings/mcp-catalog.json.'));
				return;
			}
			const entry = serverId
				? catalog.entries.find(e => e.id.toLowerCase() === serverId.trim().toLowerCase())
				: undefined;
			if (!entry) {
				await vscode.commands.executeCommand('tarot.mcp.browseCatalog');
				return;
			}
			const scopePick = await vscode.window.showQuickPick(
				[
					{ label: vscode.l10n.t('User (~/.tarot/settings/mcp.json)'), description: vscode.l10n.t('Personal opt-in (recommended)'), scope: 'global' as const },
					{ label: vscode.l10n.t('Workspace (.tarot/settings/mcp.json)'), description: vscode.l10n.t('Workspace-specific config'), scope: 'workspace' as const },
				],
				{ title: vscode.l10n.t('Install Team MCP Server "{0}" — Target Scope', entry.name) },
			);
			if (!scopePick) {
				return;
			}
			const detailTarget = entry.transport === 'remote'
				? `remote ${entry.url ?? ''}`
				: `stdio ${entry.command ?? ''} ${(entry.args ?? []).join(' ')}`.trim();
			const installLabel = vscode.l10n.t('Install Server');
			const confirm = await vscode.window.showWarningMessage(
				vscode.l10n.t('Install team MCP server "{0}" ({1}) into {2}?', entry.name, detailTarget, scopePick.label),
				{ modal: true },
				installLabel,
			);
			if (confirm !== installLabel) {
				return;
			}
			let res = await mcpCatalogService.installServerEntry(entry, scopePick.scope, root, true, mcpConfigService);
			if (res.alreadyExists) {
				const overwriteLabel = vscode.l10n.t('Overwrite');
				const ow = await vscode.window.showWarningMessage(
					vscode.l10n.t('MCP server "{0}" is already configured. Overwrite with the team catalog definition?', entry.id),
					{ modal: true },
					overwriteLabel,
				);
				if (ow !== overwriteLabel) {
					return;
				}
				res = await mcpCatalogService.installServerEntry(entry, scopePick.scope, root, true, mcpConfigService, { overwrite: true });
			}
			if (!res.ok) {
				vscode.window.showErrorMessage(vscode.l10n.t('Failed to install MCP server "{0}": {1}', entry.id, res.error ?? vscode.l10n.t('unknown error')));
				return;
			}
			mcpProvider.refresh();
			agentPanelProvider.invalidateDiscoveryCache();
			vscode.window.showInformationMessage(vscode.l10n.t('Installed team MCP server "{0}" into {1}.', entry.name, res.filePath ?? 'mcp.json'));
		}),

		vscode.commands.registerCommand('tarot.mcp.browseCatalog', async () => {
			if (safeModeController.isActive()) {
				vscode.window.showWarningMessage(vscode.l10n.t('Tarot Safe Mode is active — exit Safe Mode to browse the workspace MCP catalog.'));
				return;
			}
			if (!vscode.workspace.isTrusted) {
				vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before reading .tarot/settings/mcp-catalog.json.'));
				return;
			}
			const root = await ensureWorkspaceFolder();
			if (!root) {
				return;
			}
			const catalog = await mcpCatalogService.discoverCatalog(root, true);
			if (!catalog.exists) {
				const createLabel = vscode.l10n.t('Create Starter Catalog');
				const pick = await vscode.window.showInformationMessage(
					vscode.l10n.t('No team MCP catalog found at .tarot/settings/mcp-catalog.json. Create a starter catalog template?'),
					createLabel,
				);
				if (pick === createLabel) {
					const createdPath = await mcpCatalogService.ensureStarterCatalogTemplate(root);
					mcpProvider.refresh();
					const doc = await vscode.workspace.openTextDocument(createdPath);
					await vscode.window.showTextDocument(doc);
				}
				return;
			}
			for (const err of catalog.errors) {
				outputChannel!.appendLine(`[MCP Catalog] ${err}`);
			}
			if (catalog.entries.length === 0) {
				vscode.window.showWarningMessage(vscode.l10n.t('No valid MCP servers found in .tarot/settings/mcp-catalog.json. Check the Tarot IDE output channel.'));
				return;
			}
			const { servers } = await mcpConfigService.discover(root, true);
			const installedIds = new Set(servers.map(s => s.name.toLowerCase()));
			const picked = await vscode.window.showQuickPick(
				catalog.entries.map(e => ({
					label: `${installedIds.has(e.id.toLowerCase()) ? '$(pass) ' : '$(cloud-download) '}${e.name}`,
					description: `${e.id} · ${e.transport}${e.category ? ` · ${e.category}` : ''}${installedIds.has(e.id.toLowerCase()) ? ` (${vscode.l10n.t('installed')})` : ''}`,
					detail: e.description,
					entryId: e.id,
				})),
				{
					title: catalog.team
						? vscode.l10n.t('Team MCP Catalog — {0} (Opt-In Install)', catalog.team)
						: vscode.l10n.t('Workspace Team MCP Catalog (Opt-In Install)'),
					placeHolder: vscode.l10n.t('Select one approved server to install individually'),
				},
			);
			if (!picked) {
				return;
			}
			await vscode.commands.executeCommand('tarot.mcp.installFromCatalog', picked.entryId);
		}),

		vscode.commands.registerCommand('tarot.agents.createCustom', async () => {
			const scopePick = await vscode.window.showQuickPick(
				[
					{ label: vscode.l10n.t('Workspace (.tarot/agents/)'), scope: 'workspace' as const },
					{ label: vscode.l10n.t('User (~/.tarot/agents/)'), scope: 'user' as const },
				],
				{ title: vscode.l10n.t('New Custom Agent — Scope') },
			);
			if (!scopePick) {
				return;
			}
			let targetDir: string;
			if (scopePick.scope === 'workspace') {
				const root = await ensureWorkspaceFolder();
				if (!root) {
					return;
				}
				targetDir = customAgentService.getWorkspaceAgentsDir(root);
			} else {
				targetDir = customAgentService.getUserAgentsDir();
			}
			const rawName = await vscode.window.showInputBox({
				title: vscode.l10n.t('New Custom Agent'),
				prompt: vscode.l10n.t('Agent identifier (subfolders supported, e.g. reviewer or team/planner)'),
				placeHolder: 'reviewer',
			});
			if (!rawName?.trim()) {
				return;
			}
			const cleanId = rawName.trim().replace(/^\/+|\/+$/g, '').replace(/[^a-zA-Z0-9/_-]+/g, '-');
			if (!cleanId) {
				return;
			}
			const filePath = path.join(targetDir, `${cleanId}.md`);
			await fs.mkdir(path.dirname(filePath), { recursive: true });
			const content = [
				'---',
				`name: "${cleanId}"`,
				'description: "Agente especializado personalizado"',
				'includeMcpJson: true',
				'includePowers: true',
				'---',
				'',
				`# Custom Agent — ${cleanId}`,
				'',
				'Descreva o papel, as restrições e o estilo de resposta deste agente.',
				'',
			].join('\n');
			await fs.writeFile(filePath, content, 'utf8');
			const doc = await vscode.workspace.openTextDocument(filePath);
			await vscode.window.showTextDocument(doc);
		}),
	);

	// M6.33: Safe Mode commands, explicit exit confirmation, and config sync.
	let syncingSafeModeSetting = false;
	const refreshAfterSafeModeChange = () => {
		updateSafeModeStatusBar();
		permissionsService.invalidate();
		hooksProvider.refresh();
		steeringProvider.refresh();
		mcpProvider.refresh();
		skillsProvider.refresh();
		customAgentsProvider.refresh();
		installedPowersProvider.refresh();
		agentPanelProvider.invalidateDiscoveryCache();
	};
	const unsubscribeSafeModeUi = safeModeController.onDidChange(st => {
		outputChannel?.appendLine(`[SafeMode] Safe Mode ${st.active ? `ENABLED (${st.source})` : 'DISABLED'}.`);
		refreshAfterSafeModeChange();
	});

	const enableSafeModeInteractive = async (source: 'command' | 'setting' = 'command') => {
		safeModeController.enable(source);
		syncingSafeModeSetting = true;
		try {
			await vscode.workspace.getConfiguration('tarot').update('safeMode', true, vscode.ConfigurationTarget.Global);
		} finally {
			syncingSafeModeSetting = false;
		}
		vscode.window.showWarningMessage(
			vscode.l10n.t('Tarot Safe Mode enabled. AGENTS.md, Steering, Hooks, MCP, and Skills are disabled until you explicitly exit Safe Mode.'),
		);
	};

	const confirmExitSafeMode = async (): Promise<boolean> => {
		if (!safeModeController.isActive()) {
			vscode.window.showInformationMessage(vscode.l10n.t('Tarot Safe Mode is not active.'));
			return true;
		}
		const exitLabel = vscode.l10n.t('Exit Safe Mode');
		const envNotice = safeModeController.getState().envActivated
			? vscode.l10n.t(' Note: {0} is still set in the environment and will re-enable Safe Mode on next restart.', SAFE_MODE_ENV_VAR)
			: '';
		const choice = await vscode.window.showWarningMessage(
			vscode.l10n.t('Exit Tarot Safe Mode and re-enable loading AGENTS.md, Steering, Hooks, MCP, and Skills from .tarot/?{0}', envNotice),
			{ modal: true },
			exitLabel,
		);
		if (choice !== exitLabel) {
			return false;
		}
		const res = safeModeController.disable({ confirmed: true });
		if (!res.ok) {
			return false;
		}
		syncingSafeModeSetting = true;
		try {
			await vscode.workspace.getConfiguration('tarot').update('safeMode', false, vscode.ConfigurationTarget.Global);
		} finally {
			syncingSafeModeSetting = false;
		}
		vscode.window.showInformationMessage(vscode.l10n.t('Tarot Safe Mode disabled. Workspace .tarot/ features are active again.'));
		return true;
	};

	context.subscriptions.push(
		new vscode.Disposable(unsubscribeSafeModeUi),
		vscode.commands.registerCommand('tarot.safeMode.enable', async () => {
			await enableSafeModeInteractive('command');
		}),
		vscode.commands.registerCommand('tarot.safeMode.disable', async () => {
			await confirmExitSafeMode();
		}),
		vscode.commands.registerCommand('tarot.safeMode.toggle', async () => {
			if (safeModeController.isActive()) {
				await confirmExitSafeMode();
			} else {
				await enableSafeModeInteractive('command');
			}
		}),
		vscode.workspace.onDidChangeConfiguration(async e => {
			if (syncingSafeModeSetting || !e.affectsConfiguration('tarot.safeMode')) {
				return;
			}
			const nextVal = vscode.workspace.getConfiguration('tarot').get<boolean>('safeMode', false);
			const transition = safeModeController.syncFromSetting(nextVal);
			if (transition === 'needs-confirmation') {
				const exited = await confirmExitSafeMode();
				if (!exited) {
					syncingSafeModeSetting = true;
					try {
						await vscode.workspace.getConfiguration('tarot').update('safeMode', true, vscode.ConfigurationTarget.Global);
					} finally {
						syncingSafeModeSetting = false;
					}
				}
			}
		}),
	);

	// File-triggered Agent Hooks (PostFileSave/PostFileCreate/PostFileDelete) — never run
	// automatically in an untrusted workspace or while Safe Mode is active (AGENTS.md §2d, M6.33).
	const runFileTriggerHooks = async (trigger: 'PostFileSave' | 'PostFileCreate' | 'PostFileDelete', uri: vscode.Uri) => {
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!root || !vscode.workspace.isTrusted || safeModeController.isActive()) {
			return;
		}
		const relativePath = path.relative(root, uri.fsPath).replace(/\\/g, '/');
		if (relativePath.startsWith('..') || relativePath.startsWith('.tarot/hooks')) {
			return;
		}
		const hooks = await hookEngine.discover(root, vscode.workspace.isTrusted);
		if (hooks.length === 0) {
			return;
		}
		// headless: true — an automatic file-save trigger cannot show a blocking approval prompt
		// on every keystroke, so an "ask" decision silently downgrades to deny (M3.8a default policy).
		const result = await runHooksForTrigger(
			hooks, trigger, { cwd: root, file_path: relativePath },
			{ matchInput: relativePath, runCommand: permissionsService.createGatedRunCommand(outputChannel!, { headless: true }) },
		);
		for (const w of result.warnings) {
			outputChannel!.appendLine(`[Hooks] "${w.hook.name}" (${trigger}): ${w.message}`);
		}
		for (const action of result.agentActions) {
			await agentPanelProvider.runBatchPrompt(action.prompt.replace(/\{\{file\}\}/g, relativePath), vscode.l10n.t('🪝 Hook: {0}', action.hook.name));
		}
	};

	// Git / PR Event Automation Hooks (M6.26: `on:pre-commit`, `on:push`, `on:pull_request`) —
	// strictly gated on `vscode.workspace.isTrusted` and a verified Git repository.
	let lastGitSnapshot: GitEventSnapshot | undefined;
	let lastObservedPushSha: string | undefined;

	const runGitEventAutomation = async (
		trigger: GitHookTrigger,
		opts?: { readonly headless?: boolean; readonly prNumber?: number; readonly prBaseBranch?: string; readonly notifyIfNone?: boolean },
	): Promise<boolean> => {
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!root || !vscode.workspace.isTrusted || safeModeController.isActive()) {
			return true;
		}
		const snapshot = await gitReviewService.getGitEventSnapshot(root, {
			prNumber: opts?.prNumber,
			prBaseBranch: opts?.prBaseBranch,
		});
		if (!snapshot) {
			if (opts?.notifyIfNone) {
				vscode.window.showWarningMessage(vscode.l10n.t('Open a Git repository to run {0} hooks.', trigger));
			}
			return true;
		}
		const hooks = await hookEngine.discover(root, vscode.workspace.isTrusted);
		const summary = await runGitEventHooks(hooks, trigger, root, snapshot, {
			trusted: vscode.workspace.isTrusted,
			isGitRepo: true,
			runCommand: permissionsService.createGatedRunCommand(outputChannel!, { headless: opts?.headless === true }),
		});
		for (const w of summary.warnings) {
			outputChannel!.appendLine(`[Hooks] "${w.hook.name}" (${trigger}): ${w.message}`);
		}
		for (const ctx of summary.contextAppend) {
			outputChannel!.appendLine(`[Hooks] (${trigger}) ${ctx}`);
		}
		if (summary.blocked) {
			const reason = summary.blockReason ?? vscode.l10n.t('Blocked by {0} hook.', trigger);
			outputChannel!.appendLine(`[Hooks] ${trigger} blocked by "${summary.blockedBy?.name ?? 'hook'}": ${reason}`);
			vscode.window.showWarningMessage(vscode.l10n.t('Git hook "{0}" ({1}) blocked the action: {2}', summary.blockedBy?.name ?? trigger, trigger, reason));
			return false;
		}
		for (const action of summary.agentActions) {
			await agentPanelProvider.runBatchPrompt(action.prompt, vscode.l10n.t('🪝 Hook ({0}): {1}', trigger, action.hook.name));
		}
		if (opts?.notifyIfNone) {
			const ranCount = summary.contextAppend.length + summary.agentActions.length + summary.warnings.length;
			if (ranCount === 0) {
				vscode.window.showInformationMessage(vscode.l10n.t('No enabled hooks matched "{0}" on branch "{1}".', trigger, snapshot.branch || 'HEAD'));
			} else if (summary.agentActions.length === 0) {
				vscode.window.showInformationMessage(vscode.l10n.t('Git/PR hooks for "{0}" finished ({1} ran).', trigger, ranCount));
			}
		}
		return true;
	};

	const seedGitSnapshotIfTrusted = async (): Promise<void> => {
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!root || !vscode.workspace.isTrusted) {
			return;
		}
		lastGitSnapshot = await gitReviewService.getGitEventSnapshot(root);
	};

	const handleRemoteRefChange = async (): Promise<void> => {
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!root || !vscode.workspace.isTrusted) {
			return;
		}
		const next = await gitReviewService.getGitEventSnapshot(root);
		if (!next) {
			return;
		}
		const pushed = detectGitPushTransition(lastGitSnapshot, next);
		lastGitSnapshot = next;
		if (pushed && next.headSha && next.headSha !== lastObservedPushSha) {
			lastObservedPushSha = next.headSha;
			await runGitEventAutomation('on:push', { headless: true });
		}
	};

	void seedGitSnapshotIfTrusted();
	const gitRemoteRefWatcher = vscode.workspace.createFileSystemWatcher('**/.git/refs/remotes/**');

	context.subscriptions.push(
		{ dispose: () => fileHookQueue.dispose() },
		gitRemoteRefWatcher,
		gitRemoteRefWatcher.onDidCreate(() => fileHookQueue.enqueue('GitPush:remotes', handleRemoteRefChange)),
		gitRemoteRefWatcher.onDidChange(() => fileHookQueue.enqueue('GitPush:remotes', handleRemoteRefChange)),
		vscode.workspace.onDidGrantWorkspaceTrust(() => { void seedGitSnapshotIfTrusted(); }),
		vscode.workspace.onDidSaveTextDocument(doc => {
			fileHookQueue.enqueue(`PostFileSave:${doc.uri.fsPath}`, () => runFileTriggerHooks('PostFileSave', doc.uri));
		}),
		vscode.workspace.onDidCreateFiles(e => {
			for (const uri of e.files) {
				fileHookQueue.enqueue(`PostFileCreate:${uri.fsPath}`, () => runFileTriggerHooks('PostFileCreate', uri));
			}
		}),
		vscode.workspace.onDidDeleteFiles(e => {
			for (const uri of e.files) {
				fileHookQueue.enqueue(`PostFileDelete:${uri.fsPath}`, () => runFileTriggerHooks('PostFileDelete', uri));
			}
		}),
	);

	// Initial background detection of local AI CLIs (claude, agy, codex, custom)
	void runtimeManager.refresh().catch(err => {
		outputChannel?.appendLine(`[Agents] Initial refresh failed: ${err instanceof Error ? err.message : String(err)}`);
	});

	// M6.31: Multi-window session state synchronization across Tarot windows on the same workspace.
	sessionStore.startMultiWindowSync(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
	context.subscriptions.push(
		sessionStore,
		sessionStore.onDidSyncChange(() => { sessionsProvider.refresh(); }),
		vscode.workspace.onDidChangeWorkspaceFolders(() => {
			sessionStore.startMultiWindowSync(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
		}),
	);

	// M6.28: Non-blocking background hydration & expiration check for OAuth-enabled MCP servers.
	const hydrateMcpOAuthInBackground = async () => {
		if (safeModeController.isActive()) {
			return;
		}
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		const { servers } = await mcpConfigService.discover(root, vscode.workspace.isTrusted);
		await Promise.all(servers.filter(s => s.oauth?.required).map(s => mcpOAuthManager.hydrateServerStatus(s.name)));
	};
	void hydrateMcpOAuthInBackground().catch(() => undefined);
	const mcpOAuthExpiryTimer = setInterval(() => { mcpOAuthManager.checkExpirations(); }, 60_000);
	context.subscriptions.push(new vscode.Disposable(() => clearInterval(mcpOAuthExpiryTimer)));

	// Kiro-style Agent-First startup: reveal Tarot Agent in Secondary Side Bar by default.
	// Deferred to the next microtask after `activate()` finishes registering views/commands
	// instead of relying on an arbitrary setTimeout delay (TD-23).
	const openOnStartup = vscode.workspace.getConfiguration('tarot.ui').get<boolean>('openAgentPanelOnStartup', true);
	if (openOnStartup) {
		let disposed = false;
		context.subscriptions.push(new vscode.Disposable(() => { disposed = true; }));
		queueMicrotask(() => {
			if (!disposed) {
				void Promise.resolve(vscode.commands.executeCommand(`${TarotAgentPanelProvider.viewId}.focus`)).catch(() => undefined);
			}
		});
	}
}

export function deactivate(): Promise<void> | undefined {
	const service = activeLocalTelemetryService;
	activeLocalTelemetryService = undefined;
	outputChannel = undefined;
	return service?.enforceRetention().then(() => undefined, () => undefined);
}
