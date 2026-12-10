/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'node:path';
import * as vscode from 'vscode';
import { isKiroInteropEnabled } from '../config/kiroInterop';
import { readPendingReviewComments } from './markdownReview';

/**
 * Floating "Review" button (M7.2): shows at the top of every Spec Markdown file
 * (`.tarot/specs/*​/*.md`) an "Add Review Comment" lens, plus "Send"/"Clear" lenses
 * once comments are queued for that Spec. Pairs with `tarot.specs.markdownReview.*`,
 * which read/write the persisted queue via `markdownReview.ts`.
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
		const topRange = new vscode.Range(0, 0, 0, 0);
		const lenses: vscode.CodeLens[] = [
			new vscode.CodeLens(topRange, {
				title: vscode.l10n.t('💬 Add Review Comment'),
				command: 'tarot.specs.markdownReview.add',
				tooltip: vscode.l10n.t('Queue a review comment on the current selection (or line) to send in batch later'),
			}),
		];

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
		}

		return lenses;
	}

	dispose(): void {
		this._onDidChangeCodeLenses.dispose();
	}
}
