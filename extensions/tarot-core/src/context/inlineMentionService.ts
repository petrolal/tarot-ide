/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isKiroInteropEnabled } from '../config/kiroInterop';

export type InlineMentionKind = 'file' | 'folder' | 'spec' | 'symbol';

export interface InlineMentionItem {
	readonly kind: InlineMentionKind;
	readonly label: string;
	readonly relativePath: string;
	readonly absPath: string;
	readonly detail?: string;
}

export interface ActiveMentionQuery {
	readonly trigger: '@' | '#';
	readonly query: string;
	readonly startOffset: number;
	readonly endOffset: number;
}

const EXCLUDED_DIRS = new Set([
	'node_modules',
	'.git',
	'out',
	'dist',
	'.build',
	'.next',
	'.nuxt',
	'.turbo',
	'target',
	'__pycache__',
	'.venv',
	'venv',
]);

const EXCLUDED_TAROT_SUBDIRS = new Set([
	'sessions',
	'checkpoints',
	'attachments',
]);

/**
 * Extracts an active `@query` or `#query` mention token immediately preceding `cursorOffset`.
 * Returns `undefined` when the cursor is not inside a mention token.
 */
export function extractActiveMentionQuery(text: string, cursorOffset: number): ActiveMentionQuery | undefined {
	if (cursorOffset <= 0 || cursorOffset > text.length) {
		return undefined;
	}
	const before = text.slice(0, cursorOffset);
	const match = /(?:^|\s)([@#])([^\s@#]*)$/.exec(before);
	if (!match) {
		return undefined;
	}
	const trigger = match[1] as '@' | '#';
	const query = match[2] ?? '';
	const startOffset = cursorOffset - query.length - 1;
	return {
		trigger,
		query,
		startOffset,
		endOffset: cursorOffset,
	};
}

/**
 * Checks whether a relative path (forward-slash normalized) should be excluded from inline mentions.
 */
export function isExcludedMentionPath(relativePath: string, trusted = true): boolean {
	const norm = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
	if (!norm) {
		return true;
	}
	const segments = norm.split('/');
	for (const seg of segments) {
		if (EXCLUDED_DIRS.has(seg)) {
			return true;
		}
	}
	if (segments[0] === '.tarot') {
		if (!trusted) {
			return true;
		}
		if (segments.length >= 2 && EXCLUDED_TAROT_SUBDIRS.has(segments[1])) {
			return true;
		}
	}
	return false;
}

/**
 * Computes a fuzzy match score (higher is better; `0` means no match) for a workspace mention item.
 */
export function scoreMentionMatch(item: InlineMentionItem, rawQuery: string): number {
	const q = rawQuery.trim().toLowerCase();
	if (!q) {
		// When query is empty, surface specs slightly higher, then shallower files/folders
		const depth = item.relativePath.split('/').length;
		const kindBoost = item.kind === 'spec' ? 50 : item.kind === 'file' ? 20 : 10;
		return kindBoost + Math.max(1, 20 - depth);
	}

	const label = item.label.toLowerCase();
	const rel = item.relativePath.toLowerCase();

	if (label === q || rel === q) {
		return 1000;
	}
	if (label.startsWith(q)) {
		return 850 - (label.length - q.length);
	}
	if (rel.startsWith(q)) {
		return 780 - (rel.length - q.length);
	}
	const labelSub = label.indexOf(q);
	if (labelSub !== -1) {
		return 650 - labelSub * 4;
	}
	const relSub = rel.indexOf(q);
	if (relSub !== -1) {
		return 550 - relSub * 2;
	}

	// Ordered fuzzy subsequence on basename first, then relative path
	const fuzzyScore = (target: string, base: number): number => {
		let qi = 0;
		let consecutive = 0;
		let maxConsecutive = 0;
		for (let i = 0; i < target.length && qi < q.length; i++) {
			if (target[i] === q[qi]) {
				qi++;
				consecutive++;
				if (consecutive > maxConsecutive) {
					maxConsecutive = consecutive;
				}
			} else {
				consecutive = 0;
			}
		}
		if (qi !== q.length) {
			return 0;
		}
		return base + maxConsecutive * 10 - Math.min(120, target.length - q.length);
	};

	const baseFuzzy = fuzzyScore(label, 420);
	if (baseFuzzy > 0) {
		return baseFuzzy;
	}
	return fuzzyScore(rel, 300);
}

/**
 * Filters and ranks mention candidates by fuzzy relevance.
 */
export function searchMentionCandidates(
	candidates: readonly InlineMentionItem[],
	query: string,
	limit = 15,
): InlineMentionItem[] {
	return candidates
		.map((item, idx) => ({ item, score: scoreMentionMatch(item, query), idx }))
		.filter(e => e.score > 0)
		.sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
		.slice(0, limit)
		.map(e => e.item);
}

/**
 * Scans workspace files, folders, and `.tarot/specs/<slug>` directories for inline `@`/`#` mentions,
 * respecting exclusions (`node_modules`, `.git`, `.tarot/sessions`, `.tarot/checkpoints`) and
 * Workspace Trust.
 */
export async function scanWorkspaceMentionCandidates(
	workspaceRoot: string,
	options: { readonly maxEntries?: number; readonly maxDepth?: number; readonly trusted?: boolean } = {},
): Promise<InlineMentionItem[]> {
	const maxEntries = options.maxEntries ?? 1200;
	const maxDepth = options.maxDepth ?? 6;
	const trusted = options.trusted ?? true;
	const results: InlineMentionItem[] = [];

	// 1. Discover Specs explicitly when trusted (`.tarot/specs/` takes precedence over `.kiro/specs/`)
	if (trusted) {
		const seenSlugs = new Set<string>();
		const specRoots = [
			{ root: path.join(workspaceRoot, '.tarot', 'specs'), detail: 'Spec' },
			...(isKiroInteropEnabled() ? [{ root: path.join(workspaceRoot, '.kiro', 'specs'), detail: 'Spec (Kiro)' }] : []),
		];
		for (const { root: specsRoot, detail } of specRoots) {
			try {
				const specDirs = await fs.readdir(specsRoot, { withFileTypes: true });
				for (const entry of specDirs) {
					if (!entry.isDirectory()) {
						continue;
					}
					const key = entry.name.toLowerCase();
					if (seenSlugs.has(key)) {
						continue;
					}
					seenSlugs.add(key);
					const absPath = path.join(specsRoot, entry.name);
					const relativePath = path.relative(workspaceRoot, absPath).replace(/\\/g, '/');
					results.push({
						kind: 'spec',
						label: entry.name,
						relativePath,
						absPath,
						detail,
					});
				}
			} catch {
				// Specs directory absent
			}
		}
	}

	// 2. Breadth-first scan of workspace files & folders
	const queue: Array<{ dir: string; depth: number }> = [{ dir: workspaceRoot, depth: 0 }];
	while (queue.length > 0 && results.length < maxEntries) {
		const current = queue.shift()!;
		let entries;
		try {
			entries = await fs.readdir(current.dir, { withFileTypes: true });
		} catch {
			continue;
		}

		for (const entry of entries) {
			if (results.length >= maxEntries) {
				break;
			}
			const absPath = path.join(current.dir, entry.name);
			const relativePath = path.relative(workspaceRoot, absPath).replace(/\\/g, '/');
			if (isExcludedMentionPath(relativePath, trusted)) {
				continue;
			}
			if (entry.isDirectory()) {
				results.push({
					kind: 'folder',
					label: entry.name,
					relativePath,
					absPath,
					detail: relativePath,
				});
				if (current.depth < maxDepth) {
					queue.push({ dir: absPath, depth: current.depth + 1 });
				}
			} else if (entry.isFile()) {
				results.push({
					kind: 'file',
					label: entry.name,
					relativePath,
					absPath,
					detail: relativePath,
				});
			}
		}
	}

	return results;
}
