/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { sanitizeSlug } from '../common/ids';

export const ALLOWED_IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

const MIME_TO_EXT: Readonly<Record<AllowedImageMimeType, string>> = {
	'image/png': '.png',
	'image/jpeg': '.jpg',
	'image/webp': '.webp',
};

export interface ImageAttachmentPayload {
	readonly mimeType: string;
	readonly base64Data: string;
	readonly fileName?: string;
}

export interface ValidatedImageAttachment {
	readonly mimeType: AllowedImageMimeType;
	readonly buffer: Buffer;
	readonly extension: string;
	readonly previewDataUrl: string;
}

export interface SavedImageAttachment {
	readonly absPath: string;
	readonly relativePath: string;
	readonly fileName: string;
	readonly mimeType: AllowedImageMimeType;
	readonly byteLength: number;
	readonly previewDataUrl: string;
}

export function isAllowedImageMimeType(mimeType: string): mimeType is AllowedImageMimeType {
	return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(mimeType.trim().toLowerCase());
}

function hasValidMagicBytes(mimeType: AllowedImageMimeType, buf: Buffer): boolean {
	if (mimeType === 'image/png') {
		return buf.length >= 8
			&& buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47
			&& buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A;
	}
	if (mimeType === 'image/jpeg') {
		return buf.length >= 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
	}
	if (mimeType === 'image/webp') {
		return buf.length >= 12
			&& buf.toString('ascii', 0, 4) === 'RIFF'
			&& buf.toString('ascii', 8, 12) === 'WEBP';
	}
	return false;
}

/**
 * Strictly validates an image payload (MIME type allowlist, base64 encoding, magic bytes,
 * and 10 MB maximum size) before saving to `.tarot/attachments/` (M6.4).
 */
export function validateImagePayload(
	payload: ImageAttachmentPayload,
): { readonly ok: true; readonly data: ValidatedImageAttachment } | { readonly ok: false; readonly error: string } {
	const rawMime = (payload.mimeType || '').trim().toLowerCase();
	if (!isAllowedImageMimeType(rawMime)) {
		return {
			ok: false,
			error: `Unsupported image type "${payload.mimeType || 'unknown'}". Allowed: PNG, JPEG, WebP.`,
		};
	}

	let b64 = (payload.base64Data || '').trim();
	const dataUrlMatch = /^data:([^;]+);base64,(.+)$/i.exec(b64);
	if (dataUrlMatch) {
		const embeddedMime = dataUrlMatch[1].trim().toLowerCase();
		const normalizedEmbedded = embeddedMime === 'image/jpg'
			? 'image/jpeg'
			: embeddedMime === 'image/x-png'
				? 'image/png'
				: embeddedMime;
		if (normalizedEmbedded !== rawMime && normalizedEmbedded !== 'application/octet-stream') {
			return { ok: false, error: 'Image MIME type does not match data URL header.' };
		}
		b64 = dataUrlMatch[2].trim();
	}

	if (!b64 || !/^[A-Za-z0-9+/=\r\n]+$/.test(b64)) {
		return { ok: false, error: 'Invalid base64 image data.' };
	}

	const normalizedB64 = b64.replace(/\s+/g, '');
	// Fast upper-bound byte estimate before allocating full buffer
	const estimatedBytes = Math.floor((normalizedB64.length * 3) / 4);
	if (estimatedBytes > MAX_IMAGE_BYTES + 4) {
		return { ok: false, error: 'Image exceeds the 10 MB maximum size limit.' };
	}

	const buffer = Buffer.from(normalizedB64, 'base64');
	if (buffer.byteLength === 0) {
		return { ok: false, error: 'Image payload is empty.' };
	}
	if (buffer.byteLength > MAX_IMAGE_BYTES) {
		return { ok: false, error: 'Image exceeds the 10 MB maximum size limit.' };
	}
	if (!hasValidMagicBytes(rawMime, buffer)) {
		return { ok: false, error: `File signature does not match declared ${rawMime} format.` };
	}

	return {
		ok: true,
		data: {
			mimeType: rawMime,
			buffer,
			extension: MIME_TO_EXT[rawMime],
			previewDataUrl: `data:${rawMime};base64,${buffer.toString('base64')}`,
		},
	};
}

/**
 * Validates and persists a pasted/dropped image into `<workspaceRoot>/.tarot/attachments/`
 * so BYOA adapters (`claude`, `agy`, `codex`) can read it directly via its absolute path.
 */
export async function saveImageAttachment(
	workspaceRoot: string,
	payload: ImageAttachmentPayload,
): Promise<{ readonly ok: true; readonly attachment: SavedImageAttachment } | { readonly ok: false; readonly error: string }> {
	const validated = validateImagePayload(payload);
	if (!validated.ok) {
		return validated;
	}

	const attachmentsDir = path.join(workspaceRoot, '.tarot', 'attachments');
	await fs.mkdir(attachmentsDir, { recursive: true });

	const rawStem = payload.fileName ? path.basename(payload.fileName, path.extname(payload.fileName)) : '';
	const cleanStem = sanitizeSlug(rawStem).slice(0, 32) || 'image';
	const suffix = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
	const fileName = `${cleanStem}-${suffix}${validated.data.extension}`;
	const absPath = path.resolve(attachmentsDir, fileName);

	// Ensure resolved path remains strictly inside `.tarot/attachments/`
	const dirResolved = path.resolve(attachmentsDir);
	if (!absPath.startsWith(dirResolved + path.sep)) {
		return { ok: false, error: 'Invalid attachment destination path.' };
	}

	await fs.writeFile(absPath, validated.data.buffer);
	const relativePath = path.relative(workspaceRoot, absPath).replace(/\\/g, '/');

	return {
		ok: true,
		attachment: {
			absPath,
			relativePath,
			fileName,
			mimeType: validated.data.mimeType,
			byteLength: validated.data.buffer.byteLength,
			previewDataUrl: validated.data.previewDataUrl,
		},
	};
}
