/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { execSimple, resolveBinaryPath } from '../agents/processRunner';
import { AgentRuntimeManager } from '../agents/runtimeManager';
import { TarotSessionStore } from '../agents/sessionStore';
import {
	AgentId,
	AgentMode,
	AutonomyMode,
	ReasoningEffort,
	SpecApprovalGate,
	TaskProgressCard,
} from '../agents/types';
import { TarotCheckpointService } from '../checkpoints/checkpointService';
import { getTarotConfig } from '../config/tarotConfig';
import { TarotWorktree, TarotWorktreeManager } from '../git/worktreeManager';
import { runHooksForTrigger, TarotHookEngine } from '../hooks/hookEngine';
import { runHookCommand } from '../hooks/hookRunner';
import { HookDefinition } from '../hooks/hookTypes';
import { TarotPermissionsService } from '../permissions/permissionsService';
import { detectPbtStack, wrapPromptWithPbtInstructions } from '../specs/pbtService';
import { SpecCreationKind, SpecPhase, TarotSpecService } from '../specs/specService';
import { mergeTasksMarkdown } from '../specs/specSync';
import { computeTaskCheckpointKey, recordTaskCheckpoint } from '../specs/specTaskCheckpoints';
import { markTaskCompletedInFile, SpecTask } from '../specs/taskParser';
import { formatWaveSummaryMarkdown, runTaskWaves, TaskExecutionOutcome } from '../specs/taskRunner';

export interface PanelRunPromptOptions {
	displayPrompt?: string;
	nextApprovalGate?: SpecApprovalGate;
	onCompleted?: () => Promise<TaskProgressCard | undefined>;
	onCheckpointCreated?: (checkpointId: string | undefined, sessionId: string) => Promise<void>;
	execCwd?: string;
	explicitSkillIds?: readonly string[];
}

export interface PanelSpecCoordinatorHost {
	readonly runtimeManager: AgentRuntimeManager;
	readonly sessionStore: TarotSessionStore;
	readonly checkpointService: TarotCheckpointService;
	readonly specService: TarotSpecService;
	readonly hookEngine: TarotHookEngine;
	readonly permissionsService: TarotPermissionsService;
	readonly worktreeManager: TarotWorktreeManager;
	readonly outputChannel: vscode.OutputChannel;
	readonly runGatedHookCommand: typeof runHookCommand;
	getMode(): AgentMode;
	setModeState(mode: AgentMode): void;
	setMode(mode: AgentMode): Promise<void>;
	getAutonomy(): AutonomyMode;
	getSelectedModel(): string;
	getSelectedEffort(): ReasoningEffort;
	focusChatSurface(): Promise<void>;
	postState(): void;
	refreshChangedFiles(): Promise<void>;
	runPrompt(prompt: string, options?: PanelRunPromptOptions): Promise<boolean>;
	enqueueHookPrompt(prompt: string): void;
	drainQueuedHookPrompts(): Promise<void>;
	logHookWarnings(warnings: readonly { hook: HookDefinition; message: string }[]): void;
}

/**
 * Coordinates Spec workflows, approval gates, task waves, worktree isolation,
 * and active Spec context resolution for `TarotAgentPanelProvider` (`TD-17`).
 */
export class TarotPanelSpecCoordinator {
	constructor(private readonly host: PanelSpecCoordinatorHost) { }

	async introduceSpecInPanel(specDir: string, slug: string, creationKind: SpecCreationKind): Promise<void> {
		const activeAgent = this.host.runtimeManager.getActiveAgentId();
		const session = this.host.sessionStore.createSession(activeAgent, 'spec', this.host.getAutonomy());
		session.title = vscode.l10n.t('Spec: {0}', slug);
		this.host.setModeState('spec');

		const targetPhase: 'requirements' | 'design' = creationKind === 'feature-design-first' ? 'requirements' : 'design';
		const label = creationKind === 'feature-design-first'
			? vscode.l10n.t('Approve Design & Generate Requirements (EARS)')
			: creationKind === 'bugfix'
				? vscode.l10n.t('Approve Bugfix (EARS) & Generate Root Cause Design')
				: vscode.l10n.t('Approve Requirements (EARS) & Generate Design');

		await this.host.sessionStore.appendMessage(session, {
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

		await this.host.focusChatSurface();
		this.host.postState();
	}

	async runAnalyzeRequirements(specDir: string): Promise<void> {
		const spec = await this.host.specService.loadSpecContext(specDir);
		await this.host.setMode('spec');
		await this.host.focusChatSurface();
		await this.host.runPrompt(this.host.specService.buildAnalyzeRequirementsPrompt(spec), {
			displayPrompt: vscode.l10n.t('🔍 Analyze Requirements · {0}', spec.slug),
		});
	}

	async runQuickSpec(specDir: string, description: string): Promise<void> {
		const spec = await this.host.specService.loadSpecContext(specDir);
		const activeAgent = this.host.runtimeManager.getActiveAgentId();
		const session = this.host.sessionStore.createSession(activeAgent, 'spec', this.host.getAutonomy());
		session.title = vscode.l10n.t('Quick Spec: {0}', spec.slug);
		this.host.setModeState('spec');
		await this.host.focusChatSurface();
		this.host.postState();
		await this.host.runPrompt(this.host.specService.buildQuickSpecPrompt(spec, description), {
			displayPrompt: vscode.l10n.t('⚡ Quick Spec ({0}): {1}', spec.slug, description),
		});
	}

	async generateSpecFromActiveSession(): Promise<void> {
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!root) {
			vscode.window.showWarningMessage(vscode.l10n.t('Open a folder/workspace to generate a Spec.'));
			return;
		}
		const activeAgent = this.host.runtimeManager.getActiveAgentId();
		const session = this.host.sessionStore.getActiveSession(activeAgent, this.host.getMode(), this.host.getAutonomy());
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
		const { entryFilePath } = await this.host.specService.createSpec(root, slug, 'feature-requirements-first');
		const doc = await vscode.workspace.openTextDocument(entryFilePath);
		await vscode.window.showTextDocument(doc, { preview: false });

		const specSession = this.host.sessionStore.createSession(activeAgent, 'spec', this.host.getAutonomy());
		specSession.title = vscode.l10n.t('Spec: {0}', slug);
		this.host.setModeState('spec');
		await this.host.focusChatSurface();
		this.host.postState();
		await this.host.runPrompt(this.host.specService.buildGenerateSpecFromChatPrompt(slug, transcript), {
			displayPrompt: vscode.l10n.t('📋 Generate Spec: {0}', slug),
		});
	}

	async runSpecTask(specDir: string, lineIndex: number, overrideAgentId?: AgentId): Promise<void> {
		if (overrideAgentId) {
			await this.host.runtimeManager.setActiveAgent(overrideAgentId);
		}
		const spec = await this.host.specService.loadSpecContext(specDir);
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
		const spec = await this.host.specService.loadSpecContext(specDir);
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
					spec.taskSummary.tasks,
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
							this.host.outputChannel.appendLine(
								`[SpecWaves] Starting Wave ${waveIdx}/${totalWaves} (${parallel ? 'parallel worktrees' : 'sequential'}): ${waveTasks.map(t => `#${t.numberLabel || t.index}`).join(', ')}`,
							);
						},
					},
				);

				await this.host.refreshChangedFiles();
				this.host.postState();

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

	private async runParallelSpecTaskInWorktree(
		specDir: string,
		cwd: string,
		task: SpecTask,
		token: vscode.CancellationToken,
		runSerializedTaskWrite: <T>(fn: () => Promise<T>) => Promise<T>,
	): Promise<TaskExecutionOutcome> {
		const spec = await this.host.specService.loadSpecContext(specDir);
		const taskKey = computeTaskCheckpointKey(task);
		const workspaceHooks = vscode.workspace.isTrusted ? await this.host.hookEngine.discover(cwd, true) : [];

		if (workspaceHooks.length > 0) {
			const pre = await runHooksForTrigger(workspaceHooks, 'PreTaskExecution', { cwd, tool_name: taskKey }, { matchInput: taskKey, runCommand: this.host.runGatedHookCommand });
			this.host.logHookWarnings(pre.warnings);
			if (pre.blocked) {
				return { ok: false, error: pre.blockReason ?? 'Blocked by PreTaskExecution hook' };
			}
		}

		const activeAgentId = this.host.runtimeManager.getActiveAgentId();
		const adapter = this.host.runtimeManager.getAdapter(activeAgentId);
		if (!adapter) {
			return { ok: false, error: 'No active agent adapter available' };
		}

		const worktree = await this.host.worktreeManager.createWorktree(cwd, taskKey);
		if (!worktree) {
			return { ok: false, error: 'Failed to create isolated Git worktree' };
		}

		const session = this.host.sessionStore.createSession(adapter.id, 'spec', this.host.getAutonomy(), { background: true });
		session.title = `Wave Task #${task.numberLabel || task.index}: ${spec.slug}`;
		const basePrompt = this.host.specService.buildTaskExecutionPrompt(spec, task);
		// M7.1: only a task tagged with `**Property N:**` (taskParser.ts) gets the PBT-specific
		// instructions; every other task's prompt is unchanged.
		const prompt = task.property ? wrapPromptWithPbtInstructions(basePrompt, task, await detectPbtStack(cwd)) : basePrompt;
		const checkpointId = await this.host.checkpointService.createCheckpoint(worktree.path, session.id);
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
					autonomy: this.host.getAutonomy(),
					model: this.host.getSelectedModel(),
					effort: this.host.getSelectedEffort(),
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
				const okApply = await this.host.worktreeManager.applyWorktree(cwd, worktree, async relativePath => {
					const decision = await this.host.permissionsService.evaluate('fs_write', relativePath);
					return decision.effect !== 'deny';
				});
				if (okApply) {
					await markTaskCompletedInFile(path.join(specDir, 'tasks.md'), task.lineIndex);
				}
				return okApply;
			});

			if (applied && workspaceHooks.length > 0) {
				void runHooksForTrigger(workspaceHooks, 'PostTaskExecution', { cwd, tool_name: taskKey }, { matchInput: taskKey, runCommand: this.host.runGatedHookCommand });
			}
			return { ok: applied, checkpointId, worktreeBranch: worktree.branch, error: applied ? undefined : 'Failed to apply worktree changes' };
		} catch (err) {
			return { ok: false, checkpointId, worktreeBranch: worktree.branch, error: err instanceof Error ? err.message : String(err) };
		} finally {
			await this.host.worktreeManager.discardWorktree(cwd, worktree).catch(() => undefined);
		}
	}

	async runSyncFiles(specDir: string): Promise<void> {
		const spec = await this.host.specService.loadSpecContext(specDir);
		await this.host.setMode('spec');
		await this.host.focusChatSurface();

		const tasksFilePath = path.join(specDir, 'tasks.md');
		const previousTasksContent = await fs.readFile(tasksFilePath, 'utf8').catch(() => undefined);

		await this.host.runPrompt(this.host.specService.buildSyncFilesPrompt(spec), {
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
				const reloaded = await this.host.specService.loadSpecContext(specDir);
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
		const spec = await this.host.specService.loadSpecContext(specDir);
		const taskKey = computeTaskCheckpointKey(task);
		const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
		const workspaceHooks = vscode.workspace.isTrusted ? await this.host.hookEngine.discover(cwd, true) : [];

		if (workspaceHooks.length > 0) {
			const pre = await runHooksForTrigger(workspaceHooks, 'PreTaskExecution', { cwd, tool_name: taskKey }, { matchInput: taskKey, runCommand: this.host.runGatedHookCommand });
			this.host.logHookWarnings(pre.warnings);
			if (pre.blocked) {
				vscode.window.showWarningMessage(vscode.l10n.t('Hook "{0}" blocked Task #{1}: {2}', pre.blockedBy?.name ?? '?', task.index, pre.blockReason ?? ''));
				return false;
			}
		}

		await this.host.setMode('spec');
		await this.host.focusChatSurface();

		const basePrompt = this.host.specService.buildTaskExecutionPrompt(spec, task);
		// M7.1: only a task tagged with `**Property N:**` (taskParser.ts) gets the PBT-specific
		// instructions; every other task's prompt is unchanged.
		const prompt = task.property ? wrapPromptWithPbtInstructions(basePrompt, task, await detectPbtStack(cwd)) : basePrompt;
		const tasksFilePath = path.join(specDir, 'tasks.md');

		const worktree: TarotWorktree | undefined = await this.canUseIsolatedWorktree(cwd)
			? await this.host.worktreeManager.createWorktree(cwd, taskKey)
			: undefined;

		const succeeded = await this.host.runPrompt(prompt, {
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
				await this.host.worktreeManager.applyWorktree(cwd, worktree, async relativePath => {
					const decision = await this.host.permissionsService.evaluate('fs_write', relativePath);
					if (decision.effect === 'deny') {
						this.host.outputChannel.appendLine(`[Permissions] fs_write denied, not applied from isolated task worktree: ${relativePath}`);
						return false;
					}
					return true;
				});
			}
			await this.host.worktreeManager.discardWorktree(cwd, worktree);
			await this.host.refreshChangedFiles();
		}

		if (workspaceHooks.length > 0) {
			const post = await runHooksForTrigger(workspaceHooks, 'PostTaskExecution', { cwd, tool_name: taskKey }, { matchInput: taskKey, runCommand: this.host.runGatedHookCommand });
			this.host.logHookWarnings(post.warnings);
			for (const action of post.agentActions) {
				this.host.enqueueHookPrompt(action.prompt);
			}
			await this.host.drainQueuedHookPrompts();
		}

		return succeeded;
	}

	async handleApproveSpecGate(messageId: string): Promise<void> {
		const activeAgent = this.host.runtimeManager.getActiveAgentId();
		const session = this.host.sessionStore.getActiveSession(activeAgent, this.host.getMode(), this.host.getAutonomy());
		const msg = session.messages.find(m => m.id === messageId);
		if (!msg?.approvalGate || msg.approvalGate.approved) {
			return;
		}
		msg.approvalGate.approved = true;
		await this.host.sessionStore.saveSession(session);
		this.host.postState();

		const gate = msg.approvalGate;
		const spec = await this.host.specService.loadSpecContext(gate.specDir);
		const phasePrompt = this.host.specService.buildPhaseAdvancePrompt(spec, gate.targetPhase as SpecPhase);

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

		await this.host.runPrompt(phasePrompt, {
			displayPrompt: vscode.l10n.t('✓ {0}', gate.label),
			nextApprovalGate: nextGate,
			onCompleted: gate.targetPhase === 'tasks'
				? async () => {
					const reloaded = await this.host.specService.loadSpecContext(gate.specDir);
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

	async resolveActiveSpecContext(root: string): Promise<string | undefined> {
		const specs = await this.host.specService.listSpecs(root);
		if (specs.length === 0) {
			return undefined;
		}
		const activeFilePath = vscode.window.activeTextEditor?.document.uri.fsPath;
		const activeSpec = activeFilePath
			? specs.find(s => activeFilePath === s.dirPath || activeFilePath.startsWith(s.dirPath + path.sep))
			: undefined;
		const target = activeSpec ?? (specs.length === 1 ? specs[0] : undefined);
		if (target) {
			const loaded = await this.host.specService.loadSpecContext(target.dirPath);
			return loaded.contextText;
		}
		const list = specs.map(s => `- ${s.slug} (${s.taskSummary.done}/${s.taskSummary.total} tasks)`).join('\n');
		return `Multiple Specs exist in this workspace and none matches the active editor. Ask the user which one applies instead of assuming:\n${list}`;
	}
}
