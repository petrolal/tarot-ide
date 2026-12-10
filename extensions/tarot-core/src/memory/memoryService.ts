/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { isTarotSafeModeActive } from '../permissions/safeMode';
import { parseYamlLite } from '../permissions/yamlLite';

export type MemoryScope = 'workspace' | 'global';
export type MemoryCategory = 'convention' | 'debugging' | 'preference' | 'lesson';
export type MemoryRecallMode = 'always' | 'relevant' | 'off';

export interface MemoryEntry {
	readonly id: string;
	readonly title: string;
	readonly scope: MemoryScope;
	readonly category: MemoryCategory;
	readonly recall: MemoryRecallMode;
	readonly tags: readonly string[];
	readonly filePath: string;
	readonly body: string;
	readonly updatedAt?: string;
}

function slugifyMemory(text: string): string {
	return text
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 44) || 'memory';
}

function normalizeCategory(raw: unknown): MemoryCategory {
	if (raw === 'convention' || raw === 'debugging' || raw === 'preference' || raw === 'lesson') {
		return raw;
	}
	return 'convention';
}

function normalizeRecall(raw: unknown): MemoryRecallMode {
	if (raw === 'always' || raw === 'relevant' || raw === 'off') {
		return raw;
	}
	return 'always';
}

/** Parses one Markdown memory file with optional YAML frontmatter. Pure — unit-testable. */
export function parseMemoryMarkdown(
	raw: string,
	id: string,
	scope: MemoryScope,
	filePath: string,
): MemoryEntry {
	let meta: Record<string, unknown> = {};
	let body = raw.trim();

	const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (fm) {
		try {
			const parsed = parseYamlLite(fm[1]);
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
				meta = parsed as Record<string, unknown>;
			}
		} catch {
			// Ignore malformed frontmatter and keep body
		}
		body = fm[2].trim();
	}

	const title = typeof meta.title === 'string' && meta.title.trim()
		? meta.title.trim()
		: (typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : id);
	const tags = Array.isArray(meta.tags)
		? meta.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map(t => t.trim().toLowerCase())
		: [];

	return {
		id,
		title,
		scope,
		category: normalizeCategory(meta.category),
		recall: normalizeRecall(meta.recall),
		tags,
		filePath,
		body,
		updatedAt: typeof meta.updatedAt === 'string' ? meta.updatedAt : undefined,
	};
}

/** Formats a new local memory note as clean, auditable Markdown with YAML frontmatter. Pure. */
export function formatMemoryMarkdown(
	title: string,
	noteText: string,
	options?: {
		readonly category?: MemoryCategory;
		readonly recall?: MemoryRecallMode;
		readonly tags?: readonly string[];
	},
): string {
	const safeScalar = (val: string) => JSON.stringify(val.replace(/[\r\n]+/g, ' ').trim());
	const category = options?.category ?? 'convention';
	const recall = options?.recall ?? 'always';
	const updatedAt = new Date().toISOString();
	const lines = [
		'---',
		`title: ${safeScalar(title)}`,
		`category: ${category}`,
		`recall: ${recall}`,
		`updatedAt: ${safeScalar(updatedAt)}`,
	];
	if (options?.tags && options.tags.length > 0) {
		lines.push('tags:');
		for (const tag of options.tags) {
			lines.push(`  - ${safeScalar(tag)}`);
		}
	}
	lines.push('---', '', noteText.trim(), '');
	return lines.join('\n');
}

function tokenize(text: string): Set<string> {
	return new Set(
		text
			.toLowerCase()
			.replace(/[^a-z0-9_-]+/g, ' ')
			.split(/\s+/)
			.filter(w => w.length >= 3),
	);
}

/**
 * Selects and formats local memory entries for injection into any local BYOA CLI's `systemContext`.
 * Honors `recall: 'always' | 'relevant' | 'off'` and caps total size to `maxBudgetChars`.
 * Pure — unit-testable.
 */
export function resolveMemoryContext(
	entries: readonly MemoryEntry[],
	prompt: string,
	maxBudgetChars = 4_000,
): { readonly activeEntries: readonly MemoryEntry[]; readonly formattedContext?: string } {
	if (entries.length === 0) {
		return { activeEntries: [] };
	}
	const promptTokens = tokenize(prompt);
	const selected: MemoryEntry[] = [];

	for (const entry of entries) {
		if (entry.recall === 'off' || !entry.body.trim()) {
			continue;
		}
		if (entry.recall === 'always') {
			selected.push(entry);
			continue;
		}
		// recall === 'relevant': match tags, title, or body tokens against prompt
		const haystack = tokenize(`${entry.title} ${entry.tags.join(' ')} ${entry.body}`);
		let hits = 0;
		for (const tok of promptTokens) {
			if (haystack.has(tok)) {
				hits++;
			}
		}
		if (hits >= 1) {
			selected.push(entry);
		}
	}

	if (selected.length === 0) {
		return { activeEntries: [] };
	}

	const blocks: string[] = [];
	const usedEntries: MemoryEntry[] = [];
	let usedChars = 0;

	for (const entry of selected) {
		const block = `- **${entry.title}** (${entry.scope}/${entry.category}): ${entry.body}`;
		if (usedChars + block.length > maxBudgetChars && blocks.length > 0) {
			break;
		}
		blocks.push(block);
		usedEntries.push(entry);
		usedChars += block.length + 1;
	}

	return {
		activeEntries: usedEntries,
		formattedContext: `### Local Cross-Session Memory\n${blocks.join('\n')}`,
	};
}

/**
 * KI-20 — 100% local, auditable Markdown cross-session memory store (`.tarot/memory/*.md` +
 * `~/.tarot/memory/*.md`, zero cloud, zero LLM API calls). Works over any local BYOA CLI.
 */
export class TarotMemoryService {
	getGlobalMemoryDir(): string {
		return path.join(os.homedir(), '.tarot', 'memory');
	}

	getWorkspaceMemoryDir(workspaceRoot: string): string {
		return path.join(workspaceRoot, '.tarot', 'memory');
	}

	async discover(workspaceRoot: string | undefined, trusted: boolean): Promise<MemoryEntry[]> {
		if (isTarotSafeModeActive()) {
			return [];
		}
		const byId = new Map<string, MemoryEntry>();
		for (const g of await this.readMemoryDir(this.getGlobalMemoryDir(), 'global')) {
			byId.set(g.id.toLowerCase(), g);
		}
		if (workspaceRoot && trusted) {
			for (const w of await this.readMemoryDir(this.getWorkspaceMemoryDir(workspaceRoot), 'workspace')) {
				byId.set(w.id.toLowerCase(), w);
			}
		}
		return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
	}

	private async readMemoryDir(dirPath: string, scope: MemoryScope): Promise<MemoryEntry[]> {
		let entries;
		try {
			entries = await fs.readdir(dirPath, { withFileTypes: true });
		} catch {
			return [];
		}
		const out: MemoryEntry[] = [];
		for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
			if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) {
				continue;
			}
			const fullPath = path.join(dirPath, entry.name);
			try {
				const raw = await fs.readFile(fullPath, 'utf8');
				const id = entry.name.slice(0, -3);
				out.push(parseMemoryMarkdown(raw, id, scope, fullPath));
			} catch {
				// Skip unreadable memory file
			}
		}
		return out;
	}

	async saveMemory(
		targetDir: string,
		noteText: string,
		options?: {
			readonly title?: string;
			readonly category?: MemoryCategory;
			readonly recall?: MemoryRecallMode;
			readonly tags?: readonly string[];
		},
	): Promise<{ readonly filePath: string; readonly id: string }> {
		const trimmed = noteText.trim();
		if (!trimmed) {
			throw new Error('Memory note cannot be empty.');
		}
		const title = (options?.title?.trim() || trimmed.split(/\r?\n/)[0].slice(0, 56));
		const id = slugifyMemory(title);
		await fs.mkdir(targetDir, { recursive: true });
		const filePath = path.join(targetDir, `${id}.md`);
		const markdown = formatMemoryMarkdown(title, trimmed, options);
		await fs.writeFile(filePath, markdown, 'utf8');
		return { filePath, id };
	}

	async deleteMemory(filePath: string): Promise<void> {
		await fs.rm(filePath, { force: true });
	}
}
