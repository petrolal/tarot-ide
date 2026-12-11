/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { AttachedContext } from '../agents/types';
import { getGlobalKiroDir, getWorkspaceKiroDir, isKiroInteropEnabled } from '../config/kiroInterop';
import { isTarotSafeModeActive } from '../permissions/safeMode';

export type SteeringScope = 'agentsMd' | 'global' | 'workspace' | 'external';
export type SteeringInclusion = 'always' | 'fileMatch' | 'auto' | 'manual';
export type ExternalRuleSource = 'claude' | 'cursor' | 'windsurf' | 'copilot' | 'kiro';
export type OutputStyleScope = 'builtIn' | 'global' | 'workspace';

export interface OutputStyleDocument {
	readonly id: string;
	readonly name: string;
	readonly description: string;
	readonly scope: OutputStyleScope;
	readonly fileName: string;
	readonly filePath?: string;
	/**
	 * When `true` (default, mirroring Claude Code's `keep-coding-instructions`), applies the
	 * response persona without overriding core coding, testing, and workspace safety rules.
	 */
	readonly keepCodingInstructions: boolean;
	readonly body: string;
}

export const BUILT_IN_OUTPUT_STYLES: readonly OutputStyleDocument[] = [
	{
		id: 'concise',
		name: 'Concise',
		description: 'Direct, terse answers focused on code, diffs, and short bullet points.',
		scope: 'builtIn',
		fileName: 'concise.md',
		keepCodingInstructions: true,
		body: 'Responda de forma extremamente direta e objetiva. Evite introduções longas, repetições ou explicações óbvias. Priorize código, diffs, comandos exatos e listas curtas.',
	},
	{
		id: 'teaching',
		name: 'Teaching',
		description: 'Step-by-step explanations of reasoning, trade-offs, and underlying concepts.',
		scope: 'builtIn',
		fileName: 'teaching.md',
		keepCodingInstructions: true,
		body: 'Explique o raciocínio, os trade-offs arquiteturais e os conceitos técnicos por trás de cada decisão passo a passo, usando exemplos claros para ajudar o desenvolvedor a dominar o tema.',
	},
	{
		id: 'strict-tdd',
		name: 'Strict TDD',
		description: 'Enforces explicit Red -> Green -> Refactor test-first discipline.',
		scope: 'builtIn',
		fileName: 'strict-tdd.md',
		keepCodingInstructions: true,
		body: 'Siga estritamente o ciclo TDD (Red → Green → Refactor): 1) escreva ou especifique primeiro o teste que falha reproduzindo o requisito/bug; 2) implemente o código mínimo para fazê-lo passar; 3) refatore mantendo toda a suíte verde e reporte os comandos executados.',
	},
];

/** Parses optional `keep-coding-instructions` / `keepCodingInstructions` flag from YAML frontmatter (defaults to `true`). */
export function parseKeepCodingInstructionsFlag(raw: string): boolean {
	const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!match) {
		return true;
	}
	const flagMatch = match[1].match(/^\s*(?:keep-coding-instructions|keepCodingInstructions)\s*:\s*(true|false)\s*$/im);
	if (!flagMatch) {
		return true;
	}
	return flagMatch[1].toLowerCase() !== 'false';
}

/**
 * Formats an active Output Style into a PT-BR prompt section (`AGENTS.md` §2e) that adjusts
 * response presentation without weakening core coding or safety rules when `keepCodingInstructions` is true.
 */
export function formatOutputStyleContext(style: OutputStyleDocument): string {
	const guard = style.keepCodingInstructions
		? 'Mantenha integralmente todas as instruções centrais de engenharia, segurança, testes e regras do workspace; aplique o estilo abaixo apenas à forma de estruturar e conduzir a resposta.'
		: 'Aplique integralmente a persona de resposta definida abaixo.';
	return [
		`### Estilo de Saída Ativo: ${style.name} (${style.id} · ${style.scope})`,
		guard,
		style.body.trim(),
	].join('\n');
}

export interface SteeringDocument {
	id: string;
	name?: string;
	fileName: string;
	filePath: string;
	scope: SteeringScope;
	externalSource?: ExternalRuleSource;
	inclusion: SteeringInclusion;
	fileMatchPattern?: string;
	description?: string;
	body: string;
	raw: string;
}

export interface DiscoverSteeringOptions {
	/** When false, never reads workspace or external rule files (Workspace Trust defense in depth). */
	readonly trusted?: boolean;
	/** Whether to include external ecosystem rules (`CLAUDE.md`, `.cursor/rules/*.mdc`, `.windsurfrules`, `.github/copilot-instructions.md`, `.github/instructions/*.instructions.md`). Defaults to `true`. */
	readonly includeExternal?: boolean;
	/** KI-03: Whether to include `.kiro/steering/` and `~/.kiro/steering/`. Defaults to `isKiroInteropEnabled()`. */
	readonly includeKiro?: boolean;
}

export interface AppliedSteeringDoc {
	doc: SteeringDocument;
	reason: string;
	label: string;
}

export interface ResolvedSteeringResult {
	applied: AppliedSteeringDoc[];
	formattedContext?: string;
}

const STOPWORDS = new Set([
	'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'where', 'what', 'which',
	'your', 'have', 'will', 'should', 'must', 'about', 'using', 'used', 'file', 'files', 'code',
	'para', 'com', 'que', 'uma', 'uns', 'das', 'dos', 'por', 'como', 'mais', 'quando', 'sobre',
	'este', 'esta', 'esse', 'essa', 'arquivo', 'arquivos', 'codigo', 'projeto', 'regras',
]);

export function parseSteeringFrontmatter(raw: string): {
	inclusion: SteeringInclusion;
	name?: string;
	fileMatchPattern?: string;
	description?: string;
	body: string;
} {
	const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!match) {
		return { inclusion: 'always', body: raw.trim() };
	}

	const yamlBlock = match[1];
	const body = match[2].trim();
	let inclusion: SteeringInclusion = 'always';
	let name: string | undefined;
	let fileMatchPattern: string | undefined;
	let description: string | undefined;

	const lines = yamlBlock.split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		if (!line || line.startsWith('#')) {
			continue;
		}
		const kv = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
		if (!kv) {
			continue;
		}
		const key = kv[1];
		const rawVal = kv[2].trim().replace(/^["']|["']$/g, '');

		if (key === 'inclusion') {
			if (rawVal === 'always' || rawVal === 'fileMatch' || rawVal === 'auto' || rawVal === 'manual') {
				inclusion = rawVal;
			}
		} else if (key === 'name' && rawVal.length > 0) {
			name = rawVal;
		} else if (key === 'fileMatchPattern') {
			if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
				const patterns = rawVal.slice(1, -1).split(',').map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
				if (patterns.length > 0) {
					fileMatchPattern = patterns.join(',');
				}
			} else if (rawVal.length > 0) {
				fileMatchPattern = rawVal;
			} else {
				// Support simple YAML array on subsequent indented lines
				const patterns: string[] = [];
				while (i + 1 < lines.length && /^\s*-\s+/.test(lines[i + 1])) {
					i++;
					patterns.push(lines[i].replace(/^\s*-\s+/, '').trim().replace(/^["']|["']$/g, ''));
				}
				if (patterns.length > 0) {
					fileMatchPattern = patterns.join(',');
				}
			}
		} else if (key === 'description' && rawVal.length > 0) {
			description = rawVal;
		}
	}

	return { inclusion, name, fileMatchPattern, description, body };
}

/**
 * Parses Cursor `.cursor/rules/*.mdc` frontmatter (`description`, `globs`, `alwaysApply`)
 * into Tarot's native `SteeringInclusion` model (M6.20).
 */
export function parseCursorMdcFrontmatter(raw: string): {
	inclusion: SteeringInclusion;
	name?: string;
	fileMatchPattern?: string;
	description?: string;
	body: string;
} {
	const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!match) {
		return { inclusion: 'always', body: raw.trim() };
	}

	const yamlBlock = match[1];
	const body = match[2].trim();
	let description: string | undefined;
	let name: string | undefined;
	let globs: string | undefined;
	let alwaysApply: boolean | undefined;

	const lines = yamlBlock.split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		if (!line || line.startsWith('#')) {
			continue;
		}
		const kv = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
		if (!kv) {
			continue;
		}
		const key = kv[1];
		const rawVal = kv[2].trim().replace(/^["']|["']$/g, '');

		if (key === 'description' && rawVal.length > 0) {
			description = rawVal;
		} else if (key === 'name' && rawVal.length > 0) {
			name = rawVal;
		} else if (key === 'alwaysApply') {
			if (rawVal.toLowerCase() === 'true') {
				alwaysApply = true;
			} else if (rawVal.toLowerCase() === 'false') {
				alwaysApply = false;
			}
		} else if (key === 'globs') {
			if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
				const patterns = rawVal.slice(1, -1).split(',').map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
				if (patterns.length > 0) {
					globs = patterns.join(',');
				}
			} else if (rawVal.length > 0) {
				globs = rawVal;
			} else {
				const patterns: string[] = [];
				while (i + 1 < lines.length && /^\s*-\s+/.test(lines[i + 1])) {
					i++;
					patterns.push(lines[i].replace(/^\s*-\s+/, '').trim().replace(/^["']|["']$/g, ''));
				}
				if (patterns.length > 0) {
					globs = patterns.join(',');
				}
			}
		}
	}

	let inclusion: SteeringInclusion;
	if (alwaysApply === true) {
		inclusion = 'always';
	} else if (globs) {
		inclusion = 'fileMatch';
	} else if (description) {
		inclusion = 'auto';
	} else {
		inclusion = 'always';
	}

	return {
		inclusion,
		name,
		fileMatchPattern: globs,
		description,
		body,
	};
}

function splitYamlFrontmatter(raw: string): { yamlBlock: string; body: string } | undefined {
	const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!match) {
		return undefined;
	}
	return { yamlBlock: match[1], body: match[2].trim() };
}

/**
 * Parses GitHub Copilot `.github/instructions/*.instructions.md` frontmatter
 * (`applyTo`, `description`, `name`) into Tarot's native `SteeringInclusion` model.
 */
export function parseCopilotInstructionsFrontmatter(raw: string): {
	inclusion: SteeringInclusion;
	name?: string;
	fileMatchPattern?: string;
	description?: string;
	body: string;
} {
	const split = splitYamlFrontmatter(raw);
	if (!split) {
		return { inclusion: 'always', body: raw.trim() };
	}

	const { yamlBlock, body } = split;
	let description: string | undefined;
	let name: string | undefined;
	let applyTo: string | undefined;

	const lines = yamlBlock.split(/\r?\n/);
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		if (!line || line.startsWith('#')) {
			continue;
		}
		const kv = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
		if (!kv) {
			continue;
		}
		const key = kv[1];
		const rawVal = kv[2].trim().replace(/^["']|["']$/g, '');

		if (key === 'description' && rawVal.length > 0) {
			description = rawVal;
		} else if (key === 'name' && rawVal.length > 0) {
			name = rawVal;
		} else if (key === 'applyTo') {
			if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
				const patterns = rawVal.slice(1, -1).split(',').map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
				if (patterns.length > 0) {
					applyTo = patterns.join(',');
				}
			} else if (rawVal.length > 0) {
				applyTo = rawVal;
			} else {
				const patterns: string[] = [];
				while (i + 1 < lines.length && /^\s*-\s+/.test(lines[i + 1])) {
					i++;
					patterns.push(lines[i].replace(/^\s*-\s+/, '').trim().replace(/^["']|["']$/g, ''));
				}
				if (patterns.length > 0) {
					applyTo = patterns.join(',');
				}
			}
		}
	}

	let inclusion: SteeringInclusion;
	let fileMatchPattern: string | undefined;
	if (applyTo === '**' || applyTo === '*') {
		inclusion = 'always';
	} else if (applyTo) {
		inclusion = 'fileMatch';
		fileMatchPattern = applyTo;
	} else if (description) {
		inclusion = 'auto';
	} else {
		inclusion = 'always';
	}

	return {
		inclusion,
		name,
		fileMatchPattern,
		description,
		body,
	};
}

/**
 * Expands live `#[[file:<relativePath>]]` references inside a steering document body (M3.8b),
 * strictly confined within `workspaceRoot` to prevent path traversal outside the repository.
 */
export async function expandLiveFileReferences(body: string, workspaceRoot?: string): Promise<string> {
	if (!workspaceRoot || !body.includes('#[[file:')) {
		return body;
	}
	const rootAbs = path.resolve(workspaceRoot);
	const rootReal = await fs.realpath(rootAbs).catch(() => rootAbs);
	const regex = /#\[\[file:([^\]\n]+)\]\]/g;
	const matches = [...body.matchAll(regex)];
	if (matches.length === 0) {
		return body;
	}
	let result = body;
	for (const m of matches) {
		const rel = m[1].trim();
		const target = path.resolve(rootAbs, rel);
		if (target !== rootAbs && !target.startsWith(rootAbs + path.sep)) {
			continue;
		}
		try {
			const targetReal = await fs.realpath(target);
			if (targetReal !== rootReal && !targetReal.startsWith(rootReal + path.sep)) {
				continue;
			}
			const content = (await fs.readFile(targetReal, 'utf8')).slice(0, 12_000);
			const replacement = `\n\`\`\`\n// ${rel}\n${content}\n\`\`\`\n`;
			result = result.replace(m[0], () => replacement);
		} catch {
			// Leave reference intact if file does not exist
		}
	}
	return result;
}

function globToRegExp(glob: string): RegExp {
	const normalized = glob.trim().replace(/\\/g, '/');
	let regex = '^';
	let i = 0;
	while (i < normalized.length) {
		const ch = normalized[i];
		if (ch === '*') {
			if (normalized[i + 1] === '*') {
				if (normalized[i + 2] === '/') {
					regex += '(?:.*/)?';
					i += 3;
					continue;
				}
				regex += '.*';
				i += 2;
				continue;
			}
			regex += '[^/]*';
			i++;
			continue;
		}
		if (ch === '?') {
			regex += '[^/]';
			i++;
			continue;
		}
		if (ch === '{') {
			const closeIdx = normalized.indexOf('}', i);
			if (closeIdx > i) {
				const group = normalized
					.slice(i + 1, closeIdx)
					.split(',')
					.map(part => part.replace(/[.+^$|()[\]\\]/g, '\\$&'))
					.join('|');
				regex += `(?:${group})`;
				i = closeIdx + 1;
				continue;
			}
		}
		regex += ch.replace(/[.+^$|()[\]\\]/g, '\\$&');
		i++;
	}
	regex += '$';
	return new RegExp(regex, 'i');
}

export function matchesGlobPattern(filePath: string, patternSpec: string): boolean {
	const normalizedFile = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
	const patterns = patternSpec.split(',').map(p => p.trim()).filter(Boolean);
	for (const pattern of patterns) {
		const re = globToRegExp(pattern);
		if (re.test(normalizedFile)) {
			return true;
		}
		// Also match basename if pattern has no slash (e.g., "*.ts")
		if (!pattern.includes('/') && re.test(path.posix.basename(normalizedFile))) {
			return true;
		}
	}
	return false;
}

function tokenize(text: string): Set<string> {
	const tokens = text
		.toLowerCase()
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.replace(/[^a-z0-9_-]+/g, ' ')
		.split(/\s+/)
		.filter(t => t.length >= 3 && !STOPWORDS.has(t));
	return new Set(tokens);
}

/**
 * Sanitizes a sub-agent profile name into a safe file stem for
 * `.tarot/steering/subagents/<profile>.md` (M6.29). Strips path separators, traversal segments,
 * and unsafe characters so the resolved file can never escape the subagents memory directory.
 */
export function sanitizeSubagentProfileSlug(profile: string): string {
	return profile
		.trim()
		.toLowerCase()
		.replace(/[\\/]+/g, '-')
		.replace(/[^a-z0-9_-]+/g, '-')
		.replace(/-+/g, '-')
		.replace(/^-+|-+$/g, '');
}

const MAX_SUBAGENT_MEMORY_ENTRIES = 40;
const MAX_SUBAGENT_MEMORY_NOTE_CHARS = 500;

export class TarotSteeringService {
	getGlobalSteeringDir(): string {
		return path.join(os.homedir(), '.tarot', 'steering');
	}

	getGlobalKiroSteeringDir(): string {
		return path.join(getGlobalKiroDir(), 'steering');
	}

	getWorkspaceSteeringDir(workspaceRoot: string): string {
		return path.join(workspaceRoot, '.tarot', 'steering');
	}

	getWorkspaceKiroSteeringDir(workspaceRoot: string): string {
		return path.join(getWorkspaceKiroDir(workspaceRoot), 'steering');
	}

	/** Directory holding per-sub-agent persistent Steering memory files (`.tarot/steering/subagents/`). */
	getSubagentMemoryDir(workspaceRoot: string): string {
		return path.join(this.getWorkspaceSteeringDir(workspaceRoot), 'subagents');
	}

	/**
	 * Resolves `.tarot/steering/subagents/<profile>.md` with strict path confinement.
	 * Returns `undefined` when `profile` sanitizes to empty or escapes the target directory.
	 */
	getSubagentMemoryPath(workspaceRoot: string, profile: string): string | undefined {
		const slug = sanitizeSubagentProfileSlug(profile);
		if (!slug) {
			return undefined;
		}
		const dir = path.resolve(this.getSubagentMemoryDir(workspaceRoot));
		const target = path.resolve(dir, `${slug}.md`);
		if (!target.startsWith(dir + path.sep)) {
			return undefined;
		}
		return target;
	}

	/**
	 * Loads a single sub-agent profile's persistent memory from `.tarot/steering/subagents/<profile>.md`
	 * using the exact same `parseSteeringFrontmatter` + `expandLiveFileReferences` pipeline as normal
	 * Steering documents (M6.29). Never loaded by `discover()` / `resolveForTurn()`, so a profile's
	 * memory cannot leak into regular sessions or other sub-agent profiles.
	 */
	async loadSubagentMemory(
		workspaceRoot: string | undefined,
		profile: string,
		trusted: boolean,
	): Promise<SteeringDocument | undefined> {
		if (isTarotSafeModeActive() || !workspaceRoot || !trusted) {
			return undefined;
		}
		const filePath = this.getSubagentMemoryPath(workspaceRoot, profile);
		if (!filePath) {
			return undefined;
		}
		try {
			const raw = await fs.readFile(filePath, 'utf8');
			if (!raw.trim()) {
				return undefined;
			}
			const parsed = parseSteeringFrontmatter(raw);
			const expandedBody = await expandLiveFileReferences(parsed.body, workspaceRoot);
			const slug = sanitizeSubagentProfileSlug(profile);
			return {
				id: `subagent:${slug}`,
				name: parsed.name ?? `subagent-memory-${slug}`,
				fileName: `subagents/${slug}.md`,
				filePath,
				scope: 'workspace',
				inclusion: 'manual',
				fileMatchPattern: parsed.fileMatchPattern,
				description: parsed.description ?? `Memória persistente do sub-agente ${profile}`,
				body: expandedBody,
				raw,
			};
		} catch {
			return undefined;
		}
	}

	/**
	 * Persists new learning/decision notes to `.tarot/steering/subagents/<profile>.md` in valid
	 * Steering Markdown format (PT-BR template per AGENTS.md §2e), deduplicating existing notes
	 * and respecting Workspace Trust (`trusted === true` required).
	 */
	async updateSubagentMemory(
		workspaceRoot: string | undefined,
		profile: string,
		notes: readonly string[],
		trusted: boolean,
		options?: { readonly maxEntries?: number; readonly now?: () => Date },
	): Promise<string | undefined> {
		if (isTarotSafeModeActive() || !workspaceRoot || !trusted) {
			return undefined;
		}
		const cleanedNotes = notes
			.map(n => n.replace(/[\r\n]+/g, ' ').trim().slice(0, MAX_SUBAGENT_MEMORY_NOTE_CHARS))
			.filter(Boolean);
		if (cleanedNotes.length === 0) {
			return undefined;
		}
		const filePath = this.getSubagentMemoryPath(workspaceRoot, profile);
		if (!filePath) {
			return undefined;
		}
		const slug = sanitizeSubagentProfileSlug(profile);
		const safeLabel = profile.replace(/[\r\n]+/g, ' ').trim() || slug;
		const maxEntries = Math.max(1, options?.maxEntries ?? MAX_SUBAGENT_MEMORY_ENTRIES);
		const stamp = (options?.now ? options.now() : new Date()).toISOString().slice(0, 10);

		let existingRaw = '';
		try {
			existingRaw = await fs.readFile(filePath, 'utf8');
		} catch {
			// File does not exist yet
		}

		let headerLines: string[] = [];
		const bulletLines: string[] = [];
		const seenNormalized = new Set<string>();

		const normalizeForDedupe = (line: string): string =>
			line.replace(/^-\s*(?:\[\d{4}-\d{2}-\d{2}\]\s*)?/, '').trim().toLowerCase();

		if (existingRaw.trim()) {
			const parsed = parseSteeringFrontmatter(existingRaw);
			for (const line of parsed.body.split(/\r?\n/)) {
				const trimmed = line.trim();
				if (/^-\s+/.test(trimmed)) {
					const norm = normalizeForDedupe(trimmed);
					if (norm && !seenNormalized.has(norm)) {
						seenNormalized.add(norm);
						bulletLines.push(trimmed);
					}
				} else if (trimmed.length > 0) {
					headerLines.push(line);
				}
			}
		}

		if (headerLines.length === 0) {
			headerLines = [`# Memória do Sub-Agente — ${safeLabel}`];
		}

		let added = 0;
		for (const note of cleanedNotes) {
			const norm = normalizeForDedupe(note);
			if (!norm || seenNormalized.has(norm)) {
				continue;
			}
			seenNormalized.add(norm);
			bulletLines.push(`- [${stamp}] ${note}`);
			added++;
		}

		if (added === 0 && existingRaw.trim()) {
			return filePath;
		}

		const boundedBullets = bulletLines.slice(-maxEntries);
		const safeYamlDesc = JSON.stringify(`Memória persistente exclusiva do sub-agente ${safeLabel}`);
		const content = [
			'---',
			'inclusion: manual',
			`name: subagent-memory-${slug}`,
			`description: ${safeYamlDesc}`,
			'---',
			'',
			...headerLines,
			'',
			...boundedBullets,
			'',
		].join('\n');

		await fs.mkdir(path.dirname(filePath), { recursive: true });
		await fs.writeFile(filePath, content, 'utf8');
		return filePath;
	}

	/** Lists profile slugs currently stored under `.tarot/steering/subagents/`. */
	async listSubagentMemoryProfiles(workspaceRoot: string | undefined, trusted: boolean): Promise<string[]> {
		if (isTarotSafeModeActive() || !workspaceRoot || !trusted) {
			return [];
		}
		try {
			const entries = await fs.readdir(this.getSubagentMemoryDir(workspaceRoot), { withFileTypes: true });
			return entries
				.filter(e => e.isFile() && e.name.endsWith('.md'))
				.map(e => e.name.replace(/\.md$/i, ''))
				.sort((a, b) => a.localeCompare(b));
		} catch {
			return [];
		}
	}

	/** Global Output Styles directory (`~/.tarot/steering/output-styles/`). */
	getGlobalOutputStylesDir(): string {
		return path.join(this.getGlobalSteeringDir(), 'output-styles');
	}

	/** Workspace Output Styles directory (`.tarot/steering/output-styles/`). */
	getWorkspaceOutputStylesDir(workspaceRoot: string): string {
		return path.join(this.getWorkspaceSteeringDir(workspaceRoot), 'output-styles');
	}

	/**
	 * Discovers reusable Output Styles (`M6.32`) using the same parsing & precedence pipeline as
	 * Steering documents: **workspace** (`.tarot/steering/output-styles/*.md`, gated on `trusted`)
	 * > **global** (`~/.tarot/steering/output-styles/*.md`) > **builtIn** (`concise`, `teaching`,
	 * `strict-tdd`). Never injected by `discover()` / `resolveForTurn()` unless selected on the session.
	 */
	async discoverOutputStyles(workspaceRoot?: string, trusted = false): Promise<OutputStyleDocument[]> {
		const byId = new Map<string, OutputStyleDocument>();
		for (const builtIn of BUILT_IN_OUTPUT_STYLES) {
			byId.set(builtIn.id.toLowerCase(), builtIn);
		}

		const readDir = async (dirPath: string, scope: 'global' | 'workspace') => {
			let entries;
			try {
				entries = await fs.readdir(dirPath, { withFileTypes: true });
			} catch {
				return;
			}
			const mdFiles = entries
				.filter(e => e.isFile() && e.name.endsWith('.md'))
				.sort((a, b) => a.name.localeCompare(b.name));
			for (const entry of mdFiles) {
				const fullPath = path.join(dirPath, entry.name);
				try {
					const raw = await fs.readFile(fullPath, 'utf8');
					const parsed = parseSteeringFrontmatter(raw);
					if (!parsed.body.trim()) {
						continue;
					}
					const id = entry.name.replace(/\.md$/i, '').trim();
					if (!id) {
						continue;
					}
					byId.set(id.toLowerCase(), {
						id,
						name: parsed.name ?? id,
						description: parsed.description ?? `Output style (${scope})`,
						scope,
						fileName: `output-styles/${entry.name}`,
						filePath: fullPath,
						keepCodingInstructions: parseKeepCodingInstructionsFlag(raw),
						body: parsed.body,
					});
				} catch {
					// Skip unreadable output style file
				}
			}
		};

		if (!isTarotSafeModeActive()) {
			await readDir(this.getGlobalOutputStylesDir(), 'global');
			if (workspaceRoot && trusted) {
				await readDir(this.getWorkspaceOutputStylesDir(workspaceRoot), 'workspace');
			}
		}

		return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
	}

	/**
	 * Resolves a single Output Style by ID or display name, expanding `#[[file:...]]` references
	 * strictly inside `workspaceRoot` when `trusted === true` (M6.32).
	 */
	async resolveOutputStyle(
		styleId: string | undefined,
		workspaceRoot?: string,
		trusted = false,
	): Promise<OutputStyleDocument | undefined> {
		const query = styleId?.trim().toLowerCase();
		if (!query) {
			return undefined;
		}
		const all = await this.discoverOutputStyles(workspaceRoot, trusted);
		const matched = all.find(s => s.id.toLowerCase() === query || s.name.toLowerCase() === query);
		if (!matched) {
			return undefined;
		}
		const expandedBody = await expandLiveFileReferences(matched.body, trusted ? workspaceRoot : undefined);
		return expandedBody === matched.body ? matched : { ...matched, body: expandedBody };
	}

	async discover(workspaceRoot?: string, options?: DiscoverSteeringOptions): Promise<SteeringDocument[]> {
		if (isTarotSafeModeActive()) {
			return [];
		}
		const docs: SteeringDocument[] = [];
		const isTrusted = options?.trusted === true;
		const includeExternal = options?.includeExternal ?? isKiroInteropEnabled();
		const includeKiro = options?.includeKiro ?? isKiroInteropEnabled();

		// 1. Root & nested AGENTS.md (Kiro & cross-agent standard; M3.8b adds subdirectory support)
		if (workspaceRoot && isTrusted) {
			const nestedAgents = await this.discoverAgentsMdFiles(workspaceRoot);
			docs.push(...nestedAgents);
		}

		// 2. Global ~/.tarot/steering/*.md (precedence over ~/.kiro/steering/*.md)
		const globalDocs = await this.readSteeringDirectory(this.getGlobalSteeringDir(), 'global');
		docs.push(...globalDocs);
		if (includeKiro) {
			const seenGlobalIds = new Set(globalDocs.map(d => d.id.toLowerCase()));
			const kiroGlobalDocs = await this.readSteeringDirectory(this.getGlobalKiroSteeringDir(), 'global');
			for (const doc of kiroGlobalDocs) {
				if (!seenGlobalIds.has(doc.id.toLowerCase())) {
					docs.push(doc);
				}
			}
		}

		// 3. Workspace .tarot/steering/*.md (precedence over .kiro/steering/*.md)
		if (workspaceRoot && isTrusted) {
			const workspaceDocs = await this.readSteeringDirectory(this.getWorkspaceSteeringDir(workspaceRoot), 'workspace');
			docs.push(...workspaceDocs);
			if (includeKiro) {
				const seenWsIds = new Set(workspaceDocs.map(d => d.id.toLowerCase()));
				const kiroWsDocs = await this.readSteeringDirectory(this.getWorkspaceKiroSteeringDir(workspaceRoot), 'workspace');
				for (const doc of kiroWsDocs) {
					if (!seenWsIds.has(doc.id.toLowerCase())) {
						docs.push(doc);
					}
				}
			}
		}

		// 4. External ecosystem rules (M6.20) — lowest precedence, deduplicated against native docs
		if (workspaceRoot && isTrusted && includeExternal) {
			const seenBodies = new Set(docs.map(d => d.body.trim()).filter(Boolean));
			const seenPaths = new Set(docs.map(d => path.resolve(d.filePath)));
			const externalDocs = await this.discoverExternalRules(workspaceRoot);
			for (const ext of externalDocs) {
				const resolved = path.resolve(ext.filePath);
				const normBody = ext.body.trim();
				if (seenPaths.has(resolved) || (normBody.length > 0 && seenBodies.has(normBody))) {
					continue;
				}
				seenPaths.add(resolved);
				if (normBody.length > 0) {
					seenBodies.add(normBody);
				}
				docs.push(ext);
			}
		}

		return docs;
	}

	/**
	 * Discovers external rules from other AI IDE ecosystems (`CLAUDE.md`, `.cursorrules`,
	 * `.cursor/rules/*.mdc`, `.windsurfrules`, `.github/copilot-instructions.md`,
	 * `.github/instructions/*.instructions.md`) (M6.20).
	 */
	async discoverExternalRules(workspaceRoot: string): Promise<SteeringDocument[]> {
		const found: SteeringDocument[] = [];

		const singleFiles: ReadonlyArray<{ relPath: string; id: string; source: ExternalRuleSource; desc: string }> = [
			{ relPath: 'CLAUDE.md', id: 'external-claude', source: 'claude', desc: 'Claude Code workspace instructions (CLAUDE.md)' },
			{ relPath: '.cursorrules', id: 'external-cursorrules', source: 'cursor', desc: 'Cursor legacy rules (.cursorrules)' },
			{ relPath: '.windsurfrules', id: 'external-windsurfrules', source: 'windsurf', desc: 'Windsurf workspace rules (.windsurfrules)' },
			{ relPath: path.join('.github', 'copilot-instructions.md'), id: 'external-copilot', source: 'copilot', desc: 'GitHub Copilot workspace instructions' },
		];

		for (const item of singleFiles) {
			const fullPath = path.join(workspaceRoot, item.relPath);
			try {
				const raw = await fs.readFile(fullPath, 'utf8');
				if (raw.trim().length === 0) {
					continue;
				}
				const parsed = parseSteeringFrontmatter(raw);
				found.push({
					id: item.id,
					name: parsed.name ?? item.id,
					fileName: item.relPath.replace(/\\/g, '/'),
					filePath: fullPath,
					scope: 'external',
					externalSource: item.source,
					inclusion: parsed.inclusion,
					fileMatchPattern: parsed.fileMatchPattern,
					description: parsed.description ?? item.desc,
					body: parsed.body,
					raw,
				});
			} catch {
				// File does not exist
			}
		}

		// `.cursor/rules/*.mdc` (and `*.md`)
		const cursorRulesDir = path.join(workspaceRoot, '.cursor', 'rules');
		try {
			const entries = await fs.readdir(cursorRulesDir, { withFileTypes: true });
			const ruleFiles = entries
				.filter(e => e.isFile() && /\.(?:mdc|md)$/i.test(e.name))
				.sort((a, b) => a.name.localeCompare(b.name));

			for (const entry of ruleFiles) {
				const fullPath = path.join(cursorRulesDir, entry.name);
				try {
					const raw = await fs.readFile(fullPath, 'utf8');
					if (raw.trim().length === 0) {
						continue;
					}
					const parsed = parseCursorMdcFrontmatter(raw);
					const base = entry.name.replace(/\.(?:mdc|md)$/i, '');
					found.push({
						id: `cursor-${base}`,
						name: parsed.name ?? base,
						fileName: `.cursor/rules/${entry.name}`,
						filePath: fullPath,
						scope: 'external',
						externalSource: 'cursor',
						inclusion: parsed.inclusion,
						fileMatchPattern: parsed.fileMatchPattern,
						description: parsed.description ?? `Cursor rule (${entry.name})`,
						body: parsed.body,
						raw,
					});
				} catch {
					// Skip unreadable rule file
				}
			}
		} catch {
			// `.cursor/rules` does not exist
		}

		// `.github/instructions/*.instructions.md` (GitHub Copilot scoped instructions)
		const copilotInstructionsDir = path.join(workspaceRoot, '.github', 'instructions');
		try {
			const entries = await fs.readdir(copilotInstructionsDir, { withFileTypes: true });
			const instructionFiles = entries
				.filter(e => e.isFile() && /\.instructions\.md$/i.test(e.name))
				.sort((a, b) => a.name.localeCompare(b.name));

			for (const entry of instructionFiles) {
				const fullPath = path.join(copilotInstructionsDir, entry.name);
				try {
					const raw = await fs.readFile(fullPath, 'utf8');
					if (raw.trim().length === 0) {
						continue;
					}
					const parsed = parseCopilotInstructionsFrontmatter(raw);
					const base = entry.name.replace(/\.instructions\.md$/i, '');
					found.push({
						id: `copilot-${base}`,
						name: parsed.name ?? base,
						fileName: `.github/instructions/${entry.name}`,
						filePath: fullPath,
						scope: 'external',
						externalSource: 'copilot',
						inclusion: parsed.inclusion,
						fileMatchPattern: parsed.fileMatchPattern,
						description: parsed.description ?? `Copilot instructions (${entry.name})`,
						body: parsed.body,
						raw,
					});
				} catch {
					// Skip unreadable instruction file
				}
			}
		} catch {
			// `.github/instructions` does not exist
		}

		// KI-03: `.kiro/steering/*.md` (exposed here so `importExternalRulesToSteering` can also import Kiro steering;
		// `discover()` deduplicates by `seenPaths` so docs already loaded in Step 3 are never duplicated).
		if (isKiroInteropEnabled()) {
			const kiroSteeringDir = this.getWorkspaceKiroSteeringDir(workspaceRoot);
			const kiroDocs = await this.readSteeringDirectory(kiroSteeringDir, 'workspace');
			for (const doc of kiroDocs) {
				found.push({
					...doc,
					id: `external-${doc.id}`,
					fileName: `.kiro/steering/${doc.fileName}`,
					scope: 'external',
					externalSource: 'kiro',
				});
			}
		}

		return found;
	}

	/**
	 * Imports discovered external rule files into `.tarot/steering/` with normalized Tarot
	 * YAML frontmatter (M6.20 one-click import).
	 */
	async importExternalRulesToSteering(workspaceRoot: string): Promise<string[]> {
		const externalDocs = await this.discoverExternalRules(workspaceRoot);
		if (externalDocs.length === 0) {
			return [];
		}
		const targetDir = this.getWorkspaceSteeringDir(workspaceRoot);
		await fs.mkdir(targetDir, { recursive: true });

		const imported: string[] = [];
		for (const doc of externalDocs) {
			const slug = doc.id.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'external-rule';
			const targetPath = path.join(targetDir, `imported-${slug}.md`);
			const sanitizeYamlScalar = (value: string): string => JSON.stringify(value.replace(/[\r\n]+/g, ' ').trim());
			const fmLines: string[] = [
				'---',
				`inclusion: ${doc.inclusion}`,
			];
			if (doc.name) {
				fmLines.push(`name: ${sanitizeYamlScalar(doc.name)}`);
			}
			if (doc.fileMatchPattern) {
				fmLines.push(`fileMatchPattern: ${sanitizeYamlScalar(doc.fileMatchPattern)}`);
			}
			if (doc.description) {
				fmLines.push(`description: ${sanitizeYamlScalar(doc.description)}`);
			}
			fmLines.push('---', '', `<!-- Imported from ${doc.fileName} -->`, '', doc.body, '');
			await fs.writeFile(targetPath, fmLines.join('\n'), 'utf8');
			imported.push(targetPath);
		}
		return imported;
	}

	private async discoverAgentsMdFiles(workspaceRoot: string, maxDepth = 3): Promise<SteeringDocument[]> {
		const SKIP_DIRS = new Set(['.git', 'node_modules', '.tarot', 'out', 'dist', '.build']);
		const found: SteeringDocument[] = [];
		const walk = async (dir: string, depth: number) => {
			let entries;
			try {
				entries = await fs.readdir(dir, { withFileTypes: true });
			} catch {
				return;
			}
			for (const entry of entries) {
				if (entry.isFile() && entry.name === 'AGENTS.md') {
					const fullPath = path.join(dir, entry.name);
					try {
						const raw = await fs.readFile(fullPath, 'utf8');
						if (raw.trim().length === 0) {
							continue;
						}
						const parsed = parseSteeringFrontmatter(raw);
						const relDir = path.relative(workspaceRoot, dir).replace(/\\/g, '/');
						const isRoot = relDir === '' || relDir === '.';
						found.push({
							id: isRoot ? 'AGENTS' : `${relDir}/AGENTS`,
							name: parsed.name,
							fileName: isRoot ? 'AGENTS.md' : `${relDir}/AGENTS.md`,
							filePath: fullPath,
							scope: 'agentsMd',
							inclusion: isRoot ? 'always' : 'fileMatch',
							fileMatchPattern: isRoot ? undefined : `${relDir}/**`,
							description: parsed.description ?? (isRoot ? 'Repository root agent instructions' : `Directory instructions for ${relDir}`),
							body: parsed.body,
							raw,
						});
					} catch {
						// Skip unreadable AGENTS.md
					}
				} else if (entry.isDirectory() && depth < maxDepth && !SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) {
					await walk(path.join(dir, entry.name), depth + 1);
				}
			}
		};
		await walk(workspaceRoot, 0);
		return found;
	}

	private async readSteeringDirectory(dirPath: string, scope: 'global' | 'workspace'): Promise<SteeringDocument[]> {
		try {
			const entries = await fs.readdir(dirPath, { withFileTypes: true });
			const mdFiles = entries
				.filter(e => e.isFile() && e.name.endsWith('.md'))
				.sort((a, b) => a.name.localeCompare(b.name));

			const results: SteeringDocument[] = [];
			for (const entry of mdFiles) {
				const fullPath = path.join(dirPath, entry.name);
				try {
					const raw = await fs.readFile(fullPath, 'utf8');
					const parsed = parseSteeringFrontmatter(raw);
					results.push({
						id: entry.name.replace(/\.md$/i, ''),
						name: parsed.name,
						fileName: entry.name,
						filePath: fullPath,
						scope,
						inclusion: parsed.inclusion,
						fileMatchPattern: parsed.fileMatchPattern,
						description: parsed.description,
						body: parsed.body,
						raw,
					});
				} catch {
					// Skip unreadable file
				}
			}
			return results;
		} catch {
			return [];
		}
	}

	async resolveForTurn(params: {
		workspaceRoot?: string;
		prompt: string;
		activeFiles: string[];
		attachments: AttachedContext[];
		trusted?: boolean;
	}): Promise<ResolvedSteeringResult> {
		const docs = await this.discover(params.workspaceRoot, { trusted: params.trusted });
		if (docs.length === 0) {
			return { applied: [] };
		}

		const relativeFiles = params.activeFiles.map(f =>
			params.workspaceRoot && f.startsWith(params.workspaceRoot)
				? path.relative(params.workspaceRoot, f).replace(/\\/g, '/')
				: f.replace(/\\/g, '/')
		);

		const promptTokens = tokenize(params.prompt);
		const promptLower = params.prompt.toLowerCase();
		const attachedSteeringPaths = new Set(
			params.attachments
				.filter(a => a.kind === 'steering' && a.path)
				.map(a => a.path!)
		);

		const applied: AppliedSteeringDoc[] = [];

		for (const doc of docs) {
			if (!doc.body) {
				continue;
			}

			// Avoid duplicating a file already explicitly attached via #Steering
			if (attachedSteeringPaths.has(doc.filePath)) {
				applied.push({
					doc,
					reason: 'manual (#Steering)',
					label: `${doc.fileName} (manual)`,
				});
				continue;
			}

			switch (doc.inclusion) {
				case 'always': {
					applied.push({
						doc,
						reason: doc.scope === 'agentsMd' ? 'root AGENTS.md' : 'always',
						label: `${doc.fileName} (always)`,
					});
					break;
				}

				case 'fileMatch': {
					if (doc.fileMatchPattern && relativeFiles.some(f => matchesGlobPattern(f, doc.fileMatchPattern!))) {
						applied.push({
							doc,
							reason: `fileMatch: ${doc.fileMatchPattern}`,
							label: `${doc.fileName} (fileMatch)`,
						});
					}
					break;
				}

				case 'auto': {
					// M3.8b: `auto` steering requires `name` + `description` to auto-match on prompt
					// tokens (explicit `/id` or `#id` still works).
					const escapedId = doc.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
					const explicitRef = new RegExp(`(?:^|\\s)[#/]${escapedId}(?:\\b|$)`, 'i').test(params.prompt)
						|| promptLower.includes(`#${doc.id.toLowerCase()}`);
					let overlap = 0;
					let descTokensSize = 0;
					if (doc.name && doc.description) {
						const descTokens = tokenize(`${doc.id} ${doc.name} ${doc.description}`);
						descTokensSize = descTokens.size;
						for (const token of descTokens) {
							if (promptTokens.has(token)) {
								overlap++;
							}
						}
					}
					if (explicitRef || (doc.name && doc.description && (overlap >= 2 || (descTokensSize <= 2 && overlap >= 1)))) {
						applied.push({
							doc,
							reason: 'auto (relevante ao prompt)',
							label: `${doc.fileName} (auto)`,
						});
					}
					break;
				}

				case 'manual': {
					const escapedId = doc.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
					const refPattern = new RegExp(`(?:^|\\s)[#/]${escapedId}(?:\\b|$)`, 'i');
					if (refPattern.test(params.prompt)) {
						applied.push({
							doc,
							reason: `manual (/${doc.id})`,
							label: `${doc.fileName} (manual)`,
						});
					}
					break;
				}
			}
		}

		// Only serialize docs that aren't already injected verbatim via attached #Steering
		const blocks: string[] = [];
		for (const item of applied) {
			if (attachedSteeringPaths.has(item.doc.filePath)) {
				continue;
			}
			const expandedBody = await expandLiveFileReferences(item.doc.body, params.trusted ? params.workspaceRoot : undefined);
			blocks.push(`### ${item.doc.fileName} [${item.doc.scope} · ${item.reason}]\n${expandedBody}`);
		}

		return {
			applied,
			formattedContext: blocks.length > 0 ? blocks.join('\n\n') : undefined,
		};
	}

	async ensureFoundationalTemplates(workspaceRoot: string): Promise<string[]> {
		const dir = this.getWorkspaceSteeringDir(workspaceRoot);
		await fs.mkdir(dir, { recursive: true });

		const projectName = path.basename(workspaceRoot);
		const templates: Array<{ fileName: string; content: string }> = [
			{
				fileName: 'product.md',
				content:
					`---\ninclusion: always\ndescription: Visão de produto, público-alvo e objetivos de negócio de ${projectName}\n---\n\n` +
					`# Product Overview — ${projectName}\n\n` +
					`## Propósito\nDescreva o problema que este projeto resolve e o valor entregue aos usuários.\n\n` +
					`## Casos de Uso Principais\n- ...\n\n` +
					`## Princípios de UX & Qualidade\n- ...\n`,
			},
			{
				fileName: 'tech.md',
				content:
					`---\ninclusion: always\ndescription: Stack tecnológica, frameworks, ferramentas de build, testes e restrições técnicas\n---\n\n` +
					`# Technology Stack — ${projectName}\n\n` +
					`## Linguagens & Frameworks\n- ...\n\n` +
					`## Comandos Principais\n- Build: ...\n- Testes: ...\n- Lint / Typecheck: ...\n\n` +
					`## Regras Técnicas Obrigatórias\n- ...\n`,
			},
			{
				fileName: 'structure.md',
				content:
					`---\ninclusion: always\ndescription: Organização de pastas, módulos, convenções de nomeação e arquitetura\n---\n\n` +
					`# Project Structure — ${projectName}\n\n` +
					`## Layout de Diretórios\n- ...\n\n` +
					`## Convenções de Código & Imports\n- ...\n`,
			},
		];

		const created: string[] = [];
		for (const tpl of templates) {
			const fullPath = path.join(dir, tpl.fileName);
			try {
				await fs.access(fullPath);
			} catch {
				await fs.writeFile(fullPath, tpl.content, 'utf8');
				created.push(fullPath);
			}
		}
		return created;
	}

	buildGenerateSteeringPrompt(workspaceRoot: string): string {
		const projectName = path.basename(workspaceRoot);
		return (
			`Analyze the repository "${projectName}" and populate the 3 foundational Tarot Steering documents in \`.tarot/steering/\`:\n` +
			`1. \`.tarot/steering/product.md\` (product purpose, target users, key use cases, UX principles)\n` +
			`2. \`.tarot/steering/tech.md\` (stack, runtime versions, package manager, build/test commands, security/architecture constraints)\n` +
			`3. \`.tarot/steering/structure.md\` (directory tree, module boundaries, naming & import conventions)\n\n` +
			`Preserve the YAML frontmatter (\`inclusion: always\` and \`description\`) at the top of each file and keep every document concise, factual, and grounded in the actual files of this workspace.`
		);
	}
}
