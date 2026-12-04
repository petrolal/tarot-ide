/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { AgentRuntimeManager } from '../agents/runtimeManager';
import { TarotSessionStore } from '../agents/sessionStore';
import { AgentMode, AttachedContext, AutonomyMode, PrReviewFinding } from '../agents/types';
import { isPathInsideRoot } from '../checkpoints/pathGuard';
import { TarotCheckpointService } from '../checkpoints/checkpointService';
import { getTarotConfig } from '../config/tarotConfig';
import {
	compactConversationMessages,
	formatSessionExportBundle,
	formatSessionExportMarkdown,
} from '../context/compactionService';
import { resolveContextProvider } from '../context/contextProviders';
import { createSessionZipBufferAsync, SessionZipBinaryAttachment } from '../context/zipExporter';
import { TarotGitReviewService } from '../git/gitReviewService';
import { runHooksForTrigger, TarotHookEngine } from '../hooks/hookEngine';
import { runHookCommand } from '../hooks/hookRunner';
import { HookDefinition } from '../hooks/hookTypes';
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
import { TarotReviewSessionService } from '../review/reviewSessionService';
import { PanelRunPromptOptions } from './panelSpecCoordinator';
import { buildRewindActionChoices, buildRewindTurns, parseRewindTurnArg, RewindTurn } from './rewindModel';

export interface PanelSessionOpsHost {
	readonly runtimeManager: AgentRuntimeManager;
	readonly sessionStore: TarotSessionStore;
	readonly checkpointService: TarotCheckpointService;
	readonly gitReviewService: TarotGitReviewService;
	readonly hookEngine: TarotHookEngine;
	readonly outputChannel: vscode.OutputChannel;
	readonly runGatedHookCommand: typeof runHookCommand;
	getReviewSessionService(): TarotReviewSessionService | undefined;
	getMode(): AgentMode;
	setModeState(mode: AgentMode): void;
	getAutonomy(): AutonomyMode;
	setAutonomyState(autonomy: AutonomyMode): void;
	isSessionRunning(sessionId: string): boolean;
	resolveSessionCwd(session: { readonly worktreePath?: string; readonly repoRoot?: string }): string | undefined;
	clearAttachments(): void;
	addAttachment(att: AttachedContext): void;
	focusChatSurface(): Promise<void>;
	postState(): void;
	refreshChangedFiles(): Promise<void>;
	runPrompt(prompt: string, options?: PanelRunPromptOptions): Promise<boolean>;
	logHookWarnings(warnings: readonly { hook: HookDefinition; message: string }[]): void;
}

/**
 * Coordinates session-level operations (Rewind, History, Export/ZIP, Compaction,
 * Pre-PR Review, Bugbot PR Review, and Autofix) for `TarotAgentPanelProvider` (`TD-17`).
 */
export class TarotPanelSessionOperations {
	constructor(private readonly host: PanelSessionOpsHost) { }

	async rewindActiveSession(turnArg?: string): Promise<void> {
		const activeAgent = this.host.runtimeManager.getActiveAgentId();
		const session = this.host.sessionStore.getActiveSession(activeAgent, this.host.getMode(), this.host.getAutonomy());
		if (this.host.isSessionRunning(session.id)) {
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

		const cwd = this.host.resolveSessionCwd(session);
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
			await this.host.sessionStore.forkSession(session, selectedTurn.forkUpToMessageId);
			this.host.clearAttachments();
			this.host.postState();
			void vscode.window.showInformationMessage(vscode.l10n.t('Forked session from Turn {0}.', selectedTurn.turnNumber));
			return;
		}

		if (selectedTurn.checkpointId && cwd) {
			const restored = await this.host.checkpointService.restoreCheckpoint(cwd, session.id, selectedTurn.checkpointId);
			if (restored) {
				await this.host.sessionStore.truncateBeforeCheckpoint(session, selectedTurn.checkpointId);
				const review = this.host.getReviewSessionService();
				if (review?.getActiveSessionInfo()?.sessionId === session.id) {
					await review.markResolvedExternally();
				}
				await this.host.refreshChangedFiles();
				this.host.postState();
				void vscode.window.showInformationMessage(vscode.l10n.t('Rewound session and restored files to before Turn {0}.', selectedTurn.turnNumber));
			}
		}
	}

	async openSessionHistory(): Promise<void> {
		if (!vscode.workspace.isTrusted) {
			vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before browsing saved session history.'));
			return;
		}
		const persisted = await this.host.sessionStore.listPersistedSessions();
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
			await this.host.sessionStore.deletePersistedSession(picked.session.id);
			if (this.host.sessionStore.listSessions().some(s => s.id === picked.session.id)) {
				this.host.sessionStore.closeSession(picked.session.id, this.host.runtimeManager.getActiveAgentId());
			}
			this.host.postState();
			vscode.window.showInformationMessage(vscode.l10n.t('Deleted session "{0}".', picked.session.title));
			return;
		}
		const opened = this.host.sessionStore.openPersistedSession(picked.session);
		this.host.setModeState(opened.mode);
		this.host.setAutonomyState(opened.autonomy);
		this.host.postState();
		await this.host.focusChatSurface();
	}

	async exportActiveSession(): Promise<void> {
		const session = this.host.sessionStore.getActiveSession(this.host.runtimeManager.getActiveAgentId(), this.host.getMode(), this.host.getAutonomy());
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
		const session = this.host.sessionStore.getActiveSession(this.host.runtimeManager.getActiveAgentId(), this.host.getMode(), this.host.getAutonomy());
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
		const session = this.host.sessionStore.getActiveSession(this.host.runtimeManager.getActiveAgentId(), this.host.getMode(), this.host.getAutonomy());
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
		const hooks = vscode.workspace.isTrusted ? await this.host.hookEngine.discover(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath, true) : [];
		if (hooks.length > 0) {
			const pre = await runHooksForTrigger(hooks, 'PreCompaction', { cwd, session_id: session.id }, { runCommand: this.host.runGatedHookCommand });
			this.host.logHookWarnings(pre.warnings);
			if (pre.blocked) {
				vscode.window.showWarningMessage(vscode.l10n.t('Compaction cancelled by hook "{0}": {1}', pre.blockedBy?.name ?? '?', pre.blockReason ?? ''));
				return false;
			}
		}

		let postContext: string | undefined;
		if (hooks.length > 0) {
			const post = await runHooksForTrigger(hooks, 'PostCompaction', { cwd, session_id: session.id }, { runCommand: this.host.runGatedHookCommand });
			this.host.logHookWarnings(post.warnings);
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
		await this.host.sessionStore.saveSession(session);
		this.host.postState();
		this.host.outputChannel.appendLine(`[Compaction] Compacted ${result.removedCount} message(s) in ${session.id}${trimmedGuidance ? ` (Guided Focus: ${trimmedGuidance})` : ''}.`);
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
		const activeAgent = this.host.runtimeManager.getActiveAgentId();
		const available = this.host.runtimeManager.getStatuses().filter(s => s.available);
		const reviewer = available.find(s => s.id !== activeAgent) ?? available[0];
		if (reviewer && reviewer.id !== activeAgent) {
			await this.host.runtimeManager.setActiveAgent(reviewer.id);
		}
		const diffAtt = await resolveContextProvider('gitDiff');
		const probAtt = await resolveContextProvider('problems');
		if (diffAtt) {
			this.host.addAttachment(diffAtt);
		}
		if (probAtt) {
			this.host.addAttachment(probAtt);
		}
		await this.host.focusChatSurface();
		await this.host.runPrompt(
			'Faça uma revisão Pre-PR completa das alterações atuais (#Git Diff) e diagnósticos (#Problems). Avalie corretude, riscos de segurança, cobertura de testes e aderência à Spec ativa, e entregue ao final um Evidence Summary estruturado (o que foi verificado, o que passou e eventuais bloqueios).',
			{ displayPrompt: vscode.l10n.t('🔍 Pre-PR Review ({0})', reviewer?.displayName ?? activeAgent) },
		);
	}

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
			const changedFiles = await this.host.gitReviewService.getChangedFiles(cwd);
			if (changedFiles.length === 0) {
				vscode.window.showInformationMessage(vscode.l10n.t('No local changes to review.'));
				return;
			}
			localFiles = await this.host.gitReviewService.buildLocalReviewContext(cwd, changedFiles);
			diffText = formatLocalReviewDiffText(localFiles) || await this.host.gitReviewService.getFullDiffText(cwd);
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
			const remoteDiff = await this.host.gitReviewService.getRemotePrDiffText(cwd, prNumber);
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

		const activeAgent = this.host.runtimeManager.getActiveAgentId();
		const adapter = this.host.runtimeManager.getAdapter(activeAgent);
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

		const session = this.host.sessionStore.getActiveSession(activeAgent, this.host.getMode(), this.host.getAutonomy());
		await this.host.sessionStore.appendMessage(session, {
			role: 'assistant',
			agentId: activeAgent,
			mode: this.host.getMode(),
			content: formatPrReviewReportMarkdown(findings, source),
			prReview: { source: source.kind, prNumber: source.prNumber, findings },
		});
		this.host.postState();
		await this.host.focusChatSurface();
	}

	async runPrAutofix(messageId: string, findingId: string): Promise<void> {
		if (!vscode.workspace.isTrusted) {
			vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before running Autofix.'));
			return;
		}
		const originSession = this.host.sessionStore.listSessions().find(s => s.messages.some(m => m.id === messageId));
		const msg = originSession?.messages.find(m => m.id === messageId);
		const finding: PrReviewFinding | undefined = msg?.prReview?.findings.find(f => f.id === findingId);
		if (!finding || !originSession) {
			return;
		}

		finding.autofixStatus = 'running';
		this.host.postState();

		const activeAgent = this.host.runtimeManager.getActiveAgentId();
		const bgSession = this.host.sessionStore.createSession(activeAgent, 'vibe', this.host.getAutonomy());
		bgSession.title = vscode.l10n.t('Autofix: {0}', finding.summary.slice(0, 60));
		this.host.setModeState('vibe');
		this.host.postState();

		const prompt = buildAutofixPrompt(finding);
		const succeeded = await this.host.runPrompt(prompt, { displayPrompt: vscode.l10n.t('✦ Autofix: {0}', finding.summary) });
		finding.autofixStatus = succeeded ? 'applied' : 'failed';
		await this.host.sessionStore.saveSession(originSession);
		this.host.postState();
	}
}
