/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
	MultiRunCandidateInput,
	MultiRunCandidateResult,
	MultiRunSession,
	TarotMultiRunCoordinator,
} from '../agents/multiRun';
import { AgentId, AgentMode, AutonomyMode } from '../agents/types';
import { createNonce } from '../common/ids';
import { TarotPermissionsService } from '../permissions/permissionsService';

export interface MultiRunPanelStartOptions {
	readonly workspaceRoot: string;
	readonly prompt: string;
	readonly mode: AgentMode;
	readonly autonomy: AutonomyMode;
	readonly systemContext?: string;
	readonly specContext?: string;
	readonly timeoutMs: number;
	readonly candidates: readonly MultiRunCandidateInput[];
}

/**
 * M7.5 — Side-by-side Multi-CLI Comparison WebviewPanel ("Run on all").
 * Enforces strict CSP with nonce and pure DOM/textContent rendering (zero raw HTML injection).
 */
export class TarotMultiRunPanel implements vscode.Disposable {
	private panel: vscode.WebviewPanel | undefined;
	private panelDisposables: vscode.Disposable[] = [];
	private activeCts: vscode.CancellationTokenSource | undefined;
	private currentSession: MultiRunSession | undefined;
	private liveCandidates: MultiRunCandidateResult[] = [];
	private activePrompt = '';
	private activeMode: AgentMode = 'vibe';
	private activeAutonomy: AutonomyMode = 'supervised';
	private disposed = false;

	constructor(
		private readonly coordinator: TarotMultiRunCoordinator,
		private readonly permissionsService: TarotPermissionsService,
		private readonly outputChannel: vscode.OutputChannel,
	) { }

	async startComparison(options: MultiRunPanelStartOptions): Promise<void> {
		if (this.disposed) {
			return;
		}
		// Clean up any previous unresolved session before starting a fresh comparison.
		await this.cleanupUnresolvedSession();

		this.activeCts?.cancel();
		this.activeCts?.dispose();
		this.activeCts = new vscode.CancellationTokenSource();

		this.activePrompt = options.prompt;
		this.activeMode = options.mode;
		this.activeAutonomy = options.autonomy;
		this.currentSession = undefined;
		this.liveCandidates = options.candidates.map(c => ({
			agentId: c.agentId,
			displayName: c.displayName,
			status: 'pending',
			responseText: '',
			durationMs: 0,
			changedFiles: [],
			deniedWritePaths: [],
		}));

		this.ensurePanel();
		this.postState();

		try {
			const session = await this.coordinator.runOnAll(
				options.candidates,
				{
					workspaceRoot: options.workspaceRoot,
					prompt: options.prompt,
					mode: options.mode,
					autonomy: options.autonomy,
					systemContext: options.systemContext,
					specContext: options.specContext,
					timeoutMs: options.timeoutMs,
					evaluateWritePermission: async relativePath => {
						const decision = await this.permissionsService.evaluate('fs_write', relativePath);
						return { effect: decision.effect, reason: decision.reason };
					},
					onProgress: updated => {
						const idx = this.liveCandidates.findIndex(c => c.agentId === updated.agentId);
						if (idx >= 0) {
							this.liveCandidates[idx] = updated;
						} else {
							this.liveCandidates.push(updated);
						}
						this.postState();
					},
				},
				this.activeCts.token,
			);
			this.currentSession = session;
			this.liveCandidates = [...session.candidates];
			this.postState();
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			this.outputChannel.appendLine(`[MultiRun] Failed: ${msg}`);
			void vscode.window.showErrorMessage(vscode.l10n.t('Multi-CLI comparison failed: {0}', msg));
		}
	}

	private ensurePanel(): void {
		if (this.panel) {
			this.panel.reveal(vscode.ViewColumn.Active);
			return;
		}

		this.panel = vscode.window.createWebviewPanel(
			'tarot.multiRunCompare',
			vscode.l10n.t('Tarot — Compare CLIs (Run on All)'),
			vscode.ViewColumn.Active,
			{ enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] },
		);

		this.panel.onDidDispose(() => {
			this.panel = undefined;
			this.activeCts?.cancel();
			void this.cleanupUnresolvedSession();
			this.disposePanelSubscriptions();
		}, null, this.panelDisposables);

		this.panel.webview.onDidReceiveMessage(async msg => {
			if (!msg || typeof msg !== 'object') {
				return;
			}
			const m = msg as { type?: string; agentId?: string; relativePath?: string };
			if (m.type === 'accept' && typeof m.agentId === 'string') {
				await this.handleAccept(m.agentId as AgentId);
			} else if (m.type === 'discardAll') {
				await this.handleDiscardAll();
			} else if (m.type === 'cancel') {
				this.activeCts?.cancel();
			} else if (m.type === 'openDiff' && typeof m.agentId === 'string' && typeof m.relativePath === 'string') {
				await this.handleOpenDiff(m.agentId as AgentId, m.relativePath);
			}
		}, null, this.panelDisposables);

		this.panel.webview.html = this.buildHtml();
	}

	private async handleAccept(agentId: AgentId): Promise<void> {
		if (!this.currentSession || this.currentSession.resolution) {
			return;
		}
		const result = await this.coordinator.acceptCandidate(this.currentSession, agentId, {
			evaluateWritePermission: async relativePath => {
				const decision = await this.permissionsService.evaluate('fs_write', relativePath);
				return { effect: decision.effect, reason: decision.reason };
			},
			confirmAskWrite: async (relativePath, reason) => {
				const allowLabel = vscode.l10n.t('Allow Write');
				const skipLabel = vscode.l10n.t('Skip File');
				const choice = await vscode.window.showWarningMessage(
					vscode.l10n.t('Permission policy asks before writing "{0}" ({1}). Apply this change?', relativePath, reason ?? 'fs_write'),
					{ modal: true },
					allowLabel,
					skipLabel,
				);
				return choice === allowLabel;
			},
		});

		this.postState();

		if (!result.applied) {
			void vscode.window.showErrorMessage(
				vscode.l10n.t('Failed to apply changes from {0}: {1}', agentId, result.error ?? 'unknown error'),
			);
			return;
		}

		const skippedNote = result.skippedDeniedPaths.length > 0
			? vscode.l10n.t(' ({0} file(s) skipped by permissions policy)', result.skippedDeniedPaths.length)
			: '';
		void vscode.window.showInformationMessage(
			vscode.l10n.t('Accepted changes from {0} and discarded {1} temporary worktree(s){2}.', agentId, result.discardedCount, skippedNote),
		);
	}

	private async handleDiscardAll(): Promise<void> {
		this.activeCts?.cancel();
		if (!this.currentSession) {
			return;
		}
		const count = await this.coordinator.discardAll(this.currentSession);
		this.postState();
		void vscode.window.showInformationMessage(
			vscode.l10n.t('Discarded {0} comparison worktree(s). Workspace was not modified.', count),
		);
	}

	private async handleOpenDiff(agentId: AgentId, relativePath: string): Promise<void> {
		if (!this.currentSession) {
			return;
		}
		const candidate = this.currentSession.candidates.find(c => c.agentId === agentId);
		if (!candidate?.worktree) {
			return;
		}

		const wsRootAbs = path.resolve(this.currentSession.workspaceRoot);
		const wtRootAbs = path.resolve(candidate.worktree.path);
		const leftPath = path.resolve(wsRootAbs, relativePath);
		const rightPath = path.resolve(wtRootAbs, relativePath);
		if (!leftPath.startsWith(wsRootAbs + path.sep) || !rightPath.startsWith(wtRootAbs + path.sep)) {
			return;
		}

		const leftExists = await fs.access(leftPath).then(() => true).catch(() => false);
		const rightExists = await fs.access(rightPath).then(() => true).catch(() => false);
		const title = vscode.l10n.t('{0} · {1} (Workspace ↔ {2})', relativePath, candidate.displayName, agentId);

		if (leftExists && rightExists) {
			await vscode.commands.executeCommand('vscode.diff', vscode.Uri.file(leftPath), vscode.Uri.file(rightPath), title);
		} else if (rightExists) {
			await vscode.window.showTextDocument(vscode.Uri.file(rightPath), { preview: true });
		} else if (leftExists) {
			await vscode.window.showTextDocument(vscode.Uri.file(leftPath), { preview: true });
		}
	}

	private async cleanupUnresolvedSession(): Promise<void> {
		if (this.currentSession && !this.currentSession.resolution) {
			await this.coordinator.discardAll(this.currentSession).catch(() => undefined);
		}
	}

	private postState(): void {
		if (!this.panel) {
			return;
		}
		void this.panel.webview.postMessage({
			type: 'state',
			prompt: this.activePrompt,
			mode: this.activeMode,
			autonomy: this.activeAutonomy,
			resolved: Boolean(this.currentSession?.resolution),
			resolution: this.currentSession?.resolution,
			candidates: this.liveCandidates.map(c => ({
				agentId: c.agentId,
				displayName: c.displayName,
				status: c.status,
				durationMs: c.durationMs,
				responseText: c.responseText,
				error: c.error,
				hasWorktree: Boolean(c.worktree),
				deniedWritePaths: c.deniedWritePaths,
				changedFiles: c.changedFiles,
			})),
		});
	}

	private buildHtml(): string {
		const nonce = createNonce();
		const strings = {
			title: vscode.l10n.t('Multi-CLI Comparison (Run on All)'),
			discardAll: vscode.l10n.t('Discard All'),
			cancel: vscode.l10n.t('Cancel'),
			accept: vscode.l10n.t('Accept This Result'),
			openDiff: vscode.l10n.t('Open Diff'),
			noChanges: vscode.l10n.t('No file changes detected.'),
			changedFiles: vscode.l10n.t('Changed Files'),
			response: vscode.l10n.t('Response'),
			deniedWarning: vscode.l10n.t('Blocked by permissions policy (will be skipped on accept):'),
			acceptedBanner: vscode.l10n.t('Accepted winner:'),
			discardedBanner: vscode.l10n.t('All comparison worktrees were discarded.'),
		};

		return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${strings.title}</title>
<style nonce="${nonce}">
	body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); margin: 0; padding: 16px; }
	header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 12px; margin-bottom: 14px; }
	h1 { font-size: 16px; margin: 0; }
	.meta { font-size: 12px; color: var(--vscode-descriptionForeground); margin-top: 4px; }
	.prompt-box { background: var(--vscode-editorWidget-background); border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 10px 12px; margin-bottom: 14px; white-space: pre-wrap; font-size: 13px; }
	.banner { padding: 8px 12px; border-radius: 6px; margin-bottom: 14px; font-size: 13px; background: var(--vscode-inputValidation-infoBackground); border: 1px solid var(--vscode-inputValidation-infoBorder); }
	.actions { display: flex; gap: 8px; }
	button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; border-radius: 4px; padding: 6px 12px; cursor: pointer; font-size: 12px; }
	button:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
	button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
	button:disabled { opacity: 0.5; cursor: not-allowed; }
	.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; align-items: start; }
	.col { border: 1px solid var(--vscode-panel-border); border-radius: 8px; padding: 12px; background: var(--vscode-sideBar-background); display: flex; flex-direction: column; gap: 10px; }
	.col-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
	.col-title { font-weight: 600; font-size: 14px; }
	.badge { font-size: 11px; padding: 2px 7px; border-radius: 10px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
	.err { color: var(--vscode-errorForeground); font-size: 12px; white-space: pre-wrap; }
	.warn { color: var(--vscode-editorWarning-foreground); font-size: 12px; }
	.file-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 0; border-bottom: 1px solid var(--vscode-panel-border); font-size: 12px; }
	.diff { font-family: var(--vscode-editor-font-family); font-size: 11px; background: var(--vscode-editor-background); border: 1px solid var(--vscode-panel-border); border-radius: 4px; padding: 8px; overflow-x: auto; max-height: 260px; white-space: pre; }
	.diff-add { color: var(--vscode-gitDecoration-addedResourceForeground); display: block; }
	.diff-del { color: var(--vscode-gitDecoration-deletedResourceForeground); display: block; }
	.diff-hunk { color: var(--vscode-textLink-foreground); display: block; }
	.resp { font-size: 12px; white-space: pre-wrap; max-height: 220px; overflow-y: auto; background: var(--vscode-editor-background); border: 1px solid var(--vscode-panel-border); border-radius: 4px; padding: 8px; }
	.section-label { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--vscode-descriptionForeground); }
</style>
</head>
<body>
	<header>
		<div>
			<h1 id="title"></h1>
			<div class="meta" id="meta"></div>
		</div>
		<div class="actions">
			<button id="cancelBtn" class="secondary"></button>
			<button id="discardBtn" class="secondary"></button>
		</div>
	</header>
	<div id="banner" class="banner" hidden></div>
	<div id="promptBox" class="prompt-box"></div>
	<div id="grid" class="grid"></div>
<script nonce="${nonce}">
	const vscode = acquireVsCodeApi();
	const STR = ${JSON.stringify(strings)};
	document.getElementById('title').textContent = STR.title;
	const cancelBtn = document.getElementById('cancelBtn');
	const discardBtn = document.getElementById('discardBtn');
	cancelBtn.textContent = STR.cancel;
	discardBtn.textContent = STR.discardAll;
	cancelBtn.addEventListener('click', () => vscode.postMessage({ type: 'cancel' }));
	discardBtn.addEventListener('click', () => vscode.postMessage({ type: 'discardAll' }));

	function renderDiff(container, diffText) {
		const pre = document.createElement('div');
		pre.className = 'diff';
		for (const line of String(diffText || '').split('\\n')) {
			const span = document.createElement('span');
			if (line.startsWith('+') && !line.startsWith('+++')) span.className = 'diff-add';
			else if (line.startsWith('-') && !line.startsWith('---')) span.className = 'diff-del';
			else if (line.startsWith('@@')) span.className = 'diff-hunk';
			else span.style.display = 'block';
			span.textContent = line;
			pre.appendChild(span);
		}
		container.appendChild(pre);
	}

	window.addEventListener('message', ev => {
		const msg = ev.data;
		if (!msg || msg.type !== 'state') return;

		document.getElementById('meta').textContent = msg.mode + ' · ' + msg.autonomy;
		document.getElementById('promptBox').textContent = msg.prompt || '';

		const isRunning = (msg.candidates || []).some(c => c.status === 'pending' || c.status === 'running');
		cancelBtn.disabled = !isRunning;
		discardBtn.disabled = Boolean(msg.resolved) || isRunning;

		const banner = document.getElementById('banner');
		if (msg.resolution) {
			banner.hidden = false;
			banner.textContent = msg.resolution.kind === 'accepted'
				? STR.acceptedBanner + ' ' + msg.resolution.acceptedAgentId
				: STR.discardedBanner;
		} else {
			banner.hidden = true;
		}

		const grid = document.getElementById('grid');
		grid.replaceChildren();

		for (const c of (msg.candidates || [])) {
			const col = document.createElement('section');
			col.className = 'col';

			const head = document.createElement('div');
			head.className = 'col-head';
			const nameEl = document.createElement('div');
			nameEl.className = 'col-title';
			nameEl.textContent = c.displayName + ' (' + c.agentId + ')';
			const badge = document.createElement('span');
			badge.className = 'badge';
			badge.textContent = c.status + (c.durationMs ? ' · ' + Math.round(c.durationMs / 100) / 10 + 's' : '');
			head.append(nameEl, badge);
			col.appendChild(head);

			if (c.error) {
				const errEl = document.createElement('div');
				errEl.className = 'err';
				errEl.textContent = c.error;
				col.appendChild(errEl);
			}

			if (c.deniedWritePaths && c.deniedWritePaths.length > 0) {
				const warnEl = document.createElement('div');
				warnEl.className = 'warn';
				warnEl.textContent = STR.deniedWarning + ' ' + c.deniedWritePaths.join(', ');
				col.appendChild(warnEl);
			}

			const filesLabel = document.createElement('div');
			filesLabel.className = 'section-label';
			filesLabel.textContent = STR.changedFiles + ' (' + (c.changedFiles || []).length + ')';
			col.appendChild(filesLabel);

			if (!c.changedFiles || c.changedFiles.length === 0) {
				const empty = document.createElement('div');
				empty.className = 'meta';
				empty.textContent = STR.noChanges;
				col.appendChild(empty);
			} else {
				for (const f of c.changedFiles) {
					const row = document.createElement('div');
					row.className = 'file-row';
					const pathSpan = document.createElement('span');
					pathSpan.textContent = '[' + f.status + '] ' + f.relativePath;
					const openBtn = document.createElement('button');
					openBtn.className = 'secondary';
					openBtn.textContent = STR.openDiff;
					openBtn.disabled = Boolean(msg.resolved);
					openBtn.addEventListener('click', () => {
						vscode.postMessage({ type: 'openDiff', agentId: c.agentId, relativePath: f.relativePath });
					});
					row.append(pathSpan, openBtn);
					col.appendChild(row);
					if (f.diff) {
						renderDiff(col, f.diff);
					}
				}
			}

			if (c.responseText) {
				const respLabel = document.createElement('div');
				respLabel.className = 'section-label';
				respLabel.textContent = STR.response;
				const respEl = document.createElement('div');
				respEl.className = 'resp';
				respEl.textContent = c.responseText;
				col.append(respLabel, respEl);
			}

			const acceptBtn = document.createElement('button');
			acceptBtn.textContent = STR.accept;
			acceptBtn.disabled = Boolean(msg.resolved) || isRunning || !c.hasWorktree || c.status !== 'completed';
			acceptBtn.addEventListener('click', () => {
				vscode.postMessage({ type: 'accept', agentId: c.agentId });
			});
			col.appendChild(acceptBtn);

			grid.appendChild(col);
		}
	});
</script>
</body>
</html>`;
	}

	private disposePanelSubscriptions(): void {
		while (this.panelDisposables.length > 0) {
			this.panelDisposables.pop()?.dispose();
		}
	}

	dispose(): void {
		this.disposed = true;
		this.activeCts?.cancel();
		this.activeCts?.dispose();
		this.activeCts = undefined;
		void this.cleanupUnresolvedSession();
		this.disposePanelSubscriptions();
		this.panel?.dispose();
		this.panel = undefined;
	}
}
