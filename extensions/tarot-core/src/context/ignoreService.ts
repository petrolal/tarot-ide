/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { getGlobalKiroDir, isKiroInteropEnabled } from '../config/kiroInterop';

interface CompiledIgnoreRule {
	readonly raw: string;
	readonly negated: boolean;
	readonly dirOnly: boolean;
	readonly regex: RegExp;
}

function normalizeRelativePath(input: string): string {
	const posix = input.replace(/\\/g, '/').trim();
	const normalized = path.posix.normalize(posix).replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
	return normalized === '.' ? '' : normalized;
}

function globSegmentToRegExp(pattern: string): string {
	let out = '';
	for (let i = 0; i < pattern.length; i++) {
		const ch = pattern[i];
		if (ch === '*' && pattern[i + 1] === '*') {
			const nextSlash = pattern[i + 2] === '/';
			out += '.*';
			i += nextSlash ? 2 : 1;
			continue;
		}
		if (ch === '*') {
			out += '[^/]*';
			continue;
		}
		if (ch === '?') {
			out += '[^/]';
			continue;
		}
		out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
	}
	return out;
}

/**
 * Compiles a single `.gitignore`/`.tarotignore`/`.kiroignore` line into a matcher rule.
 * Pure — unit-testable.
 */
export function compileIgnoreRule(rawLine: string): CompiledIgnoreRule | undefined {
	const trimmed = rawLine.trim();
	if (!trimmed || trimmed.startsWith('#')) {
		return undefined;
	}
	let pattern = trimmed;
	let negated = false;
	if (pattern.startsWith('!')) {
		negated = true;
		pattern = pattern.slice(1).trim();
		if (!pattern) {
			return undefined;
		}
	}
	let anchored = false;
	if (pattern.startsWith('/')) {
		anchored = true;
		pattern = pattern.slice(1);
	}
	let dirOnly = false;
	if (pattern.endsWith('/')) {
		dirOnly = true;
		pattern = pattern.replace(/\/+$/, '');
	}
	if (!pattern) {
		return undefined;
	}
	if (pattern.includes('/')) {
		anchored = true;
	}

	const body = globSegmentToRegExp(pattern);
	const prefix = anchored ? '^' : '(?:^|/)';
	const suffix = dirOnly ? '(?:/.*)?$' : '(?:/.*|$)';
	return {
		raw: trimmed,
		negated,
		dirOnly,
		regex: new RegExp(`${prefix}${body}${suffix}`),
	};
}

export function parseIgnoreContent(content: string): CompiledIgnoreRule[] {
	const rules: CompiledIgnoreRule[] = [];
	for (const line of content.split(/\r?\n/)) {
		const compiled = compileIgnoreRule(line);
		if (compiled) {
			rules.push(compiled);
		}
	}
	return rules;
}

function matchesRuleList(rules: readonly CompiledIgnoreRule[], relativePath: string): boolean {
	const norm = normalizeRelativePath(relativePath);
	if (!norm) {
		return false;
	}
	let ignored = false;
	for (const rule of rules) {
		if (rule.regex.test(norm)) {
			ignored = !rule.negated;
		}
	}
	return ignored;
}

/**
 * KI-15 — Combined privacy ignore matcher for `.tarotignore`, `.kiroignore`,
 * `~/.tarot/settings/tarotignore`, and `~/.kiro/settings/kiroignore`.
 *
 * Security invariant: global user rules and workspace rules are evaluated independently and OR'd,
 * so a repository-committed `!pattern` negation can NEVER un-ignore a secret pattern blocked by
 * the user's global ignore file.
 */
export class TarotIgnoreMatcher {
	constructor(
		private readonly globalRules: readonly CompiledIgnoreRule[],
		private readonly workspaceRules: readonly CompiledIgnoreRule[],
		readonly loadedSources: readonly string[] = [],
	) { }

	get hasRules(): boolean {
		return this.globalRules.length > 0 || this.workspaceRules.length > 0;
	}

	isIgnored(relativeOrAbsPath: string, workspaceRoot?: string): boolean {
		if (!this.hasRules) {
			return false;
		}
		let rel = relativeOrAbsPath;
		if (workspaceRoot && path.isAbsolute(relativeOrAbsPath)) {
			const rootAbs = path.resolve(workspaceRoot);
			const targetAbs = path.resolve(relativeOrAbsPath);
			if (targetAbs.startsWith(rootAbs + path.sep)) {
				rel = path.relative(rootAbs, targetAbs);
			}
		}
		return matchesRuleList(this.globalRules, rel) || matchesRuleList(this.workspaceRules, rel);
	}

	/** Filters `git status --short` lines, dropping any path matched by ignore rules. */
	filterGitShortStatus(statusOutput: string): string {
		if (!this.hasRules || !statusOutput.trim()) {
			return statusOutput;
		}
		const kept: string[] = [];
		for (const line of statusOutput.split(/\r?\n/)) {
			if (!line.trim()) {
				continue;
			}
			const rawPath = line.length >= 4 ? line.slice(3).trim() : line.trim();
			const targetPath = rawPath.includes(' -> ') ? rawPath.split(' -> ').pop()!.trim() : rawPath;
			const unquoted = targetPath.startsWith('"') && targetPath.endsWith('"') ? targetPath.slice(1, -1) : targetPath;
			if (!this.isIgnored(unquoted)) {
				kept.push(line);
			}
		}
		return kept.join('\n');
	}

	/** Filters `git diff` hunks, omitting entire file diffs whose path matches ignore rules. */
	filterGitDiff(diffOutput: string): string {
		if (!this.hasRules || !diffOutput.trim()) {
			return diffOutput;
		}
		const sections = diffOutput.split(/(?=^diff --git )/m);
		const kept: string[] = [];
		for (const section of sections) {
			const headerMatch = /^diff --git a\/(.+?) b\/(.+?)\r?$/m.exec(section);
			if (!headerMatch) {
				if (section.trim()) {
					kept.push(section);
				}
				continue;
			}
			const pathA = headerMatch[1];
			const pathB = headerMatch[2];
			if (this.isIgnored(pathA) || this.isIgnored(pathB)) {
				continue;
			}
			kept.push(section);
		}
		return kept.join('');
	}

	/**
	 * Produces a concise PT-BR advisory guardrail injected into `systemContext` for the machine's
	 * local AI CLI (`claude`, `codex`, `agy`, ACP) listing active ignore patterns (capped to avoid
	 * prompt bloat).
	 */
	formatAdvisoryIgnoreNotice(maxPatterns = 30): string | undefined {
		const activePatterns = [
			...this.globalRules.filter(r => !r.negated).map(r => r.raw),
			...this.workspaceRules.filter(r => !r.negated).map(r => r.raw),
		];
		if (activePatterns.length === 0) {
			return undefined;
		}
		const unique = Array.from(new Set(activePatterns));
		const shown = unique.slice(0, maxPatterns);
		const extra = unique.length > maxPatterns ? ` (+${unique.length - maxPatterns} mais)` : '';
		return [
			'### Arquivos Ignorados por Privacidade (`.tarotignore` / `.kiroignore`)',
			`Não leia, inspecione nem exponha conteúdo de arquivos que casem com os padrões abaixo${extra}:`,
			shown.map(p => `- \`${p}\``).join('\n'),
		].join('\n');
	}
}

export const EMPTY_IGNORE_MATCHER = new TarotIgnoreMatcher([], [], []);

export interface LoadIgnoreOptions {
	readonly homeDir?: string;
	readonly includeKiro?: boolean;
}

async function readIgnoreFile(filePath: string): Promise<CompiledIgnoreRule[] | undefined> {
	try {
		const raw = await fs.readFile(filePath, 'utf8');
		return parseIgnoreContent(raw);
	} catch {
		return undefined;
	}
}

/**
 * Loads `.tarotignore` / `.kiroignore` from global settings (`~/.tarot/settings/tarotignore`,
 * `~/.kiro/settings/kiroignore`) and workspace root (`<ws>/.tarotignore`, `<ws>/.kiroignore`).
 */
export async function loadTarotIgnoreMatcher(
	workspaceRoot: string | undefined,
	options: LoadIgnoreOptions = {},
): Promise<TarotIgnoreMatcher> {
	const homeDir = options.homeDir ?? os.homedir();
	const includeKiro = options.includeKiro ?? isKiroInteropEnabled();

	const globalRules: CompiledIgnoreRule[] = [];
	const workspaceRules: CompiledIgnoreRule[] = [];
	const loadedSources: string[] = [];

	const globalTarotPath = path.join(homeDir, '.tarot', 'settings', 'tarotignore');
	const globalTarot = await readIgnoreFile(globalTarotPath);
	if (globalTarot) {
		globalRules.push(...globalTarot);
		loadedSources.push(globalTarotPath);
	}

	if (includeKiro) {
		const globalKiroPath = path.join(getGlobalKiroDir(homeDir), 'settings', 'kiroignore');
		const globalKiro = await readIgnoreFile(globalKiroPath);
		if (globalKiro) {
			globalRules.push(...globalKiro);
			loadedSources.push(globalKiroPath);
		}
	}

	if (workspaceRoot) {
		const wsTarotPath = path.join(workspaceRoot, '.tarotignore');
		const wsTarot = await readIgnoreFile(wsTarotPath);
		if (wsTarot) {
			workspaceRules.push(...wsTarot);
			loadedSources.push(wsTarotPath);
		}

		if (includeKiro) {
			const wsKiroPath = path.join(workspaceRoot, '.kiroignore');
			const wsKiro = await readIgnoreFile(wsKiroPath);
			if (wsKiro) {
				workspaceRules.push(...wsKiro);
				loadedSources.push(wsKiroPath);
			}
		}
	}

	if (globalRules.length === 0 && workspaceRules.length === 0) {
		return EMPTY_IGNORE_MATCHER;
	}
	return new TarotIgnoreMatcher(globalRules, workspaceRules, loadedSources);
}
