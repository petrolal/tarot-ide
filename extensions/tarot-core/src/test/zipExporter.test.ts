/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as zlib from 'node:zlib';
import { AgentSession } from '../agents/types';
import {
	buildZipArchive,
	computeCrc32,
	createSessionZipBuffer,
	sanitizeZipEntryName,
} from '../context/zipExporter';

interface ParsedZipEntry {
	readonly name: string;
	readonly method: number;
	readonly crc32: number;
	readonly data: Buffer;
}

/** Minimal pure-Node PKZIP parser used to verify generated archives end-to-end without external binaries. */
function parseZipArchive(zip: Buffer): ParsedZipEntry[] {
	// Verify End of Central Directory (EOCD) at end of buffer
	const eocdOffset = zip.length - 22;
	assert.equal(zip.readUInt32LE(eocdOffset), 0x06054B50, 'missing EOCD signature');
	const totalEntries = zip.readUInt16LE(eocdOffset + 10);
	const centralDirSize = zip.readUInt32LE(eocdOffset + 12);
	const centralDirOffset = zip.readUInt32LE(eocdOffset + 16);
	assert.equal(centralDirOffset + centralDirSize, eocdOffset, 'central directory bounds mismatch');

	const entries: ParsedZipEntry[] = [];
	let cursor = centralDirOffset;
	for (let i = 0; i < totalEntries; i++) {
		assert.equal(zip.readUInt32LE(cursor), 0x02014B50, 'missing Central Directory signature');
		const method = zip.readUInt16LE(cursor + 10);
		const crc32 = zip.readUInt32LE(cursor + 16);
		const compressedSize = zip.readUInt32LE(cursor + 20);
		const uncompressedSize = zip.readUInt32LE(cursor + 24);
		const nameLen = zip.readUInt16LE(cursor + 28);
		const extraLen = zip.readUInt16LE(cursor + 30);
		const commentLen = zip.readUInt16LE(cursor + 32);
		const localHeaderOffset = zip.readUInt32LE(cursor + 42);
		const name = zip.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
		cursor += 46 + nameLen + extraLen + commentLen;

		// Verify matching Local File Header
		assert.equal(zip.readUInt32LE(localHeaderOffset), 0x04034B50, 'missing Local File Header signature');
		const localNameLen = zip.readUInt16LE(localHeaderOffset + 26);
		const localExtraLen = zip.readUInt16LE(localHeaderOffset + 28);
		const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
		const payload = zip.subarray(dataStart, dataStart + compressedSize);
		const data = method === 8 ? zlib.inflateRawSync(payload) : Buffer.from(payload);

		assert.equal(data.length, uncompressedSize, `uncompressed size mismatch for ${name}`);
		assert.equal(computeCrc32(data), crc32, `CRC-32 mismatch for ${name}`);
		entries.push({ name, method, crc32, data });
	}
	assert.equal(cursor, eocdOffset);
	return entries;
}

describe('zipExporter (M6.10)', () => {
	it('computes standard IEEE 802.3 CRC-32 ("123456789" -> 0xCBF43926)', () => {
		assert.equal(computeCrc32(Buffer.from('123456789', 'ascii')), 0xCBF43926);
	});

	it('sanitizes entry names against Zip Slip traversal and Windows backslashes', () => {
		assert.equal(sanitizeZipEntryName('../../etc/passwd'), 'etc/passwd');
		assert.equal(sanitizeZipEntryName('/abs\\path\\file.txt'), 'abs/path/file.txt');
		assert.equal(sanitizeZipEntryName('..'), 'entry.txt');
	});

	it('generates a valid PKZIP archive using deflateRawSync and round-trips UTF-8 & binary entries', () => {
		const compressible = 'Tarot IDE portable session line\n'.repeat(80);
		const tiny = Buffer.from([0x89, 0x50, 0x4E, 0x47]); // PNG magic bytes (stored)
		const zip = buildZipArchive([
			{ name: 'notes/resumo-ação.md', data: compressible },
			{ name: 'img/shot.png', data: tiny },
		]);

		const parsed = parseZipArchive(zip);
		assert.equal(parsed.length, 2);
		assert.equal(parsed[0].name, 'notes/resumo-ação.md');
		assert.equal(parsed[0].method, 8); // Deflate used for compressible text
		assert.equal(parsed[0].data.toString('utf8'), compressible);

		assert.equal(parsed[1].name, 'img/shot.png');
		assert.equal(parsed[1].method, 0); // Store used for tiny/incompressible binary
		assert.deepEqual(parsed[1].data, tiny);
	});

	it('exports a complete AgentSession with transcript, JSON bundle, diffs, attachments and manifest', () => {
		const session: AgentSession = {
			id: 'session-export-1',
			title: 'Auth refactor',
			createdAt: '2026-12-01T10:00:00.000Z',
			updatedAt: '2026-12-01T10:05:00.000Z',
			activeAgentId: 'claude',
			mode: 'vibe',
			autonomy: 'acceptFileChanges',
			messages: [
				{
					id: 'm1',
					role: 'user',
					mode: 'vibe',
					content: 'Add token validator',
					timestamp: '2026-12-01T10:01:00.000Z',
					attachments: [{ kind: 'file', label: 'src/auth.ts', content: 'export const x = 1;' }],
				},
				{
					id: 'm2',
					role: 'assistant',
					agentId: 'claude',
					mode: 'vibe',
					content: 'Implemented validateToken() in src/auth.ts.',
					timestamp: '2026-12-01T10:02:00.000Z',
					inlineDiffs: [{
						relativePath: 'src/auth.ts',
						status: 'modified',
						added: 1,
						removed: 0,
						hunks: [{ header: '@@ -1 +1,2 @@', lines: [{ kind: 'add', text: 'export function validateToken() { return true; }' }] }],
					}],
				},
			],
		};

		const zip = createSessionZipBuffer(session, {
			exportedAt: new Date('2026-12-01T12:00:00.000Z'),
			binaryAttachments: [{ fileName: 'diagram.png', data: Buffer.from([1, 2, 3, 4]) }],
		});
		const parsed = parseZipArchive(zip);
		const byName = new Map(parsed.map(e => [e.name, e]));

		assert.ok(byName.has('transcript.md'));
		assert.ok(byName.has('session.json'));
		assert.ok(byName.has('messages.jsonl'));
		assert.ok(byName.has('manifest.json'));
		assert.ok(byName.has('diffs/01-src_auth.ts.patch'));
		assert.ok(byName.has('attachments/01-src_auth.ts.txt'));
		assert.ok(byName.has('attachments/02-diagram.png'));

		const manifest = JSON.parse(byName.get('manifest.json')!.data.toString('utf8'));
		assert.equal(manifest.format, 'tarot-session-export/1');
		assert.equal(manifest.sessionId, 'session-export-1');
		assert.equal(manifest.messageCount, 2);
		assert.ok(byName.get('diffs/01-src_auth.ts.patch')!.data.toString('utf8').includes('+export function validateToken()'));
	});
});
