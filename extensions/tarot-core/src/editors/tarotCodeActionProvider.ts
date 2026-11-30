/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';

/**
 * Provides agentic Code Actions via the editor lightbulb (`Ctrl+.`) (M6.3):
 * - `✦ Fix with Tarot` on Errors and Warnings
 * - `✦ Explain with Tarot` & `✦ Refactor with Tarot` on non-empty selections
 *
 * Strictly gated by `vscode.workspace.isTrusted` (AGENTS.md §2d).
 */
export class TarotCodeActionProvider implements vscode.CodeActionProvider {
	static readonly providedCodeActionKinds: readonly vscode.CodeActionKind[] = [
		vscode.CodeActionKind.QuickFix,
		vscode.CodeActionKind.RefactorRewrite,
	];

	provideCodeActions(
		document: vscode.TextDocument,
		range: vscode.Range | vscode.Selection,
		context: vscode.CodeActionContext,
	): vscode.CodeAction[] {
		if (!vscode.workspace.isTrusted || document.uri.scheme !== 'file') {
			return [];
		}

		const actions: vscode.CodeAction[] = [];

		// 1. Quick Fix on Errors / Warnings
		const fixableDiagnostics = context.diagnostics.filter(
			d => d.severity === vscode.DiagnosticSeverity.Error || d.severity === vscode.DiagnosticSeverity.Warning,
		);
		if (fixableDiagnostics.length > 0) {
			const fixTitle = fixableDiagnostics.length === 1
				? vscode.l10n.t('✦ Fix with Tarot')
				: vscode.l10n.t('✦ Fix {0} issues with Tarot', fixableDiagnostics.length);
			const fixAction = new vscode.CodeAction(fixTitle, vscode.CodeActionKind.QuickFix);
			fixAction.diagnostics = fixableDiagnostics;
			fixAction.command = {
				command: 'tarot.editor.fixDiagnostic',
				title: fixTitle,
				arguments: [document.uri, range, fixableDiagnostics],
			};
			actions.push(fixAction);
		}

		// 2. Selection actions: Explain & Refactor with Tarot
		if (!range.isEmpty) {
			const explainTitle = vscode.l10n.t('✦ Explain with Tarot');
			const explainAction = new vscode.CodeAction(explainTitle, vscode.CodeActionKind.QuickFix);
			explainAction.command = {
				command: 'tarot.editor.explainSelection',
				title: explainTitle,
				arguments: [document.uri, range],
			};
			actions.push(explainAction);

			const refactorTitle = vscode.l10n.t('✦ Refactor with Tarot');
			const refactorAction = new vscode.CodeAction(refactorTitle, vscode.CodeActionKind.RefactorRewrite);
			refactorAction.command = {
				command: 'tarot.editor.refactorSelection',
				title: refactorTitle,
				arguments: [document.uri, range],
			};
			actions.push(refactorAction);
		}

		return actions;
	}
}
