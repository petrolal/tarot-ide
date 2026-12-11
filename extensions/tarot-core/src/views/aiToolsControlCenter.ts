/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { AgentRuntimeManager } from '../agents/runtimeManager';
import { createNonce } from '../common/ids';
import { getTarotConfig } from '../config/tarotConfig';
import { TarotMcpConfigService } from '../mcp/mcpConfigService';
import { isTarotSafeModeActive } from '../permissions/safeMode';
import { LocalTelemetryService } from '../telemetry/localTelemetryService';
import {
	AiToolsControlCenterSnapshot,
	buildAiToolsControlCenterHtml,
	buildAiToolsControlCenterSnapshot,
	isValidDefaultAgentChoice,
	updateMcpServerTelemetryOptIn,
} from './aiToolsControlCenterModel';
import { getWorkspaceRoot } from './tarotSidebarViews';

export interface AiToolsControlCenterDeps {
	readonly runtimeManager: AgentRuntimeManager;
	readonly mcpConfigService: TarotMcpConfigService;
	readonly localTelemetryService: LocalTelemetryService;
	readonly outputChannel?: vscode.OutputChannel;
}

let activePanel: vscode.WebviewPanel | undefined;
let activeDeps: AiToolsControlCenterDeps | undefined;
let pendingOpen: Promise<void> | undefined;

async function collectControlCenterSnapshot(deps: AiToolsControlCenterDeps): Promise<AiToolsControlCenterSnapshot> {
	const trusted = vscode.workspace.isTrusted;
	const safeMode = isTarotSafeModeActive();
	const workspaceRoot = getWorkspaceRoot();
	const config = getTarotConfig();

	if (deps.runtimeManager.getStatuses().length === 0) {
		await deps.runtimeManager.refresh();
	}

	const [mcpRes, telemetrySummary] = await Promise.all([
		deps.mcpConfigService.discover(workspaceRoot, trusted),
		deps.localTelemetryService.summarize(),
	]);

	return buildAiToolsControlCenterSnapshot({
		statuses: deps.runtimeManager.getStatuses(),
		activeAgentId: deps.runtimeManager.getActiveAgentId(),
		defaultAgent: config.defaultAgent,
		mcpServers: mcpRes.servers,
		mcpErrors: mcpRes.errors,
		telemetrySummary,
		trusted,
		safeMode,
		retentionDays: deps.localTelemetryService.retentionDays,
		maxBytes: deps.localTelemetryService.maxBytes,
		telemetryDir: deps.localTelemetryService.baseDir,
	});
}

/**
 * Opens (or reveals) the singleton AI Tools & MCP Control Center webview panel (`E02-REQ-04`, `E02-REQ-05`).
 */
export async function openAiToolsControlCenter(deps: AiToolsControlCenterDeps): Promise<void> {
	activeDeps = deps;
	if (pendingOpen) {
		await pendingOpen;
		if (activePanel) {
			activePanel.reveal(vscode.ViewColumn.Active);
		}
		return;
	}

	const runOpen = async (): Promise<void> => {
		const initialSnapshot = await collectControlCenterSnapshot(deps);

		if (activePanel) {
			activePanel.reveal(vscode.ViewColumn.Active);
			void activePanel.webview.postMessage({ type: 'render', snapshot: initialSnapshot });
			return;
		}

		const panel = vscode.window.createWebviewPanel(
			'tarot.aiToolsControlCenter',
			vscode.l10n.t('AI Tools & MCP Control Center'),
			vscode.ViewColumn.Active,
			{ enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] },
		);
		activePanel = panel;

		const postRefresh = async (refreshAgents = false): Promise<void> => {
			if (activePanel !== panel || !activeDeps) {
				return;
			}
			if (refreshAgents) {
				await activeDeps.runtimeManager.refresh();
				if (activePanel !== panel || !activeDeps) {
					return;
				}
			}
			const snapshot = await collectControlCenterSnapshot(activeDeps);
			if (activePanel !== panel) {
				return;
			}
			void panel.webview.postMessage({ type: 'render', snapshot });
		};

		const disposables: vscode.Disposable[] = [
			deps.runtimeManager.onDidChangeAgents(() => {
				void postRefresh(false);
			}),
			deps.runtimeManager.onDidChangeActiveAgent(() => {
				void postRefresh(false);
			}),
			vscode.workspace.onDidGrantWorkspaceTrust(() => {
				void postRefresh(false);
			}),
			vscode.workspace.onDidChangeConfiguration(e => {
				if (e.affectsConfiguration('tarot.agents') || e.affectsConfiguration('tarot.safeMode')) {
					void postRefresh(false);
				}
			}),
		];

		panel.webview.onDidReceiveMessage(async (msg: unknown) => {
			if (!msg || typeof msg !== 'object' || activePanel !== panel || !activeDeps) {
				return;
			}
			const m = msg as Record<string, unknown>;
			try {
				if (m.type === 'refresh') {
					await postRefresh(true);
				} else if (m.type === 'openMcpConfig') {
					await vscode.commands.executeCommand('tarot.mcp.openConfig');
				} else if (m.type === 'setActiveAgent' && typeof m.agentId === 'string') {
					const status = activeDeps.runtimeManager.getStatuses().find(s => s.id === m.agentId);
					if (status && !status.available) {
						vscode.window.showWarningMessage(
							vscode.l10n.t('{0} is not installed. {1}', status.displayName, status.installHint ?? ''),
						);
					} else {
						await activeDeps.runtimeManager.setActiveAgent(m.agentId);
					}
					await postRefresh(false);
				} else if (m.type === 'setDefaultAgent' && typeof m.agentId === 'string') {
					if (!isValidDefaultAgentChoice(m.agentId)) {
						vscode.window.showWarningMessage(
							vscode.l10n.t('"{0}" cannot be set as the default agent.', m.agentId),
						);
						await postRefresh(false);
						return;
					}
					await vscode.workspace.getConfiguration('tarot').update(
						'agents.default',
						m.agentId,
						vscode.ConfigurationTarget.Global,
					);
					await postRefresh(false);
				} else if (m.type === 'toggleMcpTelemetryOptIn' && typeof m.serverName === 'string') {
					const trusted = vscode.workspace.isTrusted;
					const safeMode = isTarotSafeModeActive();
					const discovered = await activeDeps.mcpConfigService.discover(getWorkspaceRoot(), trusted);
					const targetServer = discovered.servers.find(s => s.name === m.serverName);
					if (!targetServer) {
						vscode.window.showWarningMessage(
							vscode.l10n.t('Could not update MCP telemetry setting for "{0}".', m.serverName),
						);
						await postRefresh(false);
						return;
					}
					const result = await updateMcpServerTelemetryOptIn({
						sourceFile: targetServer.sourceFile,
						scope: targetServer.scope,
						serverName: targetServer.name,
						telemetryOptIn: m.telemetryOptIn === true,
						trusted,
						safeMode,
					});
					if (!result.updated) {
						if (result.reason === 'safe_mode') {
							vscode.window.showWarningMessage(vscode.l10n.t('Tarot Safe Mode is active — exit Safe Mode before modifying MCP settings.'));
						} else if (result.reason === 'untrusted_workspace') {
							vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before modifying workspace MCP settings.'));
						} else if (result.reason === 'read_only_external') {
							vscode.window.showWarningMessage(vscode.l10n.t('External or Power MCP configs are read-only — only .tarot/settings/mcp.json can be updated.'));
						} else {
							vscode.window.showWarningMessage(vscode.l10n.t('Could not update MCP telemetry setting for "{0}".', targetServer.name));
						}
					}
					await postRefresh(false);
				} else if (m.type === 'purgeTelemetry') {
					const res = await activeDeps.localTelemetryService.enforceRetention();
					const deleted = res.deletedExpired.length + res.deletedForCap.length;
					if (deleted > 0) {
						vscode.window.showInformationMessage(vscode.l10n.t('Purged {0} expired local telemetry file(s).', deleted));
					} else {
						vscode.window.showInformationMessage(vscode.l10n.t('Local telemetry logs are already within retention limits.'));
					}
					await postRefresh(false);
				}
			} catch (err) {
				const detail = err instanceof Error ? err.message : String(err);
				activeDeps?.outputChannel?.appendLine(`[AiToolsControlCenter] Action failed: ${detail}`);
				vscode.window.showErrorMessage(vscode.l10n.t('AI Tools Control Center action failed: {0}', detail));
				await postRefresh(false);
			}
		}, null, disposables);

		panel.onDidDispose(() => {
			if (activePanel === panel) {
				activePanel = undefined;
				activeDeps = undefined;
			}
			while (disposables.length) {
				disposables.pop()?.dispose();
			}
		});

		panel.webview.html = buildAiToolsControlCenterHtml({
			cspSource: panel.webview.cspSource,
			snapshot: initialSnapshot,
			nonce: createNonce(),
		});
	};

	pendingOpen = runOpen().finally(() => {
		pendingOpen = undefined;
	});
	await pendingOpen;
}
