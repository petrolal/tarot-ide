/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as util from 'node:util';
import * as zlib from 'node:zlib';
import { AgentSession, InlineDiffCard } from '../agents/types';
import { formatSessionExportBundle, formatSessionExportMarkdown } from './compactionService';

const deflateRawAsync = util.promisify(zlib.deflateRaw);
const PRECOMPRESSED_EXTENSIONS = /\.(?:png|jpe?g|webp|gif|zip|gz|bz2|xz|7z|pdf|mp4|webm|woff2?)$/i;

export interface ZipEntry {
	readonly name: string;
	readonly data: Buffer | string;
	readonly mtime?: Date;
}

export interface SessionZipBinaryAttachment {
	readonly fileName: string;
	readonly data: Buffer;
}

export interface SessionZipOptions {
	readonly exportedAt?: Date;
	readonly binaryAttachments?: readonly SessionZipBinaryAttachment[];
}

// Precomputed IEEE 802.3 CRC-32 lookup table (standard PKZIP polynomial 0xEDB88320).
const CRC32_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let c = i;
		for (let k = 0; k < 8; k++) {
			c = (c & 1) !== 0 ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
		}
		table[i] = c >>> 0;
	}
	return table;
})();

export function computeCrc32(buf: Buffer): number {
	let crc = 0xFFFFFFFF;
	for (let i = 0; i < buf.length; i++) {
		crc = CRC32_TABLE[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
	}
	return (crc ^ 0xFFFFFFFF) >>> 0;
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
	const year = Math.min(2107, Math.max(1980, date.getUTCFullYear()));
	const month = date.getUTCMonth() + 1;
	const day = date.getUTCDate();
	const hours = date.getUTCHours();
	const minutes = date.getUTCMinutes();
	const seconds = Math.floor(date.getUTCSeconds() / 2);
	const dosTime = ((hours & 0x1F) << 11) | ((minutes & 0x3F) << 5) | (seconds & 0x1F);
	const dosDate = (((year - 1980) & 0x7F) << 9) | ((month & 0x0F) << 5) | (day & 0x1F);
	return { dosTime, dosDate };
}

/**
 * Normalizes a ZIP entry path to POSIX forward slashes and strips leading `/` and `..`
 * traversal segments to prevent Zip Slip when extracted by downstream tools.
 */
export function sanitizeZipEntryName(rawName: string): string {
	const segments = rawName
		.replace(/\\/g, '/')
		.split('/')
		.map(s => s.trim())
		.filter(s => s.length > 0 && s !== '.' && s !== '..');
	return segments.length > 0 ? segments.join('/') : 'entry.txt';
}

function sanitizeFileToken(raw: string, fallback: string): string {
	const cleaned = raw.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
	return cleaned || fallback;
}

/**
 * Builds a standards-compliant PKZIP 2.0 archive in pure Node.js using `zlib.deflateRawSync`
 * (method 8 — Deflate when beneficial, method 0 — Store otherwise) with UTF-8 filename flags.
 */
export function buildZipArchive(entries: readonly ZipEntry[]): Buffer {
	const localChunks: Buffer[] = [];
	const centralChunks: Buffer[] = [];
	let offset = 0;
	const seenNames = new Set<string>();

	for (const entry of entries) {
		let name = sanitizeZipEntryName(entry.name);
		if (seenNames.has(name)) {
			let suffix = 2;
			while (seenNames.has(`${name}.${suffix}`)) {
				suffix++;
			}
			name = `${name}.${suffix}`;
		}
		seenNames.add(name);

		const nameBuf = Buffer.from(name, 'utf8');
		const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
		const crc = computeCrc32(rawData);
		const skipDeflate = rawData.length === 0 || PRECOMPRESSED_EXTENSIONS.test(name);
		const deflated = skipDeflate ? rawData : zlib.deflateRawSync(rawData);
		const useDeflate = !skipDeflate && deflated.length < rawData.length;
		const payload = useDeflate ? deflated : rawData;
		const method = useDeflate ? 8 : 0;
		const { dosTime, dosDate } = toDosTimeDate(entry.mtime ?? new Date());
		const utf8Flag = 0x0800;

		// Local File Header (30 bytes + filename)
		const localHeader = Buffer.alloc(30);
		localHeader.writeUInt32LE(0x04034B50, 0);
		localHeader.writeUInt16LE(20, 4); // version needed to extract (2.0)
		localHeader.writeUInt16LE(utf8Flag, 6);
		localHeader.writeUInt16LE(method, 8);
		localHeader.writeUInt16LE(dosTime, 10);
		localHeader.writeUInt16LE(dosDate, 12);
		localHeader.writeUInt32LE(crc, 14);
		localHeader.writeUInt32LE(payload.length, 18);
		localHeader.writeUInt32LE(rawData.length, 22);
		localHeader.writeUInt16LE(nameBuf.length, 26);
		localHeader.writeUInt16LE(0, 28); // extra field length

		localChunks.push(localHeader, nameBuf, payload);

		// Central Directory File Header (46 bytes + filename)
		const centralHeader = Buffer.alloc(46);
		centralHeader.writeUInt32LE(0x02014B50, 0);
		centralHeader.writeUInt16LE(20, 4); // version made by
		centralHeader.writeUInt16LE(20, 6); // version needed
		centralHeader.writeUInt16LE(utf8Flag, 8);
		centralHeader.writeUInt16LE(method, 10);
		centralHeader.writeUInt16LE(dosTime, 12);
		centralHeader.writeUInt16LE(dosDate, 14);
		centralHeader.writeUInt32LE(crc, 16);
		centralHeader.writeUInt32LE(payload.length, 20);
		centralHeader.writeUInt32LE(rawData.length, 24);
		centralHeader.writeUInt16LE(nameBuf.length, 28);
		centralHeader.writeUInt16LE(0, 30); // extra field length
		centralHeader.writeUInt16LE(0, 32); // file comment length
		centralHeader.writeUInt16LE(0, 34); // disk number start
		centralHeader.writeUInt16LE(0, 36); // internal file attributes
		centralHeader.writeUInt32LE(0, 38); // external file attributes
		centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

		centralChunks.push(centralHeader, nameBuf);
		offset += localHeader.length + nameBuf.length + payload.length;
	}

	const centralDir = Buffer.concat(centralChunks);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054B50, 0);
	eocd.writeUInt16LE(0, 4); // disk number
	eocd.writeUInt16LE(0, 6); // disk where central dir starts
	eocd.writeUInt16LE(seenNames.size, 8);
	eocd.writeUInt16LE(seenNames.size, 10);
	eocd.writeUInt32LE(centralDir.length, 12);
	eocd.writeUInt32LE(offset, 16);
	eocd.writeUInt16LE(0, 20); // comment length

	return Buffer.concat([...localChunks, centralDir, eocd]);
}

function formatInlineDiffPatch(card: InlineDiffCard): string {
	const lines: string[] = [
		`--- a/${card.relativePath}`,
		`+++ b/${card.relativePath}`,
		`# status: ${card.status} (+${card.added} / -${card.removed})`,
	];
	for (const hunk of card.hunks) {
		lines.push(hunk.header);
		for (const l of hunk.lines) {
			const prefix = l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' ';
			lines.push(`${prefix}${l.text}`);
		}
	}
	return lines.join('\n') + '\n';
}

/**
 * Builds the portable ZIP entry list for an `AgentSession`:
 * - `transcript.md` (human-readable Markdown transcript)
 * - `session.json` + `messages.jsonl` (machine-readable bundle)
 * - `diffs/*.patch` (all recorded inline diffs across assistant turns)
 * - `attachments/*` (textual context attachments + optional binary/image files)
 * - `manifest.json` (export metadata & file inventory)
 */
export function buildSessionZipEntries(session: AgentSession, options: SessionZipOptions = {}): ZipEntry[] {
	const exportedAt = options.exportedAt ?? new Date();
	const bundle = formatSessionExportBundle(session);
	const entries: ZipEntry[] = [
		{ name: 'transcript.md', data: formatSessionExportMarkdown(session), mtime: exportedAt },
		{ name: 'session.json', data: bundle.sessionJson, mtime: exportedAt },
		{ name: 'messages.jsonl', data: bundle.messagesJsonl, mtime: exportedAt },
	];

	let diffIdx = 0;
	let attachmentIdx = 0;
	for (const msg of session.messages) {
		if (msg.inlineDiffs) {
			for (const card of msg.inlineDiffs) {
				diffIdx++;
				const token = sanitizeFileToken(card.relativePath, `diff-${diffIdx}`);
				entries.push({
					name: `diffs/${String(diffIdx).padStart(2, '0')}-${token}.patch`,
					data: formatInlineDiffPatch(card),
					mtime: exportedAt,
				});
			}
		}
		if (msg.attachments) {
			for (const att of msg.attachments) {
				if (!att.content) {
					continue;
				}
				attachmentIdx++;
				const token = sanitizeFileToken(att.label || att.kind, `attachment-${attachmentIdx}`);
				entries.push({
					name: `attachments/${String(attachmentIdx).padStart(2, '0')}-${token}.txt`,
					data: att.content,
					mtime: exportedAt,
				});
			}
		}
	}

	for (const bin of options.binaryAttachments ?? []) {
		attachmentIdx++;
		const token = sanitizeFileToken(bin.fileName, `binary-${attachmentIdx}`);
		entries.push({
			name: `attachments/${String(attachmentIdx).padStart(2, '0')}-${token}`,
			data: bin.data,
			mtime: exportedAt,
		});
	}

	const manifest = {
		format: 'tarot-session-export/1',
		exportedAt: exportedAt.toISOString(),
		sessionId: session.id,
		title: session.title,
		activeAgentId: session.activeAgentId,
		mode: session.mode,
		messageCount: session.messages.length,
		files: entries.map(e => sanitizeZipEntryName(e.name)),
	};
	entries.push({
		name: 'manifest.json',
		data: JSON.stringify(manifest, null, 2) + '\n',
		mtime: exportedAt,
	});

	return entries;
}

export function createSessionZipBuffer(session: AgentSession, options: SessionZipOptions = {}): Buffer {
	return buildZipArchive(buildSessionZipEntries(session, options));
}

/**
 * Async variant of `buildZipArchive` using libuv's thread pool (`zlib.deflateRaw`) so
 * exporting large sessions with attachments never blocks the Extension Host main thread.
 */
export async function buildZipArchiveAsync(entries: readonly ZipEntry[]): Promise<Buffer> {
	const localChunks: Buffer[] = [];
	const centralChunks: Buffer[] = [];
	let offset = 0;
	const seenNames = new Set<string>();

	for (const entry of entries) {
		let name = sanitizeZipEntryName(entry.name);
		if (seenNames.has(name)) {
			let suffix = 2;
			while (seenNames.has(`${name}.${suffix}`)) {
				suffix++;
			}
			name = `${name}.${suffix}`;
		}
		seenNames.add(name);

		const nameBuf = Buffer.from(name, 'utf8');
		const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
		const crc = computeCrc32(rawData);
		const skipDeflate = rawData.length === 0 || PRECOMPRESSED_EXTENSIONS.test(name);
		const deflated = skipDeflate ? rawData : await deflateRawAsync(rawData);
		const useDeflate = !skipDeflate && deflated.length < rawData.length;
		const payload = useDeflate ? deflated : rawData;
		const method = useDeflate ? 8 : 0;
		const { dosTime, dosDate } = toDosTimeDate(entry.mtime ?? new Date());
		const utf8Flag = 0x0800;

		const localHeader = Buffer.alloc(30);
		localHeader.writeUInt32LE(0x04034B50, 0);
		localHeader.writeUInt16LE(20, 4);
		localHeader.writeUInt16LE(utf8Flag, 6);
		localHeader.writeUInt16LE(method, 8);
		localHeader.writeUInt16LE(dosTime, 10);
		localHeader.writeUInt16LE(dosDate, 12);
		localHeader.writeUInt32LE(crc, 14);
		localHeader.writeUInt32LE(payload.length, 18);
		localHeader.writeUInt32LE(rawData.length, 22);
		localHeader.writeUInt16LE(nameBuf.length, 26);
		localHeader.writeUInt16LE(0, 28);
		localChunks.push(localHeader, nameBuf, payload);

		const centralHeader = Buffer.alloc(46);
		centralHeader.writeUInt32LE(0x02014B50, 0);
		centralHeader.writeUInt16LE(20, 4);
		centralHeader.writeUInt16LE(20, 6);
		centralHeader.writeUInt16LE(utf8Flag, 8);
		centralHeader.writeUInt16LE(method, 10);
		centralHeader.writeUInt16LE(dosTime, 12);
		centralHeader.writeUInt16LE(dosDate, 14);
		centralHeader.writeUInt32LE(crc, 16);
		centralHeader.writeUInt32LE(payload.length, 20);
		centralHeader.writeUInt32LE(rawData.length, 24);
		centralHeader.writeUInt16LE(nameBuf.length, 28);
		centralHeader.writeUInt16LE(0, 30);
		centralHeader.writeUInt16LE(0, 32);
		centralHeader.writeUInt16LE(0, 34);
		centralHeader.writeUInt16LE(0, 36);
		centralHeader.writeUInt32LE(0, 38);
		centralHeader.writeUInt32LE(offset, 42);
		centralChunks.push(centralHeader, nameBuf);
		offset += localHeader.length + nameBuf.length + payload.length;
	}

	const centralDir = Buffer.concat(centralChunks);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054B50, 0);
	eocd.writeUInt16LE(0, 4);
	eocd.writeUInt16LE(0, 6);
	eocd.writeUInt16LE(seenNames.size, 8);
	eocd.writeUInt16LE(seenNames.size, 10);
	eocd.writeUInt32LE(centralDir.length, 12);
	eocd.writeUInt32LE(offset, 16);
	eocd.writeUInt16LE(0, 20);
	return Buffer.concat([...localChunks, centralDir, eocd]);
}

export async function createSessionZipBufferAsync(session: AgentSession, options: SessionZipOptions = {}): Promise<Buffer> {
	return buildZipArchiveAsync(buildSessionZipEntries(session, options));
}
