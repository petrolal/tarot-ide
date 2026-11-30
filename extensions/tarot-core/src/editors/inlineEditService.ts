/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'node:path';
import * as vscode from 'vscode';
import { AgentRuntimeManager } from '../agents/runtimeManager';
import { TarotCheckpointService } from '../checkpoints/checkpointService';
import { TarotPermissionsService } from '../permissions/permissionsService';
import { reviewFileWritesForTurn } from '../review/fileWriteReviewGate';
import { TarotReviewSessionService } from '../review/reviewSessionService';
import {
	buildDiagnosticFixPrompt,
	buildInlineEditPrompt,
	evaluateInlineEditAccess,
	extractSingleFencedCodeBlock,
	InlineDiagnosticItem,
} from './inlineEditHelpers';

const INLINE_EDIT_SESSION_ID = 'inline-edit';

export interface InlineEditServiceDeps {
	readonly runtimeManager: AgentRuntimeManager;
	readonly checkpointService: TarotCheckpointService;
	readonly permissionsService: TarotPermissionsService;
	readonly reviewSessionService: TarotReviewSessionService;
	readonly outputChannel: vscode.OutputChannel;
}

function mapDiagnosticSeverity(severity: vscode.DiagnosticSeverity): InlineDiagnosticItem['severity'] {
	switch (severity) {
		case vscode.DiagnosticSeverity.Error: return 'error';
		case vscode.DiagnosticSeverity.Warning: return 'warning';
		case vscode.DiagnosticSeverity.Information: return 'info';
		default: return 'hint';
	}
}

function toInlineDiagnostics(diagnostics: readonly vscode.Diagnostic[]): InlineDiagnosticItem[] {
	return diagnostics.map(d => ({
		severity: mapDiagnosticSeverity(d.severity),
		message: d.message,
		line: d.range.start.line + 1,
		source: d.source,
		code: typeof d.code === 'object' && d.code !== null ? String(d.code.value) : (d.code !== undefined ? String(d.code) : undefined),
	}));
}

/**
 * Orchestrates `Ctrl+K` Inline Quick Edit and `✦ Fix with Tarot` diagnostic fixes (M6.3).
 * Always enforces Workspace Trust, evaluates `fs_write` policy before and after execution,
 * creates a pre-turn checkpoint, and opens the Cursor-style inline Diff Review (M6.1).
 */
export class TarotInlineEditService {
	constructor(private readonly deps: InlineEditServiceDeps) { }

	async runInlineEdit(
		targetEditor?: vscode.TextEditor,
		prefilledInstruction?: string,
	): Promise<boolean> {
		const editor = targetEditor ?? vscode.window.activeTextEditor;
		if (!editor || editor.document.uri.scheme !== 'file') {
			void vscode.window.showInformationMessage(vscode.l10n.t('Open a workspace file to use Tarot Inline Quick Edit.'));
			return false;
		}

		const workspaceFolder = vscode.workspace.getWorkspaceFolder(editor.document.uri) ?? vscode.workspace.workspaceFolders?.[0];
		if (!workspaceFolder) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Open a workspace folder before running Tarot Inline Quick Edit.'));
			return false;
		}

		const cwd = workspaceFolder.uri.fsPath;
		const relativePath = path.relative(cwd, editor.document.uri.fsPath).replace(/\\/g, '/');
		if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Inline Quick Edit only operates on files inside the active workspace.'));
			return false;
		}

		const preDecision = await this.deps.permissionsService.evaluate('fs_write', relativePath);
		const access = evaluateInlineEditAccess(vscode.workspace.isTrusted, preDecision.effect);
		if (!access.allowed) {
			if (access.reason === 'untrusted_workspace') {
				void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before running Tarot Inline Quick Edit.'));
			} else {
				void vscode.window.showWarningMessage(vscode.l10n.t('File write to "{0}" is denied by your Tarot permissions policy.', relativePath));
			}
			return false;
		}

		const selection = editor.selection;
		const hasSelection = !selection.isEmpty;
		const rangeLabel = hasSelection
			? `${path.basename(relativePath)}:${selection.start.line + 1}-${selection.end.line + 1}`
			: path.basename(relativePath);

		const instruction = prefilledInstruction?.trim() || (await vscode.window.showInputBox({
			title: vscode.l10n.t('Tarot Inline Quick Edit — {0}', rangeLabel),
			prompt: vscode.l10n.t('Describe the edit to apply (reviewed with Accept / Reject diff)'),
			placeHolder: vscode.l10n.t('e.g., Extract helper function, add input validation, fix edge case...'),
			ignoreFocusOut: true,
		}))?.trim();

		if (!instruction) {
			return false;
		}

		const relevantDiags = vscode.languages.getDiagnostics(editor.document.uri).filter(d =>
			d.severity <= vscode.DiagnosticSeverity.Warning
			&& (!hasSelection || Boolean(d.range.intersection(selection))),
		);

		const prompt = buildInlineEditPrompt({
			instruction,
			relativePath,
			languageId: editor.document.languageId,
			selectionRange: hasSelection
				? { startLine: selection.start.line + 1, endLine: selection.end.line + 1 }
				: undefined,
			selectedText: hasSelection ? editor.document.getText(selection) : undefined,
			diagnostics: relevantDiags.length > 0 ? toInlineDiagnostics(relevantDiags) : undefined,
		});

		return this.executeEditWithReview({
			cwd,
			document: editor.document,
			selection: hasSelection ? selection : undefined,
			relativePath,
			prompt,
			progressTitle: vscode.l10n.t('Tarot Inline Edit: {0}', rangeLabel),
		});
	}

	async runDiagnosticFix(
		uri: vscode.Uri,
		range: vscode.Range,
		diagnostics: readonly vscode.Diagnostic[],
	): Promise<boolean> {
		if (!vscode.workspace.isTrusted) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before running Fix with Tarot.'));
			return false;
		}

		const workspaceFolder = vscode.workspace.getWorkspaceFolder(uri) ?? vscode.workspace.workspaceFolders?.[0];
		if (!workspaceFolder || uri.scheme !== 'file') {
			void vscode.window.showWarningMessage(vscode.l10n.t('Fix with Tarot requires a file inside the active workspace.'));
			return false;
		}

		const cwd = workspaceFolder.uri.fsPath;
		const relativePath = path.relative(cwd, uri.fsPath).replace(/\\/g, '/');
		if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
			return false;
		}

		const preDecision = await this.deps.permissionsService.evaluate('fs_write', relativePath);
		const access = evaluateInlineEditAccess(vscode.workspace.isTrusted, preDecision.effect);
		if (!access.allowed) {
			void vscode.window.showWarningMessage(vscode.l10n.t('File write to "{0}" is denied by your Tarot permissions policy.', relativePath));
			return false;
		}

		const document = await vscode.workspace.openTextDocument(uri);
		const contextStartLine = Math.max(0, range.start.line - 5);
		const contextEndLine = Math.min(document.lineCount - 1, range.end.line + 5);
		const snippetRange = new vscode.Range(contextStartLine, 0, contextEndLine, document.lineAt(contextEndLine).text.length);
		const codeSnippet = document.getText(snippetRange);

		const prompt = buildDiagnosticFixPrompt({
			relativePath,
			languageId: document.languageId,
			range: { startLine: contextStartLine + 1, endLine: contextEndLine + 1 },
			codeSnippet,
			diagnostics: toInlineDiagnostics(diagnostics),
		});

		return this.executeEditWithReview({
			cwd,
			document,
			selection: range.isEmpty ? undefined : range,
			relativePath,
			prompt,
			progressTitle: vscode.l10n.t('Tarot Fixing {0}...', path.basename(relativePath)),
		});
	}

	private async executeEditWithReview(params: {
		cwd: string;
		document: vscode.TextDocument;
		selection?: vscode.Range;
		relativePath: string;
		prompt: string;
		progressTitle: string;
	}): Promise<boolean> {
		const activeAgentId = this.deps.runtimeManager.getActiveAgentId();
		const adapter = this.deps.runtimeManager.getAdapter(activeAgentId);
		if (!adapter) {
			void vscode.window.showErrorMessage(vscode.l10n.t('No local Tarot agent CLI is available. Install claude, codex, or agy first.'));
			return false;
		}

		if (params.document.isDirty) {
			await params.document.save();
		}

		const checkpointId = await this.deps.checkpointService.createCheckpoint(params.cwd, INLINE_EDIT_SESSION_ID);
		if (!checkpointId) {
			void vscode.window.showErrorMessage(vscode.l10n.t('Could not create a pre-edit checkpoint for inline diff review.'));
			return false;
		}

		let collectedText = '';
		let runError: string | undefined;

		await vscode.window.withProgress(
			{
				location: vscode.ProgressLocation.Notification,
				title: params.progressTitle,
				cancellable: true,
			},
			async (_progress, token) => {
				try {
					await adapter.run(
						{
							prompt: params.prompt,
							mode: 'vibe',
							autonomy: 'acceptFileChanges',
							cwd: params.cwd,
							timeoutMs: 120_000,
							attachments: [{
								kind: 'file',
								label: params.relativePath,
								path: params.document.uri.fsPath,
								content: params.document.getText(),
							}],
						},
						event => {
							if (event.type === 'text' && event.content) {
								collectedText += event.content;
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
			this.deps.outputChannel.appendLine(`[InlineEdit] ${adapter.displayName} error: ${runError}`);
			void vscode.window.showErrorMessage(vscode.l10n.t('Tarot Inline Edit failed: {0}', runError));
			return false;
		}

		// Re-check all written files against `fs_write` policy (reverts any denied writes)
		let gateResult = await reviewFileWritesForTurn(
			{
				checkpointService: this.deps.checkpointService,
				permissionsService: this.deps.permissionsService,
				outputChannel: this.deps.outputChannel,
			},
			{
				cwd: params.cwd,
				sessionId: INLINE_EDIT_SESSION_ID,
				checkpointId,
				autonomy: 'acceptFileChanges',
				headless: false,
			},
		);

		// Fallback for text-only CLIs that returned a fenced code block without writing to disk
		if (!gateResult || gateResult.diffEntries.length === 0) {
			const fallbackCode = extractSingleFencedCodeBlock(collectedText);
			if (fallbackCode !== undefined && params.selection) {
				const edit = new vscode.WorkspaceEdit();
				edit.replace(params.document.uri, params.selection, fallbackCode);
				const applied = await vscode.workspace.applyEdit(edit);
				if (applied) {
					await params.document.save();
					gateResult = await reviewFileWritesForTurn(
						{
							checkpointService: this.deps.checkpointService,
							permissionsService: this.deps.permissionsService,
							outputChannel: this.deps.outputChannel,
						},
						{
							cwd: params.cwd,
							sessionId: INLINE_EDIT_SESSION_ID,
							checkpointId,
							autonomy: 'acceptFileChanges',
							headless: false,
						},
					);
				}
			}
		}

		if (gateResult && gateResult.diffEntries.length > 0) {
			await this.deps.reviewSessionService.startReview(
				params.cwd,
				INLINE_EDIT_SESSION_ID,
				checkpointId,
				gateResult.diffEntries,
				true,
			);
			return true;
		}

		void vscode.window.showInformationMessage(vscode.l10n.t('Tarot finished without modifying any files.'));
		return false;
	}
}
