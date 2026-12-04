/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

export interface MarkdownReviewComment {
	readonly id: string;
	readonly filePath: string;
	readonly fileName: string;
	readonly startLine: number;
	readonly endLine: number;
	readonly excerpt: string;
	readonly comment: string;
}

/**
 * Formats queued inline Markdown review comments into a single structured prompt
 * to send in batch to the active local agent. Pure helper (zero `vscode` dependency).
 */
export function formatMarkdownReviewBatch(
	fileName: string,
	comments: readonly MarkdownReviewComment[],
): string {
	if (comments.length === 0) {
		return '';
	}

	const uniqueFiles = Array.from(new Set(comments.map(c => c.fileName)));
	const headerLabel = uniqueFiles.length > 1 ? uniqueFiles.join(', ') : fileName;

	const byFile = new Map<string, MarkdownReviewComment[]>();
	for (const item of comments) {
		const list = byFile.get(item.fileName) ?? [];
		list.push(item);
		byFile.set(item.fileName, list);
	}

	const blocks: string[] = [];
	let idx = 0;
	for (const [groupFile, groupItems] of byFile.entries()) {
		if (uniqueFiles.length > 1) {
			blocks.push(`## Arquivo: \`${groupFile}\``);
		}
		for (const item of groupItems) {
			idx++;
			const range = item.startLine === item.endLine
				? `L${item.startLine}`
				: `L${item.startLine}-L${item.endLine}`;
			blocks.push(
				`### Comentário ${idx} (${item.fileName}:${range})\n` +
				`Trecho selecionado:\n` +
				`> ${item.excerpt.replace(/\r?\n/g, '\n> ')}\n\n` +
				`Ajuste solicitado: ${item.comment}`,
			);
		}
	}

	const scopeDesc = uniqueFiles.length > 1
		? `nos documentos \`${uniqueFiles.join('`, `')}\``
		: `no documento \`${fileName}\``;

	return (
		`[Tarot Markdown Review — ${headerLabel}]\n` +
		`Aplique todos os ${comments.length} comentários de revisão abaixo ${scopeDesc}, mantendo consistência com a notação EARS e com os demais arquivos da Spec:\n\n` +
		blocks.join('\n\n')
	);
}

const REVIEW_SIDECAR_FILENAME = '.markdown-review-comments.json';

function reviewSidecarPath(specDir: string): string {
	return path.join(specDir, REVIEW_SIDECAR_FILENAME);
}

/**
 * Idempotently ensures `<specDir>/.gitignore` covers the review-queue sidecar, mirroring
 * TD-44's `sessionSync.ts::ensureSessionsGitignore()` for `.tarot/sessions/` — a Spec's own
 * directory is meant to be committed (`requirements.md`/`design.md`/`tasks.md` are the actual
 * Spec content), so without this the sidecar would show up as noise in `git status` for every
 * Spec a user queues a review comment on.
 */
async function ensureMarkdownReviewGitignore(specDir: string): Promise<void> {
	const gitignorePath = path.join(specDir, '.gitignore');
	let existing = '';
	try {
		existing = await fs.readFile(gitignorePath, 'utf8');
	} catch {
		existing = '';
	}
	if (existing.split(/\r?\n/).includes(REVIEW_SIDECAR_FILENAME)) {
		return;
	}
	const needsLeadingNewline = existing.length > 0 && !existing.endsWith('\n');
	await fs.appendFile(gitignorePath, `${needsLeadingNewline ? '\n' : ''}${REVIEW_SIDECAR_FILENAME}\n`, 'utf8');
}

async function readAllPendingReviewComments(specDir: string): Promise<MarkdownReviewComment[]> {
	try {
		const raw = await fs.readFile(reviewSidecarPath(specDir), 'utf8');
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? (parsed as MarkdownReviewComment[]) : [];
	} catch {
		return [];
	}
}

/** Reads the review comments queued (and persisted across window reloads) for one Spec directory. */
export async function readPendingReviewComments(specDir: string): Promise<MarkdownReviewComment[]> {
	return readAllPendingReviewComments(specDir);
}

/** Queues one review comment on a Spec Markdown excerpt, persisted to `.markdown-review-comments.json` in `specDir`. */
export async function addPendingReviewComment(
	specDir: string,
	comment: Omit<MarkdownReviewComment, 'id'>,
): Promise<MarkdownReviewComment[]> {
	const all = await readAllPendingReviewComments(specDir);
	all.push({ ...comment, id: crypto.randomUUID() });
	await fs.writeFile(reviewSidecarPath(specDir), JSON.stringify(all, null, 2), 'utf8');
	await ensureMarkdownReviewGitignore(specDir);
	return all;
}

/** Discards every queued review comment for a Spec directory (e.g. after sending the batch, or if the user opts out). */
export async function clearPendingReviewComments(specDir: string): Promise<void> {
	await fs.rm(reviewSidecarPath(specDir), { force: true });
}
