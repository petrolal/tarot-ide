/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { isKiroInteropEnabled } from '../config/kiroInterop';
import { readPendingReviewComments } from './markdownReview';
import { computeSpecStepperSteps } from './specService';

/**
 * Spec Editor Header & Markdown Review CodeLens provider (M7.2 + M7.8):
 * - Renders the Kiro-style 1→2→3 phase stepper (`computeSpecStepperSteps`) at line 0 of every Spec file
 * - Surfaces `🔍 Analyze Requirements` directly on `requirements.md` / `bugfix.md`
 * - Shows "Add Review Comment", "Send", and "Clear" lenses + inline queued-comment markers on reviewed lines
 */
export class SpecMarkdownReviewCodeLensProvider implements vscode.CodeLensProvider, vscode.Disposable {
	private readonly _onDidChangeCodeLenses = new vscode.EventEmitter<void>();
	readonly onDidChangeCodeLenses = this._onDidChangeCodeLenses.event;

	refresh(): void {
		this._onDidChangeCodeLenses.fire();
	}

	async provideCodeLenses(document: vscode.TextDocument): Promise<vscode.CodeLens[]> {
		if (document.uri.fsPath.replace(/\\/g, '/').includes('/.kiro/specs/') && !isKiroInteropEnabled()) {
			return [];
		}
		const specDir = path.dirname(document.uri.fsPath);
		const fileName = path.basename(document.uri.fsPath);
		const topRange = new vscode.Range(0, 0, 0, 0);
		const lenses: vscode.CodeLens[] = [];

		// 1. Kiro-style 1→2→3 Spec phase stepper
		const hasBugfix = await fs.access(path.join(specDir, 'bugfix.md')).then(() => true, () => false);
		const steps = computeSpecStepperSteps(fileName, hasBugfix ? 'bugfix' : 'feature');
		for (const step of steps) {
			const marker = step.active ? '●' : '○';
			lenses.push(new vscode.CodeLens(topRange, {
				title: `${marker} ${step.index} ${step.label}`,
				command: 'tarot.specs.openPhase',
				arguments: [specDir, step.fileName],
				tooltip: vscode.l10n.t('Open {0}', step.fileName),
			}));
		}

		// 2. Analyze Requirements action on requirements.md / bugfix.md
		if (fileName === 'requirements.md' || fileName === 'bugfix.md') {
			lenses.push(new vscode.CodeLens(topRange, {
				title: vscode.l10n.t('🔍 Analyze Requirements'),
				command: 'tarot.specs.analyzeRequirements',
				arguments: [specDir],
				tooltip: vscode.l10n.t('Audit EARS requirements for completeness, ambiguity and edge cases'),
			}));
		}

		// 3. Markdown Review actions
		lenses.push(
			new vscode.CodeLens(topRange, {
				title: vscode.l10n.t('💬 Add Review Comment'),
				command: 'tarot.specs.markdownReview.add',
				tooltip: vscode.l10n.t('Queue a review comment on the current selection (or line) to send in batch later'),
			}),
		);

		const pending = await readPendingReviewComments(specDir);
		if (pending.length > 0) {
			lenses.push(
				new vscode.CodeLens(topRange, {
					title: vscode.l10n.t('📨 Send {0} comment(s) to Agent', pending.length),
					command: 'tarot.specs.markdownReview.send',
					arguments: [document.uri],
					tooltip: vscode.l10n.t('Send every queued review comment for this Spec as one structured prompt'),
				}),
				new vscode.CodeLens(topRange, {
					title: vscode.l10n.t('🗑 Clear review queue'),
					command: 'tarot.specs.markdownReview.clear',
					arguments: [document.uri],
					tooltip: vscode.l10n.t('Discard every queued review comment for this Spec without sending'),
				}),
			);

			// 4. Inline markers on commented passages within this file
			for (const item of pending) {
				if (item.fileName !== fileName) {
					continue;
				}
				const lineIdx = Math.max(0, Math.min(document.lineCount - 1, item.startLine - 1));
				const preview = item.comment.length > 60 ? `${item.comment.slice(0, 57)}…` : item.comment;
				lenses.push(new vscode.CodeLens(new vscode.Range(lineIdx, 0, lineIdx, 0), {
					title: vscode.l10n.t('💬 Review: {0}', preview),
					command: 'tarot.specs.markdownReview.send',
					arguments: [document.uri],
					tooltip: vscode.l10n.t('Queued review comment (L{0}-L{1}). Click to send batch to Agent.', item.startLine, item.endLine),
				}));
			}
		}

		return lenses;
	}

	dispose(): void {
		this._onDidChangeCodeLenses.dispose();
	}
}
