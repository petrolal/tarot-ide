/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { isTarotSafeModeActive } from '../permissions/safeMode';
import { execSimple, resolveBinaryPath } from '../agents/processRunner';
import { isPathInsideRoot } from '../checkpoints/pathGuard';
import { isKiroInteropEnabled } from '../config/kiroInterop';

export type SkillScope = 'workspace' | 'global' | 'power';
export type SkillSource = 'tarot' | 'agents' | 'claude' | 'codex' | 'kiro' | 'power';

export function formatSkillSourceBadge(source: SkillSource | undefined): string {
	switch (source) {
		case 'agents': return '.agents';
		case 'claude': return '.claude';
		case 'codex': return '.codex';
		case 'power': return 'power';
		case 'kiro': return 'external';
		case 'tarot':
		default:
			return '.tarot';
	}
}

export interface SkillDefinition {
	readonly id: string;
	readonly name: string;
	readonly description: string;
	readonly scope: SkillScope;
	readonly source?: SkillSource;
	readonly shadowedSources?: readonly SkillSource[];
	readonly dirPath: string;
	readonly skillFilePath: string;
	readonly body: string;
	readonly hasScripts: boolean;
	readonly hasReferences: boolean;
}

export interface ResolvedSkillsResult {
	/** Compact name+description catalog always offered for progressive disclosure. */
	readonly catalogContext?: string;
	/** Full instructions for skills explicitly invoked (`/name`, `$name`) or matched to the prompt. */
	readonly activeSkills: readonly SkillDefinition[];
	readonly activeContext?: string;
}

const STOPWORDS = new Set([
	'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'when', 'where', 'what', 'which',
	'your', 'have', 'will', 'should', 'must', 'about', 'using', 'used', 'skill', 'skills',
	'para', 'com', 'que', 'uma', 'das', 'dos', 'por', 'como', 'mais', 'quando', 'sobre',
]);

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

/** Parses YAML-like frontmatter of a `SKILL.md` file (Agent Skills standard). Pure — unit-testable. */
export function parseSkillMarkdown(raw: string, fallbackName: string): {
	readonly name: string;
	readonly description: string;
	readonly body: string;
} {
	const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
	if (!match) {
		return { name: fallbackName, description: '', body: raw.trim() };
	}
	const frontmatter = match[1];
	const body = match[2].trim();
	let name = fallbackName;
	let description = '';
	for (const line of frontmatter.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith('#')) {
			continue;
		}
		const kv = trimmed.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
		if (!kv) {
			continue;
		}
		const val = kv[2].trim().replace(/^["']|["']$/g, '');
		if (kv[1] === 'name' && val) {
			name = val;
		} else if (kv[1] === 'description' && val) {
			description = val;
		}
	}
	return { name, description, body };
}

/**
 * Progressive-disclosure resolution of discovered skills against a user prompt:
 * - Always exposes a lightweight catalog (`name: description`) when skills exist.
 * - Loads full `SKILL.md` instructions when invoked via `/name`, `$name`, or when prompt tokens
 *   strongly overlap the skill's name/description.
 * - Skills >= 30,000 chars are still loaded in full when they fit `maxBudgetChars`.
 */
export function resolveSkillsForPrompt(
	skills: readonly SkillDefinition[],
	prompt: string,
	options?: { readonly explicitSkillIds?: readonly string[]; readonly maxBudgetChars?: number },
): ResolvedSkillsResult {
	if (skills.length === 0) {
		return { activeSkills: [] };
	}

	const maxBudget = options?.maxBudgetChars ?? 120_000;
	const explicit = new Set((options?.explicitSkillIds ?? []).map(s => s.toLowerCase()));
	const promptTokens = tokenize(prompt);

	const active: SkillDefinition[] = [];
	const activeIds = new Set<string>();

	for (const skill of skills) {
		const idLower = skill.id.toLowerCase();
		const nameLower = skill.name.toLowerCase();
		const escapedId = idLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const slashOrDollar = new RegExp(`(?:^|\\s)[/$]${escapedId}(?:\\b|$)`, 'i').test(prompt);
		const isExplicit = explicit.has(idLower) || explicit.has(nameLower) || slashOrDollar;

		let autoMatched = false;
		if (!isExplicit && skill.description) {
			const descTokens = tokenize(`${skill.id} ${skill.name} ${skill.description}`);
			let overlap = 0;
			for (const tok of descTokens) {
				if (promptTokens.has(tok)) {
					overlap++;
				}
			}
			autoMatched = overlap >= 2 || (descTokens.size <= 2 && overlap >= 1);
		}

		if (isExplicit || autoMatched) {
			active.push(skill);
			activeIds.add(idLower);
		}
	}

	const catalogLines = skills.map(s => `- \`/${s.id}\` (${s.scope}): ${s.description || s.name}`);
	const catalogContext = `Available Skills (invoke via /name or $name):\n${catalogLines.join('\n')}`;

	let usedChars = 0;
	const activeBlocks: string[] = [];
	for (const skill of active) {
		const header = `### Skill: ${skill.name} [${skill.scope} · ${skill.skillFilePath}]`;
		const block = `${header}\n${skill.body}`;
		if (usedChars + block.length <= maxBudget || activeBlocks.length === 0) {
			activeBlocks.push(block);
			usedChars += block.length;
		}
	}

	return {
		catalogContext,
		activeSkills: active,
		activeContext: activeBlocks.length > 0 ? activeBlocks.join('\n\n') : undefined,
	};
}

/**
 * Discovers, resolves and imports Agent Skills (`SKILL.md` + optional `scripts/`, `references/`)
 * from `.tarot/skills/` / `.kiro/skills/` (workspace, higher priority; `.tarot/` wins on conflict)
 * and `~/.tarot/skills/` / `~/.kiro/skills/` (global).
 */
export class TarotSkillsService {
	getGlobalSkillsDir(homeDir = os.homedir()): string {
		return path.join(homeDir, '.tarot', 'skills');
	}

	getGlobalKiroSkillsDir(homeDir = os.homedir()): string {
		return path.join(homeDir, '.kiro', 'skills');
	}

	getGlobalExternalSkillsDirs(homeDir = os.homedir()): ReadonlyArray<{ readonly dir: string; readonly source: SkillSource }> {
		return [
			{ dir: path.join(homeDir, '.codex', 'skills'), source: 'codex' },
			{ dir: path.join(homeDir, '.claude', 'skills'), source: 'claude' },
			{ dir: path.join(homeDir, '.agents', 'skills'), source: 'agents' },
		];
	}

	getWorkspaceSkillsDir(workspaceRoot: string): string {
		return path.join(workspaceRoot, '.tarot', 'skills');
	}

	getWorkspaceKiroSkillsDir(workspaceRoot: string): string {
		return path.join(workspaceRoot, '.kiro', 'skills');
	}

	getWorkspaceExternalSkillsDirs(workspaceRoot: string): readonly string[] {
		return [
			path.join(workspaceRoot, '.codex', 'skills'),
			path.join(workspaceRoot, '.claude', 'skills'),
			path.join(workspaceRoot, '.agents', 'skills'),
		];
	}

	getWorkspaceExternalSkillSources(workspaceRoot: string): ReadonlyArray<{ readonly dir: string; readonly source: SkillSource }> {
		return [
			{ dir: path.join(workspaceRoot, '.codex', 'skills'), source: 'codex' },
			{ dir: path.join(workspaceRoot, '.claude', 'skills'), source: 'claude' },
			{ dir: path.join(workspaceRoot, '.agents', 'skills'), source: 'agents' },
		];
	}

	/**
	 * `trusted` is mandatory (TD-16, AGENTS.md §2d): workspace skills under `.tarot/skills/`,
	 * `.kiro/skills/`, `.agents/skills/`, `.claude/skills/`, and `.codex/skills/` are skipped
	 * unless `trusted === true`, even if a caller passes a non-undefined `workspaceRoot`.
	 */
	async discover(
		workspaceRoot: string | undefined,
		trusted: boolean,
		extraPowerSkills?: readonly SkillDefinition[],
		options?: { readonly includeKiro?: boolean; readonly includeExternal?: boolean; readonly homeDir?: string },
	): Promise<SkillDefinition[]> {
		if (isTarotSafeModeActive()) {
			return [];
		}
		const includeKiro = options?.includeKiro ?? isKiroInteropEnabled();
		const includeExternal = options?.includeExternal ?? isKiroInteropEnabled();
		const homeDir = options?.homeDir ?? os.homedir();
		const byId = new Map<string, SkillDefinition>();

		const registerSkill = (skill: SkillDefinition): void => {
			const key = skill.id.toLowerCase();
			const existing = byId.get(key);
			if (!existing) {
				byId.set(key, skill);
				return;
			}
			const existingSource = existing.source ?? (existing.scope === 'power' ? 'power' : 'tarot');
			const shadowed = [...(existing.shadowedSources ?? [])];
			if (!shadowed.includes(existingSource)) {
				shadowed.push(existingSource);
			}
			byId.set(key, { ...skill, shadowedSources: shadowed });
		};

		// 1. Global: ~/.kiro < ~/.codex < ~/.claude < ~/.agents < ~/.tarot/skills
		if (includeKiro) {
			for (const s of await this.readSkillsDir(this.getGlobalKiroSkillsDir(homeDir), 'global', 'kiro')) {
				registerSkill(s);
			}
		}
		if (includeExternal) {
			for (const ext of this.getGlobalExternalSkillsDirs(homeDir)) {
				for (const s of await this.readSkillsDir(ext.dir, 'global', ext.source)) {
					registerSkill(s);
				}
			}
		}
		for (const s of await this.readSkillsDir(this.getGlobalSkillsDir(homeDir), 'global', 'tarot')) {
			registerSkill(s);
		}
		// 2. Active Power skills
		for (const s of extraPowerSkills ?? []) {
			registerSkill({ ...s, source: s.source ?? 'power' });
		}
		// 3. Workspace: .kiro < .codex < .claude < .agents < .tarot/skills (wins over all)
		if (workspaceRoot && trusted) {
			if (includeKiro) {
				for (const s of await this.readSkillsDir(this.getWorkspaceKiroSkillsDir(workspaceRoot), 'workspace', 'kiro')) {
					registerSkill(s);
				}
			}
			if (includeExternal) {
				for (const ext of this.getWorkspaceExternalSkillSources(workspaceRoot)) {
					for (const s of await this.readSkillsDir(ext.dir, 'workspace', ext.source)) {
						registerSkill(s);
					}
				}
			}
			for (const s of await this.readSkillsDir(this.getWorkspaceSkillsDir(workspaceRoot), 'workspace', 'tarot')) {
				registerSkill(s);
			}
		}

		return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
	}

	async readSkillsDir(dirPath: string, scope: SkillScope, source: SkillSource = 'tarot'): Promise<SkillDefinition[]> {
		let entries;
		let rootReal: string;
		try {
			rootReal = await fs.realpath(dirPath);
			entries = await fs.readdir(dirPath, { withFileTypes: true });
		} catch {
			return [];
		}

		const results: SkillDefinition[] = [];
		for (const entry of entries) {
			if (!entry.isDirectory() && !entry.isSymbolicLink()) {
				continue;
			}
			const skillDir = path.join(dirPath, entry.name);
			const skillFile = path.join(skillDir, 'SKILL.md');
			try {
				const realDir = await fs.realpath(skillDir);
				const realFile = await fs.realpath(skillFile);
				if (!isPathInsideRoot(realDir, rootReal) || !isPathInsideRoot(realFile, rootReal)) {
					continue;
				}
				const raw = await fs.readFile(realFile, 'utf8');
				const parsed = parseSkillMarkdown(raw, entry.name);
				const hasScripts = await fs.stat(path.join(realDir, 'scripts')).then(s => s.isDirectory()).catch(() => false);
				const hasReferences = await fs.stat(path.join(realDir, 'references')).then(s => s.isDirectory()).catch(() => false);
				results.push({
					id: entry.name,
					name: parsed.name,
					description: parsed.description,
					scope,
					source,
					dirPath: skillDir,
					skillFilePath: skillFile,
					body: parsed.body,
					hasScripts,
					hasReferences,
				});
			} catch {
				// Directory without SKILL.md or escaping symlink; skip.
			}
		}
		return results;
	}

	/** Imports a skill from a local folder containing `SKILL.md` into workspace or global skills dir. */
	async importFromLocalFolder(sourceDir: string, targetRootDir: string, overrideFolderName?: string): Promise<SkillDefinition> {
		const skillFile = path.join(sourceDir, 'SKILL.md');
		await fs.access(skillFile);
		const rawName = (overrideFolderName ?? path.basename(sourceDir)).trim();
		const folderName = rawName.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^\.+/, '');
		if (!folderName || folderName === '.' || folderName === '..') {
			throw new Error('Invalid skill folder name.');
		}
		const targetRootAbs = path.resolve(targetRootDir);
		const destDir = path.resolve(targetRootAbs, folderName);
		if (!destDir.startsWith(targetRootAbs + path.sep)) {
			throw new Error('Skill destination escapes the skills directory.');
		}
		await fs.mkdir(targetRootAbs, { recursive: true });
		await fs.cp(sourceDir, destDir, {
			recursive: true,
			force: true,
			filter: src => path.basename(src) !== '.git',
		});
		const raw = await fs.readFile(path.join(destDir, 'SKILL.md'), 'utf8');
		const parsed = parseSkillMarkdown(raw, folderName);
		return {
			id: folderName,
			name: parsed.name,
			description: parsed.description,
			scope: targetRootDir === this.getGlobalSkillsDir() ? 'global' : 'workspace',
			dirPath: destDir,
			skillFilePath: path.join(destDir, 'SKILL.md'),
			body: parsed.body,
			hasScripts: await fs.stat(path.join(destDir, 'scripts')).then(s => s.isDirectory()).catch(() => false),
			hasReferences: await fs.stat(path.join(destDir, 'references')).then(s => s.isDirectory()).catch(() => false),
		};
	}

	/** Creates a new Agent Skill scaffold (`<targetRootDir>/<id>/SKILL.md`) with path confinement. */
	async createSkillTemplate(targetRootDir: string, rawId: string, description: string): Promise<SkillDefinition> {
		const folderName = rawId.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^\.+/, '');
		if (!folderName || folderName === '.' || folderName === '..') {
			throw new Error('Invalid skill identifier.');
		}
		const targetRootAbs = path.resolve(targetRootDir);
		const destDir = path.resolve(targetRootAbs, folderName);
		if (!destDir.startsWith(targetRootAbs + path.sep)) {
			throw new Error('Skill destination escapes the skills directory.');
		}
		await fs.mkdir(destDir, { recursive: true });
		const skillFilePath = path.join(destDir, 'SKILL.md');
		const safeDesc = description.trim() || `Skill personalizada ${folderName}.`;
		const content = [
			'---',
			`name: ${folderName}`,
			`description: ${safeDesc}`,
			'---',
			'',
			`# Skill: ${folderName}`,
			'',
			'## Quando usar',
			`- ${safeDesc}`,
			'',
			'## Instruções',
			'1. Analise o contexto do projeto antes de editar arquivos.',
			'2. Siga os padrões de arquitetura e testes definidos no repositório.',
			'3. Valide as alterações executando os testes relevantes antes de concluir.',
			'',
		].join('\n');
		await fs.writeFile(skillFilePath, content, 'utf8');
		const parsed = parseSkillMarkdown(content, folderName);
		return {
			id: folderName,
			name: parsed.name,
			description: parsed.description,
			scope: targetRootAbs === path.resolve(this.getGlobalSkillsDir()) ? 'global' : 'workspace',
			dirPath: destDir,
			skillFilePath,
			body: parsed.body,
			hasScripts: false,
			hasReferences: false,
		};
	}

	/**
	 * Imports a skill from a GitHub/GitLab repository URL (optionally pointing at a subpath like
	 * `https://github.com/org/repo/tree/main/skills/my-skill`) using `git clone --depth 1` with
	 * `{ shell: false }`.
	 */
	async importFromGitUrl(rawUrl: string, targetRootDir: string): Promise<SkillDefinition> {
		const parsed = parseGitSkillUrl(rawUrl);
		if (!parsed) {
			throw new Error('Provide a valid https:// GitHub or GitLab repository URL.');
		}
		const gitPath = await resolveBinaryPath('git');
		if (!gitPath) {
			throw new Error('git was not found on PATH.');
		}
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-skill-import-'));
		try {
			const cloneArgs = ['clone', '--depth', '1'];
			if (parsed.branch) {
				cloneArgs.push('--branch', parsed.branch);
			}
			cloneArgs.push('--', parsed.repoUrl, tmpDir);
			const res = await execSimple(gitPath, cloneArgs, 60_000);
			if (res.exitCode !== 0) {
				throw new Error(res.stderr.trim() || `git clone failed (exit ${res.exitCode}).`);
			}
			const tmpRootAbs = path.resolve(tmpDir);
			const sourceDir = parsed.subpath ? path.resolve(tmpRootAbs, parsed.subpath) : tmpRootAbs;
			if (sourceDir !== tmpRootAbs && !sourceDir.startsWith(tmpRootAbs + path.sep)) {
				throw new Error('Skill subpath escapes the cloned repository.');
			}
			const fallbackName = parsed.subpath ? undefined : parsed.repoName;
			return await this.importFromLocalFolder(sourceDir, targetRootDir, fallbackName);
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
		}
	}
}

const ALLOWED_GIT_SKILL_HOSTS = new Set(['github.com', 'gitlab.com']);

function isAllowedGitHost(hostname: string): boolean {
	const host = hostname.toLowerCase();
	if (ALLOWED_GIT_SKILL_HOSTS.has(host)) {
		return true;
	}
	return host.endsWith('.github.com') || host.endsWith('.gitlab.com');
}

export function parseGitSkillUrl(rawUrl: string): { repoUrl: string; repoName: string; branch?: string; subpath?: string } | undefined {
	const trimmed = rawUrl.trim();
	let parsedUrl: URL;
	try {
		parsedUrl = new URL(trimmed);
	} catch {
		return undefined;
	}
	if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password || !isAllowedGitHost(parsedUrl.hostname)) {
		return undefined;
	}
	const segments = parsedUrl.pathname.split('/').filter(Boolean);
	if (segments.length < 2) {
		return undefined;
	}
	const owner = segments[0];
	const rawRepo = segments[1].replace(/\.git$/i, '');
	if (!owner || !rawRepo || owner.startsWith('-') || rawRepo.startsWith('-') || owner === '..' || rawRepo === '..') {
		return undefined;
	}
	const repoUrl = `https://${parsedUrl.hostname}/${owner}/${rawRepo}.git`;

	// GitHub / GitLab tree URL: https://github.com/owner/repo/tree/<branch>/<subpath>
	// or https://gitlab.com/owner/repo/-/tree/<branch>/<subpath>
	let treeIdx = -1;
	if (segments[2] === 'tree') {
		treeIdx = 2;
	} else if (segments[2] === '-' && segments[3] === 'tree') {
		treeIdx = 3;
	}
	if (treeIdx !== -1) {
		const branch = segments[treeIdx + 1];
		if (!branch || branch.startsWith('-') || !/^[a-zA-Z0-9._/@+-]+$/.test(branch) || branch.includes('..')) {
			return undefined;
		}
		const subpathSegments = segments.slice(treeIdx + 2);
		if (subpathSegments.some(seg => seg === '..' || seg === '.' || seg.includes('\0'))) {
			return undefined;
		}
		const subpath = subpathSegments.length > 0 ? subpathSegments.join('/') : undefined;
		return { repoUrl, repoName: rawRepo, branch, subpath };
	}

	if (segments.length > 2) {
		return undefined;
	}
	return { repoUrl, repoName: rawRepo };
}
