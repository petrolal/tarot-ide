/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
	MAX_IMAGE_BYTES,
	saveBinaryAttachment,
	saveImageAttachment,
	validateImagePayload,
} from '../context/imageAttachmentService';
import { buildEffectivePrompt } from '../agents/promptBuilder';

// Minimal valid magic-byte buffers for PNG, JPEG, WebP, and GIF
const VALID_PNG_B64 = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00]).toString('base64');
const VALID_JPEG_B64 = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10]).toString('base64');
const VALID_WEBP_B64 = Buffer.from('RIFF\x12\x00\x00\x00WEBP', 'latin1').toString('base64');
const VALID_GIF_B64 = Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1').toString('base64');

describe('context.imageAttachmentService (M6.4)', () => {
	it('accepts valid PNG, JPEG, and WebP payloads and rejects unsupported MIME types or spoofed signatures', () => {
		assert.equal(validateImagePayload({ mimeType: 'image/png', base64Data: VALID_PNG_B64 }).ok, true);
		assert.equal(validateImagePayload({ mimeType: 'image/jpeg', base64Data: VALID_JPEG_B64 }).ok, true);
		assert.equal(validateImagePayload({ mimeType: 'image/webp', base64Data: VALID_WEBP_B64 }).ok, true);
		assert.equal(validateImagePayload({ mimeType: 'image/gif', base64Data: VALID_GIF_B64 }).ok, true);

		// Reject SVG / arbitrary MIME
		const svg = validateImagePayload({ mimeType: 'image/svg+xml', base64Data: Buffer.from('<svg/>').toString('base64') });
		assert.equal(svg.ok, false);

		// Reject spoofed signature (plain text claiming to be PNG)
		const spoofed = validateImagePayload({ mimeType: 'image/png', base64Data: Buffer.from('not a png').toString('base64') });
		assert.equal(spoofed.ok, false);
	});

	it('rejects images larger than 10 MB', () => {
		const oversized = Buffer.alloc(MAX_IMAGE_BYTES + 16, 0x41);
		// Prepend PNG signature so only size check rejects it
		Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(oversized, 0);
		const res = validateImagePayload({ mimeType: 'image/png', base64Data: oversized.toString('base64') });
		assert.equal(res.ok, false);
		if (!res.ok) {
			assert.match(res.error, /10 MB/);
		}
	});

	it('persists valid image into .tarot/attachments/ and formats its absolute path in buildAgentPrompt', async () => {
		const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-img-test-'));
		try {
			const saved = await saveImageAttachment(tmpRoot, {
				mimeType: 'image/png',
				base64Data: `data:image/png;base64,${VALID_PNG_B64}`,
				fileName: '../Mockup Screen.png',
			});
			assert.equal(saved.ok, true);
			if (!saved.ok) { return; }

			assert.ok(saved.attachment.absPath.startsWith(path.join(tmpRoot, '.tarot', 'attachments')));
			assert.ok(saved.attachment.fileName.endsWith('.png'));
			assert.ok(saved.attachment.previewDataUrl.startsWith('data:image/png;base64,'));
			const stat = await fs.stat(saved.attachment.absPath);
			assert.equal(stat.size, saved.attachment.byteLength);

			const prompt = buildEffectivePrompt({
				prompt: 'Implement this layout',
				mode: 'vibe',
				autonomy: 'acceptFileChanges',
				cwd: tmpRoot,
				timeoutMs: 30_000,
				attachments: [{
					kind: 'image',
					label: saved.attachment.fileName,
					path: saved.attachment.absPath,
					mimeType: saved.attachment.mimeType,
				}],
			});
			assert.ok(prompt.includes(saved.attachment.absPath), 'Absolute image path must be passed to BYOA adapters');
		} finally {
			await fs.rm(tmpRoot, { recursive: true, force: true });
		}
	});

	it('persists dropped PDF/binary documents into .tarot/attachments/ safely', async () => {
		const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-pdf-test-'));
		try {
			const pdfBytes = Buffer.from('%PDF-1.4\n%fake-pdf-content\x00\x01', 'latin1');
			const saved = await saveBinaryAttachment(tmpRoot, {
				fileName: '../../Specs Architecture.pdf',
				mimeType: 'application/pdf',
				base64Data: `data:application/pdf;base64,${pdfBytes.toString('base64')}`,
			});
			assert.equal(saved.ok, true);
			if (!saved.ok) { return; }

			assert.ok(saved.attachment.absPath.startsWith(path.join(tmpRoot, '.tarot', 'attachments')));
			assert.ok(saved.attachment.absPath.endsWith('.pdf'));
			assert.equal(saved.attachment.fileName, 'Specs Architecture.pdf');
			const disk = await fs.readFile(saved.attachment.absPath);
			assert.deepEqual(disk, pdfBytes);

			const bad = await saveBinaryAttachment(tmpRoot, { fileName: 'empty.pdf', base64Data: '' });
			assert.equal(bad.ok, false);
		} finally {
			await fs.rm(tmpRoot, { recursive: true, force: true });
		}
	});
});
