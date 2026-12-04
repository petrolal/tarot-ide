/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'node:path';
import * as vscode from 'vscode';
import { AgentRuntimeManager } from '../agents/runtimeManager';
import { isKiroInteropEnabled } from '../config/kiroInterop';
import { getTarotConfig } from '../config/tarotConfig';
import { TarotCheckpointService } from '../checkpoints/checkpointService';
import { executePendingShellCommand } from './pendingShellCard';
import { TarotGitReviewService } from '../git/gitReviewService';
import { migrateExternalSddToTarot } from '../interop/workspaceMigration';
import { TarotPermissionsService } from '../permissions/permissionsService';
import { isTarotSafeModeActive } from '../permissions/safeMode';
import {
	buildEvidenceSummary,
	detectEvidenceCommands,
	EvidenceCommandRun,
	EvidenceSummaryInput,
	formatEvidenceSummaryMarkdown,
	truncateOutputExcerpt,
} from '../specs/evidenceSummary';
import {
	addPendingReviewComment,
	clearPendingReviewComments,
	formatMarkdownReviewBatch,
	readPendingReviewComments,
} from '../specs/markdownReview';
import { SpecMarkdownReviewCodeLensProvider } from '../specs/markdownReviewCodeLensProvider';
import { analyzeSpecDrift, buildDriftAgentPrompt, formatDriftReportMarkdown } from '../specs/specDriftCheck';
import { SpecCreationKind, TarotSpecService } from '../specs/specService';
import { readTaskCheckpoint } from '../specs/specTaskCheckpoints';
import { SpecTaskCodeLensProvider } from '../specs/taskCodeLensProvider';
import { TarotAgentPanelProvider } from '../views/agentPanelView';
import { SpecsTreeProvider } from '../views/tarotSidebarViews';

export interface SpecCommandsDeps {
	readonly specService: TarotSpecService;
	readonly runtimeManager: AgentRuntimeManager;
	readonly checkpointService: TarotCheckpointService;
	readonly gitReviewService: TarotGitReviewService;
	readonly permissionsService: TarotPermissionsService;
	readonly specsProvider: SpecsTreeProvider;
	readonly specCodeLensProvider: SpecTaskCodeLensProvider;
	readonly markdownReviewCodeLensProvider: SpecMarkdownReviewCodeLensProvider;
	readonly agentPanelProvider: TarotAgentPanelProvider;
	readonly ensureWorkspaceFolder: () => Promise<string | undefined>;
}

async function resolveSpecDirFromUriOrPick(
	uri: vscode.Uri | undefined,
	specService: TarotSpecService,
	ensureWorkspaceFolder: () => Promise<string | undefined>,
	title = vscode.l10n.t('Pick Spec'),
): Promise<string | undefined> {
	if (uri) {
		return path.dirname(uri.fsPath);
	}
	const activePath = vscode.window.activeTextEditor?.document.uri.fsPath;
	const normActive = activePath?.replace(/\\/g, '/');
	if (activePath && normActive && (normActive.includes('/.tarot/specs/') || (isKiroInteropEnabled() && normActive.includes('/.kiro/specs/')))) {
		return path.dirname(activePath);
	}
	const root = await ensureWorkspaceFolder();
	if (!root) {
		return undefined;
	}
	const specs = await specService.listSpecs(root);
	if (specs.length === 0) {
		vscode.window.showInformationMessage(vscode.l10n.t('No Specs found in .tarot/specs/.'));
		return undefined;
	}
	const picked = await vscode.window.showQuickPick(
		specs.map(s => ({ label: s.slug, description: s.kind, specDir: s.dirPath })),
		{ title },
	);
	return picked?.specDir;
}

export function registerSpecCommands(deps: SpecCommandsDeps): vscode.Disposable[] {
	return [
		vscode.commands.registerCommand('tarot.specs.create', async (presetKind?: SpecCreationKind) => {
			const root = await deps.ensureWorkspaceFolder();
			if (!root) {
				return;
			}
			let chosenKind: SpecCreationKind | undefined = presetKind;
			if (!chosenKind) {
				const defaultWorkflow = getTarotConfig().defaultSpecWorkflow;
				if (defaultWorkflow === 'quick-spec') {
					await vscode.commands.executeCommand('tarot.specs.quickSpec');
					return;
				}
				if (defaultWorkflow === 'requirements-first' || defaultWorkflow === 'spec') {
					chosenKind = 'feature-requirements-first';
				} else if (defaultWorkflow === 'design-first') {
					chosenKind = 'feature-design-first';
				} else if (defaultWorkflow === 'bugfix') {
					chosenKind = 'bugfix';
				}
			}
			if (!chosenKind) {
				const kindPick = await vscode.window.showQuickPick(
					[
						{
							label: vscode.l10n.t('Feature (Requirements-First · EARS)'),
							description: vscode.l10n.t('requirements.md → design.md → tasks.md'),
							detail: vscode.l10n.t('Default Tarot workflow: start by defining requirements in EARS notation (WHEN ... THE SYSTEM SHALL ...).'),
							specKind: 'feature-requirements-first' as SpecCreationKind,
						},
						{
							label: vscode.l10n.t('Feature (Design-First · Architecture)'),
							description: vscode.l10n.t('design.md → requirements.md → tasks.md'),
							detail: vscode.l10n.t('Best when the technical architecture and interfaces are defined first.'),
							specKind: 'feature-design-first' as SpecCreationKind,
						},
						{
							label: vscode.l10n.t('Bugfix (EARS · Regression)'),
							description: vscode.l10n.t('bugfix.md → design.md → tasks.md'),
							detail: vscode.l10n.t('Three mandatory EARS blocks: Current Behavior, Expected Behavior and Unchanged Behavior.'),
							specKind: 'bugfix' as SpecCreationKind,
						},
					],
					{ title: vscode.l10n.t('Tarot IDE — Spec Type') },
				);
				if (!kindPick) {
					return;
				}
				chosenKind = kindPick.specKind;
			}

			const rawName = await vscode.window.showInputBox({
				title: vscode.l10n.t('Tarot IDE — New Spec'),
				prompt: chosenKind === 'bugfix'
					? vscode.l10n.t('Bugfix slug (e.g. fix-oauth-refresh-race)')
					: vscode.l10n.t('Feature slug (e.g. auth-oauth, agent-hooks)'),
				placeHolder: chosenKind === 'bugfix' ? 'fix-my-bug' : 'my-feature',
			});
			if (!rawName) {
				return;
			}
			const slug = rawName.trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '');
			if (!slug) {
				return;
			}

			const { dirPath, entryFilePath } = await deps.specService.createSpec(root, slug, chosenKind);
			deps.specsProvider.refresh();
			const doc = await vscode.workspace.openTextDocument(entryFilePath);
			await vscode.window.showTextDocument(doc);
			await deps.agentPanelProvider.introduceSpecInPanel(dirPath, slug, chosenKind);
		}),

		vscode.commands.registerCommand('tarot.specs.runTask', async (uri?: vscode.Uri, lineIndex?: number) => {
			if (!uri || typeof lineIndex !== 'number') {
				return;
			}
			const specDir = path.dirname(uri.fsPath);
			await deps.agentPanelProvider.runSpecTask(specDir, lineIndex);
			deps.specsProvider.refresh();
			deps.specCodeLensProvider.refresh();
		}),

		vscode.commands.registerCommand('tarot.specs.runTaskWith', async (uri?: vscode.Uri, lineIndex?: number) => {
			if (!uri || typeof lineIndex !== 'number') {
				return;
			}
			const available = deps.runtimeManager.getStatuses().filter(s => s.available);
			if (available.length === 0) {
				vscode.window.showWarningMessage(vscode.l10n.t('No local agent CLI available (claude, agy, codex).'));
				return;
			}
			const picked = await vscode.window.showQuickPick(
				available.map(s => ({
					label: s.displayName,
					description: s.version ?? s.binary,
					agentId: s.id,
				})),
				{ title: vscode.l10n.t('Tarot IDE — Pick Agent to Run Task') },
			);
			if (!picked) {
				return;
			}
			const specDir = path.dirname(uri.fsPath);
			await deps.agentPanelProvider.runSpecTask(specDir, lineIndex, picked.agentId);
			deps.specsProvider.refresh();
			deps.specCodeLensProvider.refresh();
		}),

		vscode.commands.registerCommand('tarot.specs.runAllTasks', async (uri?: vscode.Uri) => {
			const specDir = await resolveSpecDirFromUriOrPick(uri, deps.specService, deps.ensureWorkspaceFolder);
			if (!specDir) {
				return;
			}
			const picked = await vscode.window.showQuickPick(
				[
					{ label: vscode.l10n.t('Keep optional tasks skipped (fast MVP)'), includeOptional: false },
					{ label: vscode.l10n.t('Make every task mandatory'), includeOptional: true },
				],
				{ title: vscode.l10n.t('Run all Tasks — Optional Tasks (*)') },
			);
			if (!picked) {
				return;
			}
			const modePick = await vscode.window.showQuickPick(
				[
					{
						label: vscode.l10n.t('$(git-branch) Parallel Waves in Isolated Worktrees (up to 3/wave)'),
						description: vscode.l10n.t('Runs independent tasks concurrently in disposable Git worktrees'),
						concurrency: 3,
					},
					{
						label: vscode.l10n.t('$(list-ordered) Sequential (1 task at a time)'),
						description: vscode.l10n.t('Runs each task interactively in the Agent Panel'),
						concurrency: 1,
					},
				],
				{ title: vscode.l10n.t('Run all Tasks — Execution Mode (M6.16)') },
			);
			if (!modePick) {
				return;
			}
			await deps.agentPanelProvider.runAllSpecTasks(specDir, picked.includeOptional, modePick.concurrency);
			deps.specsProvider.refresh();
			deps.specCodeLensProvider.refresh();
		}),

		vscode.commands.registerCommand('tarot.specs.syncFiles', async (uri?: vscode.Uri) => {
			const specDir = await resolveSpecDirFromUriOrPick(uri, deps.specService, deps.ensureWorkspaceFolder);
			if (!specDir) {
				return;
			}
			await deps.agentPanelProvider.runSyncFiles(specDir);
			deps.specsProvider.refresh();
			deps.specCodeLensProvider.refresh();
		}),

		vscode.commands.registerCommand('tarot.specs.viewTaskChanges', async (uri?: vscode.Uri, _lineIndex?: number, taskKey?: string, legacyTaskKey?: string) => {
			if (!uri || !taskKey) {
				return;
			}
			const specDir = path.dirname(uri.fsPath);
			const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			if (!cwd) {
				return;
			}
			const record = await readTaskCheckpoint(specDir, taskKey, legacyTaskKey);
			if (!record) {
				vscode.window.showInformationMessage(vscode.l10n.t('No recorded checkpoint for this task yet (it may predate M3.6.7).'));
				return;
			}
			const diffEntries = await deps.checkpointService.getCheckpointDiff(cwd, record.sessionId, record.checkpointId);
			if (diffEntries.length === 0) {
				vscode.window.showInformationMessage(vscode.l10n.t('No file changes detected for this task.'));
				return;
			}

			const picked = diffEntries.length === 1
				? diffEntries[0]
				: (await vscode.window.showQuickPick(
					diffEntries.map(e => ({ label: e.relativePath, description: e.status, entry: e })),
					{ title: vscode.l10n.t('View changes — Task #{0}', taskKey) },
				))?.entry;
			if (!picked) {
				return;
			}

			const leftUri = picked.backupAbsPath ? vscode.Uri.file(picked.backupAbsPath) : vscode.Uri.parse('tarot-empty:/before');
			const rightUri = picked.status === 'deleted' ? vscode.Uri.parse('tarot-empty:/after') : vscode.Uri.file(path.join(cwd, picked.relativePath));
			await vscode.commands.executeCommand('vscode.diff', leftUri, rightUri, vscode.l10n.t('Task #{0}: {1} ({2})', taskKey, picked.relativePath, picked.status));
		}),

		vscode.commands.registerCommand('tarot.specs.openPhase', async (filePath?: string) => {
			if (!filePath) {
				return;
			}
			try {
				const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
				await vscode.window.showTextDocument(doc, { preview: false });
			} catch {
				vscode.window.showWarningMessage(vscode.l10n.t('Spec phase file does not exist yet: {0}', path.basename(filePath)));
			}
		}),

		vscode.commands.registerCommand('tarot.specs.analyzeRequirements', async (specDirArg?: string) => {
			const specDir = specDirArg ?? await resolveSpecDirFromUriOrPick(
				undefined,
				deps.specService,
				deps.ensureWorkspaceFolder,
				vscode.l10n.t('Analyze Requirements — Pick Spec'),
			);
			if (specDir) {
				await deps.agentPanelProvider.runAnalyzeRequirements(specDir);
			}
		}),

		vscode.commands.registerCommand('tarot.specs.quickSpec', async () => {
			const root = await deps.ensureWorkspaceFolder();
			if (!root) {
				return;
			}
			const description = await vscode.window.showInputBox({
				title: vscode.l10n.t('Tarot IDE — Quick Spec'),
				prompt: vscode.l10n.t('Describe what you want to build (generates requirements, design & tasks without approval gates)'),
				placeHolder: vscode.l10n.t('e.g. Add rate limiting middleware with Redis backing'),
			});
			if (!description?.trim()) {
				return;
			}
			const suggestedSlug = description.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'quick-spec';
			const rawSlug = await vscode.window.showInputBox({
				title: vscode.l10n.t('Quick Spec — Slug'),
				prompt: vscode.l10n.t('Folder name under .tarot/specs/'),
				value: suggestedSlug,
			});
			if (!rawSlug?.trim()) {
				return;
			}
			const slug = rawSlug.trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '');
			if (!slug) {
				return;
			}
			const { dirPath, entryFilePath } = await deps.specService.createSpec(root, slug, 'quick-spec');
			deps.specsProvider.refresh();
			const doc = await vscode.workspace.openTextDocument(entryFilePath);
			await vscode.window.showTextDocument(doc, { preview: false });
			await deps.agentPanelProvider.runQuickSpec(dirPath, description.trim());
		}),

		vscode.commands.registerCommand('tarot.specs.generateFromSession', async () => {
			await deps.agentPanelProvider.generateSpecFromActiveSession();
			deps.specsProvider.refresh();
		}),

		vscode.commands.registerCommand('tarot.specs.markdownReview.add', async () => {
			const editor = vscode.window.activeTextEditor;
			if (!editor) {
				vscode.window.showWarningMessage(vscode.l10n.t('Open a Spec Markdown file (requirements.md, bugfix.md, or design.md) to add a review comment.'));
				return;
			}
			if (!vscode.workspace.isTrusted) {
				vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before queuing a Markdown Review comment.'));
				return;
			}
			const filePath = editor.document.uri.fsPath;
			const fileName = path.basename(filePath);
			const specDir = path.dirname(filePath);
			const selection = editor.selection;
			const startLine = selection.start.line + 1;
			const endLine = selection.end.line + 1;
			const excerpt = selection.isEmpty
				? editor.document.lineAt(selection.start.line).text.trim()
				: editor.document.getText(selection).trim();

			const existing = await readPendingReviewComments(specDir);
			const comment = await vscode.window.showInputBox({
				title: vscode.l10n.t('Markdown Review — {0}:L{1}', fileName, startLine),
				prompt: vscode.l10n.t('Enter your review comment for this excerpt ({0} queued)', existing.length),
				placeHolder: vscode.l10n.t('e.g. Clarify timeout behavior on retry'),
			});
			if (!comment?.trim()) {
				return;
			}

			const queued = await addPendingReviewComment(specDir, {
				filePath,
				fileName,
				startLine,
				endLine,
				excerpt: excerpt || `(line ${startLine})`,
				comment: comment.trim(),
			});
			deps.markdownReviewCodeLensProvider.refresh();

			const action = await vscode.window.showInformationMessage(
				vscode.l10n.t('Review comment added ({0} queued for {1}).', queued.length, fileName),
				vscode.l10n.t('Send All to Agent'),
				vscode.l10n.t('Add More Later'),
			);
			if (action === vscode.l10n.t('Send All to Agent')) {
				await vscode.commands.executeCommand('tarot.specs.markdownReview.send', editor.document.uri);
			}
		}),

		vscode.commands.registerCommand('tarot.specs.markdownReview.send', async (uri?: vscode.Uri) => {
			const specDir = await resolveSpecDirFromUriOrPick(
				uri,
				deps.specService,
				deps.ensureWorkspaceFolder,
				vscode.l10n.t('Send Markdown Review — Pick Spec'),
			);
			if (!specDir) {
				return;
			}
			if (!vscode.workspace.isTrusted) {
				vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before sending Markdown Review comments to an agent.'));
				return;
			}
			const pendingReviewComments = await readPendingReviewComments(specDir);
			if (pendingReviewComments.length === 0) {
				vscode.window.showInformationMessage(vscode.l10n.t('No queued Markdown review comments to send.'));
				return;
			}
			const fileName = pendingReviewComments[0].fileName;
			const count = pendingReviewComments.length;
			const prompt = formatMarkdownReviewBatch(fileName, pendingReviewComments);
			await clearPendingReviewComments(specDir);
			deps.markdownReviewCodeLensProvider.refresh();
			await deps.agentPanelProvider.runBatchPrompt(
				prompt,
				vscode.l10n.t('💬 Markdown Review ({0} comments on {1})', count, fileName),
			);
		}),

		vscode.commands.registerCommand('tarot.specs.markdownReview.clear', async (uri?: vscode.Uri) => {
			const specDir = await resolveSpecDirFromUriOrPick(
				uri,
				deps.specService,
				deps.ensureWorkspaceFolder,
				vscode.l10n.t('Clear Markdown Review Queue — Pick Spec'),
			);
			if (!specDir) {
				return;
			}
			const pending = await readPendingReviewComments(specDir);
			if (pending.length === 0) {
				vscode.window.showInformationMessage(vscode.l10n.t('No queued Markdown review comments to clear.'));
				return;
			}
			const confirmLabel = vscode.l10n.t('Discard {0} comment(s)', pending.length);
			const choice = await vscode.window.showWarningMessage(
				vscode.l10n.t('Discard every queued Markdown review comment for this Spec? This cannot be undone.'),
				{ modal: true },
				confirmLabel,
			);
			if (choice !== confirmLabel) {
				return;
			}
			await clearPendingReviewComments(specDir);
			deps.markdownReviewCodeLensProvider.refresh();
			vscode.window.showInformationMessage(vscode.l10n.t('Markdown Review queue cleared.'));
		}),

		vscode.commands.registerCommand('tarot.specs.checkDrift', async (uri?: vscode.Uri) => {
			if (!vscode.workspace.isTrusted) {
				vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before running Spec-to-Code Drift Check.'));
				return;
			}
			const root = await deps.ensureWorkspaceFolder();
			if (!root) {
				return;
			}
			const specDir = await resolveSpecDirFromUriOrPick(
				uri,
				deps.specService,
				deps.ensureWorkspaceFolder,
				vscode.l10n.t('Check Spec-to-Code Drift — Pick Spec'),
			);
			if (!specDir) {
				return;
			}
			const report = await analyzeSpecDrift(root, specDir);
			const markdown = formatDriftReportMarkdown(report);
			const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: markdown });
			await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true });

			const reconcileLabel = vscode.l10n.t('Ask Agent to Reconcile');
			const missingCount = report.designFiles.filter(f => !f.exists).length;
			const uncoveredCount = report.requirements.filter(r => r.status !== 'covered').length;
			const summaryMsg = report.status === 'aligned'
				? vscode.l10n.t('Spec "{0}" is aligned ({1}% adherence).', report.specSlug, report.adherenceScore)
				: vscode.l10n.t(
					'Spec "{0}" drift detected ({1}% adherence · {2} missing design file(s), {3} uncovered requirement(s)).',
					report.specSlug,
					report.adherenceScore,
					missingCount,
					uncoveredCount,
				);
			const choice = await vscode.window.showInformationMessage(summaryMsg, reconcileLabel);
			if (choice === reconcileLabel) {
				await deps.agentPanelProvider.runBatchPrompt(
					buildDriftAgentPrompt(report),
					vscode.l10n.t('🔍 Spec Drift Audit ({0})', report.specSlug),
				);
			}
		}),

		vscode.commands.registerCommand('tarot.specs.evidenceSummary', async (uri?: vscode.Uri) => {
			if (!vscode.workspace.isTrusted) {
				vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before running the Pre-PR Evidence Summary.'));
				return;
			}
			const root = await deps.ensureWorkspaceFolder();
			if (!root) {
				return;
			}
			const specDir = await resolveSpecDirFromUriOrPick(
				uri,
				deps.specService,
				deps.ensureWorkspaceFolder,
				vscode.l10n.t('Evidence Summary Pré-PR — Pick Spec'),
			);
			if (!specDir) {
				return;
			}
			const specSlug = path.basename(specDir);

			const detected = await detectEvidenceCommands(root);
			let selected: typeof detected = [];
			if (detected.length > 0) {
				const picks = await vscode.window.showQuickPick(
					detected.map(d => ({ label: d.command, description: d.name, picked: true, detected: d })),
					{ title: vscode.l10n.t('Evidence Summary — Run before summarizing?'), canPickMany: true },
				);
				if (picks === undefined) {
					return;
				}
				selected = picks.map(p => p.detected);
			}

			const commandRuns: EvidenceCommandRun[] = [];
			await vscode.window.withProgress(
				{ location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('Tarot — Building Pre-PR Evidence Summary ({0})', specSlug), cancellable: false },
				async progress => {
					for (const cmd of selected) {
						progress.report({ message: cmd.command });
						const startedAt = Date.now();
						const result = await executePendingShellCommand(
							cmd.command,
							root,
							async rawCmd => {
								const evaluated = await deps.permissionsService.evaluateShellCommand(rawCmd);
								const mappedEffect: 'allow' | 'ask' | 'deny' = evaluated.decision.effect === 'allow'
									? 'allow'
									: evaluated.decision.effect === 'deny'
										? 'deny'
										: 'ask';
								return { effect: mappedEffect, reason: evaluated.decision.reason };
							},
							{
								timeoutMs: 180_000,
								confirmAsk: async (rawCmd, reason) => {
									const runLabel = vscode.l10n.t('Run Command');
									const detail = reason ? `${rawCmd}\n\n${reason}` : rawCmd;
									const choice = await vscode.window.showWarningMessage(
										vscode.l10n.t('Allow Tarot to run this command for the Evidence Summary?'),
										{ modal: true, detail },
										runLabel,
									);
									return choice === runLabel;
								},
							},
						);
						commandRuns.push({
							command: cmd.command,
							ok: result.status === 'completed',
							exitCode: result.exitCode,
							durationMs: Date.now() - startedAt,
							outputExcerpt: truncateOutputExcerpt(`${result.stdout}\n${result.stderr}`.trim() || (result.reason ?? '')),
						});
					}
				},
			);

			const [driftReport, changedFiles] = await Promise.all([
				analyzeSpecDrift(root, specDir),
				deps.gitReviewService.getChangedFiles(root),
			]);

			const input: EvidenceSummaryInput = { specSlug, driftReport, changedFiles, commandRuns };
			const report = buildEvidenceSummary(input);
			const markdown = formatEvidenceSummaryMarkdown(report, input);

			const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: markdown });
			await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true });

			await vscode.env.clipboard.writeText(markdown);
			vscode.window.showInformationMessage(
				report.readyForPr
					? vscode.l10n.t('Evidence Summary pronto para PR ({0}) — copiado para a área de transferência.', specSlug)
					: vscode.l10n.t('Evidence Summary de {0} tem {1} pendência(s) — copiado para a área de transferência.', specSlug, report.blockers.length),
			);
		}),

		vscode.commands.registerCommand('tarot.sdd.migrateExternalToTarot', async () => {
			if (!vscode.workspace.isTrusted) {
				void vscode.window.showWarningMessage(
					vscode.l10n.t('Trust this workspace before migrating external SDD artifacts into .tarot/.'),
				);
				return;
			}
			if (isTarotSafeModeActive()) {
				void vscode.window.showWarningMessage(
					vscode.l10n.t('External SDD migration is blocked while Safe Mode is active.'),
				);
				return;
			}
			const root = await deps.ensureWorkspaceFolder();
			if (!root) {
				return;
			}

			const report = await migrateExternalSddToTarot(root, {
				trusted: vscode.workspace.isTrusted,
				safeMode: isTarotSafeModeActive(),
			});
			deps.specsProvider.refresh();
			deps.specCodeLensProvider.refresh();

			if (report.importedFiles.length > 0) {
				const doc = await vscode.workspace.openTextDocument({ content: report.summaryMarkdown, language: 'markdown' });
				await vscode.window.showTextDocument(doc, { preview: true });
				void vscode.window.showInformationMessage(
					vscode.l10n.t(
						'Migrated {0} external SDD file(s) into .tarot/specs/ ({1} skipped).',
						report.importedFiles.length,
						report.skippedExisting.length,
					),
				);
			} else if (report.skippedExisting.length > 0) {
				void vscode.window.showInformationMessage(
					vscode.l10n.t('External SDD migration skipped {0} existing file(s) in .tarot/specs/.', report.skippedExisting.length),
				);
			} else {
				void vscode.window.showInformationMessage(
					report.warnings[0] ?? vscode.l10n.t('No external SDD artifacts found to migrate.'),
				);
			}
		}),
	];
}
