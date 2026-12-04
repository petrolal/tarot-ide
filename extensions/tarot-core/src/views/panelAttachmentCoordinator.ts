/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { AttachedContext } from '../agents/types';
import { resolveContextProvider } from '../context/contextProviders';
import { ImageAttachmentPayload, saveBinaryAttachment, saveImageAttachment } from '../context/imageAttachmentService';
import {
	InlineMentionItem,
	InlineMentionKind,
	isExcludedMentionPath,
	scanWorkspaceMentionCandidates,
	searchMentionCandidates,
} from '../context/inlineMentionService';

export interface PanelAttachmentCoordinatorHost {
	addAttachment(att: AttachedContext): void;
	resolveActiveFileEditor(): vscode.TextEditor | undefined;
}

/**
 * Handles inline `@` mention discovery/attachment, image/file/binary/URI/folder drag-and-drop
 * ingestion, and active editor attachment for `TarotAgentPanelProvider` (`TD-17`).
 */
export class TarotPanelAttachmentCoordinator {
	private mentionScanCache: { root: string; trusted: boolean; at: number; items: InlineMentionItem[] } | undefined;

	constructor(private readonly host: PanelAttachmentCoordinatorHost) { }

	async queryInlineMentions(query: string): Promise<InlineMentionItem[]> {
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!root) {
			return [];
		}
		const trusted = vscode.workspace.isTrusted;
		const now = Date.now();
		if (
			!this.mentionScanCache
			|| this.mentionScanCache.root !== root
			|| this.mentionScanCache.trusted !== trusted
			|| now - this.mentionScanCache.at > 10_000
		) {
			const items = await scanWorkspaceMentionCandidates(root, { trusted });
			this.mentionScanCache = { root, trusted, at: now, items };
		}

		const baseMatches = searchMentionCandidates(this.mentionScanCache.items, query, 14);
		const trimmed = query.trim();
		if (trimmed.length < 2) {
			return baseMatches;
		}

		try {
			const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>(
				'vscode.executeWorkspaceSymbolProvider',
				trimmed,
			);
			if (Array.isArray(symbols) && symbols.length > 0) {
				const symbolItems: InlineMentionItem[] = [];
				for (const sym of symbols.slice(0, 6)) {
					if (sym.location.uri.scheme !== 'file') {
						continue;
					}
					const rel = path.relative(root, sym.location.uri.fsPath).replace(/\\/g, '/');
					if (rel.startsWith('..') || path.isAbsolute(rel) || isExcludedMentionPath(rel, trusted)) {
						continue;
					}
					symbolItems.push({
						kind: 'symbol',
						label: sym.name,
						relativePath: rel,
						absPath: sym.location.uri.fsPath,
						detail: `${rel}:${sym.location.range.start.line + 1}`,
					});
				}
				return [...baseMatches.slice(0, 10), ...symbolItems].slice(0, 15);
			}
		} catch {
			// Symbol provider unavailable; return file/folder/spec matches
		}
		return baseMatches;
	}

	async attachInlineMention(kind: InlineMentionKind, relativePath: string, label?: string): Promise<void> {
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!root) {
			return;
		}
		const trusted = vscode.workspace.isTrusted;
		if (isExcludedMentionPath(relativePath, trusted)) {
			return;
		}
		const absPath = path.resolve(root, relativePath);
		const rootResolved = path.resolve(root);
		if (!absPath.startsWith(rootResolved + path.sep) && absPath !== rootResolved) {
			return;
		}

		if (kind === 'spec') {
			if (!trusted) {
				return;
			}
			const parts: string[] = [];
			for (const name of ['requirements.md', 'bugfix.md', 'design.md', 'tasks.md']) {
				const txt = await fs.readFile(path.join(absPath, name), 'utf8').catch(() => '');
				if (txt.trim()) {
					parts.push(`#### ${name}\n${txt.slice(0, 10_000)}`);
				}
			}
			this.host.addAttachment({
				kind: 'spec',
				label: `spec/${label || path.basename(absPath)}`,
				path: absPath,
				content: parts.join('\n\n') || `(Empty spec: ${relativePath})`,
			});
			return;
		}

		if (kind === 'folder') {
			const entries = await fs.readdir(absPath, { withFileTypes: true }).catch(() => []);
			const listing = entries
				.filter(e => !isExcludedMentionPath(`${relativePath}/${e.name}`, trusted))
				.slice(0, 60)
				.map(e => `${e.isDirectory() ? '[dir]' : '[file]'} ${e.name}`)
				.join('\n');
			this.host.addAttachment({
				kind: 'folder',
				label: relativePath,
				path: absPath,
				content: listing || '(empty folder)',
			});
			return;
		}

		const raw = await fs.readFile(absPath, 'utf8').catch(() => '');
		const truncated = raw.length > 32_000 ? `${raw.slice(0, 32_000)}\n... [truncated]` : raw;
		this.host.addAttachment({
			kind: 'file',
			label: kind === 'symbol' && label ? `${label} (${path.basename(relativePath)})` : relativePath,
			path: absPath,
			content: truncated,
		});
	}

	async attachImagePayload(payload: ImageAttachmentPayload): Promise<boolean> {
		if (!vscode.workspace.isTrusted) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before attaching images to Tarot.'));
			return false;
		}
		const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!workspaceRoot) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Open a workspace folder before attaching images.'));
			return false;
		}
		const saved = await saveImageAttachment(workspaceRoot, payload);
		if (!saved.ok) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Could not attach image: {0}', saved.error));
			return false;
		}
		this.host.addAttachment({
			kind: 'image',
			label: saved.attachment.fileName,
			path: saved.attachment.absPath,
			mimeType: saved.attachment.mimeType,
			previewDataUrl: saved.attachment.previewDataUrl,
		});
		return true;
	}

	async attachDroppedUris(rawUris: readonly string[]): Promise<void> {
		if (!vscode.workspace.isTrusted) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before dropping files into Tarot.'));
			return;
		}
		const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		const extToMime: Record<string, string> = {
			'.png': 'image/png',
			'.jpg': 'image/jpeg',
			'.jpeg': 'image/jpeg',
			'.webp': 'image/webp',
			'.gif': 'image/gif',
		};
		const binaryDocExts = new Set([
			'.pdf', '.docx', '.doc', '.xlsx', '.xls', '.pptx', '.ppt',
			'.zip', '.tar', '.gz', '.7z', '.rar', '.wasm', '.bmp', '.ico', '.avif', '.tiff',
			'.mp3', '.mp4', '.wav', '.ogg', '.webm', '.mov', '.sqlite', '.db',
		]);

		for (const raw of rawUris.slice(0, 10)) {
			const trimmed = raw.trim();
			if (!trimmed || trimmed.startsWith('#')) {
				continue;
			}
			let fsPath: string;
			try {
				const parsed = trimmed.includes('://') ? vscode.Uri.parse(trimmed) : vscode.Uri.file(trimmed);
				if (parsed.scheme !== 'file') {
					continue;
				}
				fsPath = parsed.fsPath;
			} catch {
				continue;
			}

			const stat = await fs.stat(fsPath).catch(() => undefined);
			if (!stat) {
				continue;
			}

			const ext = path.extname(fsPath).toLowerCase();
			const imageMime = extToMime[ext];
			if (stat.isFile() && imageMime) {
				const buf = await fs.readFile(fsPath).catch(() => undefined);
				if (buf) {
					await this.attachImagePayload({
						mimeType: imageMime,
						base64Data: buf.toString('base64'),
						fileName: path.basename(fsPath),
					});
				}
				continue;
			}

			if (stat.isDirectory()) {
				const label = root ? path.relative(root, fsPath).replace(/\\/g, '/') || path.basename(fsPath) : path.basename(fsPath);
				const entries = await fs.readdir(fsPath, { withFileTypes: true }).catch(() => []);
				const listing = entries
					.slice(0, 60)
					.map(e => `${e.isDirectory() ? '[dir]' : '[file]'} ${e.name}`)
					.join('\n');
				this.host.addAttachment({
					kind: 'folder',
					label,
					path: fsPath,
					content: listing || '(empty folder)',
				});
				continue;
			}

			if (stat.isFile()) {
				const label = root && fsPath.startsWith(path.resolve(root) + path.sep)
					? path.relative(root, fsPath).replace(/\\/g, '/')
					: path.basename(fsPath);
				const buf = await fs.readFile(fsPath).catch(() => undefined);
				if (!buf) {
					continue;
				}
				const sampleLen = Math.min(buf.length, 4096);
				const hasNulByte = buf.subarray(0, sampleLen).includes(0);
				if (binaryDocExts.has(ext) || hasNulByte) {
					const sizeKb = Math.max(1, Math.round(stat.size / 1024));
					this.host.addAttachment({
						kind: 'file',
						label,
						path: fsPath,
						content: `[Document/Binary file attached at: ${fsPath} (${sizeKb} KB, ${ext || 'binary'}). Read directly from disk with your file/PDF tools.]`,
					});
					continue;
				}
				const rawText = buf.toString('utf8');
				const truncated = rawText.length > 32_000 ? `${rawText.slice(0, 32_000)}\n... [truncated]` : rawText;
				this.host.addAttachment({
					kind: 'file',
					label,
					path: fsPath,
					content: truncated,
				});
			}
		}
	}

	attachDroppedFile(fileName: string, content: string): void {
		if (!vscode.workspace.isTrusted) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before dropping files into Tarot.'));
			return;
		}
		const cleanName = path.basename(fileName.trim()) || 'dropped-file.txt';
		const truncated = content.length > 32_000 ? `${content.slice(0, 32_000)}\n... [truncated]` : content;
		this.host.addAttachment({
			kind: 'file',
			label: cleanName,
			content: truncated,
		});
	}

	async attachDroppedBinaryFile(fileName: string, mimeType: string | undefined, base64Data: string): Promise<void> {
		if (!vscode.workspace.isTrusted) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before dropping files into Tarot.'));
			return;
		}
		const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!workspaceRoot) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Open a workspace folder before attaching files.'));
			return;
		}
		const saved = await saveBinaryAttachment(workspaceRoot, { fileName, mimeType, base64Data });
		if (!saved.ok) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Could not attach file: {0}', saved.error));
			return;
		}
		const sizeKb = Math.max(1, Math.round(saved.attachment.byteLength / 1024));
		this.host.addAttachment({
			kind: 'file',
			label: saved.attachment.fileName,
			path: saved.attachment.absPath,
			mimeType: saved.attachment.mimeType,
			content: `[Document/Binary file attached at: ${saved.attachment.absPath} (${sizeKb} KB, ${saved.attachment.mimeType}). Read directly from disk with your file/PDF tools.]`,
		});
	}

	attachDroppedFolder(folderName: string, listing: string): void {
		if (!vscode.workspace.isTrusted) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before dropping folders into Tarot.'));
			return;
		}
		const cleanName = path.basename(folderName.trim()) || 'folder';
		this.host.addAttachment({
			kind: 'folder',
			label: cleanName,
			content: listing.trim() || '(empty folder)',
		});
	}

	async attachActiveEditor(): Promise<void> {
		const editor = this.host.resolveActiveFileEditor();
		if (!editor) {
			const picked = await resolveContextProvider('file');
			if (picked) {
				this.host.addAttachment(picked);
			}
			return;
		}
		const fsPath = editor.document.uri.fsPath;
		const relPath = vscode.workspace.asRelativePath(editor.document.uri, false);
		const selectionText = editor.selection.isEmpty ? undefined : editor.document.getText(editor.selection);
		const content = selectionText ? undefined : editor.document.getText().slice(0, 12_000);

		this.host.addAttachment({
			kind: 'file',
			label: selectionText ? vscode.l10n.t('{0} (selection)', relPath) : relPath,
			path: fsPath,
			selection: selectionText,
			content,
		});
	}

	collectActiveFilePaths(attachments: readonly AttachedContext[]): string[] {
		const files = new Set<string>();
		const activeEditor = vscode.window.activeTextEditor;
		if (activeEditor && activeEditor.document.uri.scheme === 'file') {
			files.add(activeEditor.document.uri.fsPath);
		}
		for (const att of attachments) {
			if (att.kind === 'file' && att.path) {
				files.add(att.path);
			}
		}
		return [...files];
	}
}
