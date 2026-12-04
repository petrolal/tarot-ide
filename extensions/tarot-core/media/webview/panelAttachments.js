/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

// Drag-and-drop and clipboard attachment ingestion helpers for Agent Panel (TD-17).
(function () {
	'use strict';

	const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
	const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
	const MAX_DROPPED_TEXT_BYTES = 2 * 1024 * 1024;
	const MAX_DROPPED_BINARY_BYTES = 20 * 1024 * 1024;
	const BINARY_DOC_EXT_RE = /\.(?:pdf|docx?|xlsx?|pptx?|zip|tar|gz|7z|rar|wasm|bmp|ico|avif|tiff?|mp3|mp4|wav|ogg|webm|mov|sqlite|db)$/i;

	function resolveImageMime(file) {
		const raw = String((file && file.type) || '').trim().toLowerCase();
		if (raw === 'image/png' || raw === 'image/x-png') { return 'image/png'; }
		if (raw === 'image/jpeg' || raw === 'image/jpg' || raw === 'image/pjpeg') { return 'image/jpeg'; }
		if (raw === 'image/webp') { return 'image/webp'; }
		if (raw === 'image/gif') { return 'image/gif'; }
		const name = String((file && file.name) || '').trim().toLowerCase();
		if (name.endsWith('.png')) { return 'image/png'; }
		if (name.endsWith('.jpg') || name.endsWith('.jpeg')) { return 'image/jpeg'; }
		if (name.endsWith('.webp')) { return 'image/webp'; }
		if (name.endsWith('.gif')) { return 'image/gif'; }
		return '';
	}

	function isBinaryDocumentFile(file) {
		const mime = String((file && file.type) || '').trim().toLowerCase();
		if (mime === 'application/pdf' || mime.startsWith('audio/') || mime.startsWith('video/') || mime.includes('zip') || mime.includes('officedocument') || mime === 'application/msword') {
			return true;
		}
		return BINARY_DOC_EXT_RE.test(String((file && file.name) || ''));
	}

	function collectDataTransferFiles(dt) {
		if (!dt) { return []; }
		const files = [];
		if (dt.items && dt.items.length > 0) {
			for (const item of Array.from(dt.items)) {
				if (item.kind === 'file') {
					const f = item.getAsFile();
					if (f) { files.push(f); }
				}
			}
		}
		if (files.length === 0 && dt.files && dt.files.length > 0) {
			for (const f of Array.from(dt.files)) {
				files.push(f);
			}
		}
		return files;
	}

	function extractDroppedUris(dt) {
		if (!dt) { return []; }
		const uris = [];
		const seen = new Set();
		const pushUri = raw => {
			const val = String(raw || '').trim();
			if (val && !val.startsWith('#') && !seen.has(val)) {
				seen.add(val);
				uris.push(val);
			}
		};
		for (const listKey of ['application/vnd.code.uri-list', 'text/uri-list']) {
			const uriList = dt.getData(listKey);
			if (uriList) {
				for (const line of uriList.split(/\r?\n/)) {
					pushUri(line);
				}
			}
		}
		for (const key of ['resourceurls', 'codefiles', 'codeeditors']) {
			const rawJson = dt.getData(key);
			if (rawJson) {
				try {
					const parsed = JSON.parse(rawJson);
					if (Array.isArray(parsed)) {
						for (const item of parsed) {
							if (typeof item === 'string') {
								pushUri(item);
							} else if (item && typeof item === 'object' && typeof item.resource === 'string') {
								pushUri(item.resource);
							}
						}
					}
				} catch {
					pushUri(rawJson);
				}
			}
		}
		return uris;
	}

	function isSupportedDragEvent(dt) {
		if (!dt) { return false; }
		const types = Array.from(dt.types || []).map(t => String(t).toLowerCase());
		return types.includes('files')
			|| types.includes('text/uri-list')
			|| types.includes('application/vnd.code.uri-list')
			|| types.includes('resourceurls')
			|| types.includes('codefiles')
			|| types.includes('codeeditors');
	}

	function createAttachmentController(vscode) {
		function sendBinaryFile(file) {
			if (!file) { return false; }
			if (file.size > MAX_DROPPED_BINARY_BYTES) {
				vscode.postMessage({ type: 'attachDroppedBinaryFile', fileName: file.name || 'file.bin', mimeType: file.type || 'application/octet-stream', base64Data: '' });
				return true;
			}
			const reader = new FileReader();
			reader.onload = () => {
				if (typeof reader.result === 'string') {
					vscode.postMessage({
						type: 'attachDroppedBinaryFile',
						fileName: file.name || 'file.bin',
						mimeType: file.type || 'application/octet-stream',
						base64Data: reader.result,
					});
				}
			};
			reader.readAsDataURL(file);
			return true;
		}

		function attachNonImageFile(file) {
			if (!file) { return false; }
			if (typeof file.path === 'string' && file.path.trim()) {
				vscode.postMessage({ type: 'attachDroppedUris', uris: [file.path.trim()] });
				return true;
			}
			if (isBinaryDocumentFile(file)) {
				return sendBinaryFile(file);
			}
			if (file.size <= MAX_DROPPED_TEXT_BYTES) {
				const reader = new FileReader();
				reader.onload = () => {
					if (typeof reader.result === 'string') {
						if (reader.result.includes('\u0000')) {
							sendBinaryFile(file);
						} else {
							vscode.postMessage({
								type: 'attachDroppedFile',
								fileName: file.name || 'dropped-file.txt',
								content: reader.result,
							});
						}
					}
				};
				reader.readAsText(file);
				return true;
			}
			return sendBinaryFile(file);
		}

		function readDroppedDirectoryEntry(dirEntry) {
			const reader = dirEntry.createReader();
			const lines = [];
			const readBatch = () => {
				reader.readEntries(entries => {
					if (!entries || entries.length === 0 || lines.length >= 100) {
						vscode.postMessage({
							type: 'attachDroppedFolder',
							folderName: dirEntry.name || 'folder',
							listing: lines.join('\n') || '(empty folder)',
						});
						return;
					}
					for (const entry of entries) {
						if (lines.length >= 100) { break; }
						lines.push(`${entry.isDirectory ? '[dir]' : '[file]'} ${entry.name}`);
					}
					readBatch();
				}, () => {
					vscode.postMessage({
						type: 'attachDroppedFolder',
						folderName: dirEntry.name || 'folder',
						listing: lines.join('\n') || '(empty folder)',
					});
				});
			};
			readBatch();
		}

		function sendImageBlob(blob, mime, fileName) {
			if (!blob || !ALLOWED_IMAGE_MIMES.has(mime)) { return false; }
			const resolvedName = fileName || `paste.${mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1]}`;
			if (blob.size > MAX_IMAGE_BYTES) {
				vscode.postMessage({ type: 'attachImage', mimeType: mime, base64Data: '', fileName: resolvedName });
				return true;
			}
			const reader = new FileReader();
			reader.onload = () => {
				if (typeof reader.result === 'string') {
					vscode.postMessage({
						type: 'attachImage',
						mimeType: mime,
						base64Data: reader.result,
						fileName: resolvedName,
					});
				}
			};
			reader.readAsDataURL(blob);
			return true;
		}

		function handleImageFiles(fileList) {
			if (!fileList || fileList.length === 0) { return false; }
			let handled = false;
			for (const file of Array.from(fileList)) {
				const mime = resolveImageMime(file);
				if (!mime) { continue; }
				if (sendImageBlob(file, mime, file.name)) {
					handled = true;
				}
			}
			return handled;
		}

		async function tryReadImageFromAsyncClipboard() {
			if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') { return false; }
			try {
				const items = await navigator.clipboard.read();
				let attached = false;
				for (const item of items) {
					const mime = item.types.find(t => ALLOWED_IMAGE_MIMES.has(String(t).toLowerCase()));
					if (!mime) { continue; }
					const blob = await item.getType(mime);
					if (sendImageBlob(blob, mime.toLowerCase(), '')) {
						attached = true;
					}
				}
				return attached;
			} catch {
				return false;
			}
		}

		function handleDropDataTransfer(dt) {
			if (!dt) { return false; }
			let handled = false;
			const uris = extractDroppedUris(dt);
			if (uris.length > 0) {
				vscode.postMessage({ type: 'attachDroppedUris', uris });
				return true;
			}
			const regularFiles = [];
			if (dt.items && dt.items.length > 0) {
				for (const item of Array.from(dt.items)) {
					if (item.kind !== 'file') { continue; }
					const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
					if (entry && entry.isDirectory) {
						readDroppedDirectoryEntry(entry);
						handled = true;
						continue;
					}
					const f = item.getAsFile();
					if (f) { regularFiles.push(f); }
				}
			} else if (dt.files && dt.files.length > 0) {
				for (const f of Array.from(dt.files)) {
					regularFiles.push(f);
				}
			}
			if (regularFiles.length > 0) {
				if (handleImageFiles(regularFiles)) {
					handled = true;
				}
				for (const file of regularFiles) {
					if (resolveImageMime(file)) { continue; }
					if (attachNonImageFile(file)) {
						handled = true;
					}
				}
			}
			return handled;
		}

		return {
			resolveImageMime,
			collectDataTransferFiles,
			extractDroppedUris,
			isSupportedDragEvent,
			handleImageFiles,
			attachNonImageFile,
			tryReadImageFromAsyncClipboard,
			handleDropDataTransfer,
		};
	}

	window.TarotPanelAttachments = {
		createAttachmentController,
		resolveImageMime,
		isBinaryDocumentFile,
		collectDataTransferFiles,
		extractDroppedUris,
		isSupportedDragEvent,
	};
})();
