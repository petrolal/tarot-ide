/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isPathInsideRoot } from '../checkpoints/pathGuard';
import { isTarotSafeModeActive } from '../permissions/safeMode';
import { parseTasksMarkdown, SpecTaskSummary } from '../specs/taskParser';

export type SddFrameworkId =
	| 'tarot'
	| 'bmad'
	| 'github-spec-kit'
	| 'openspec'
	| 'superpowers'
	| 'kiro';

export type SddSpecKind = 'feature' | 'bugfix';
export type SddWorkflowType = 'requirements-first' | 'design-first';

export interface SddFrameworkDescriptor {
	readonly id: SddFrameworkId;
	readonly label: string;
	readonly rootCandidates: readonly string[];
	readonly artifactGlobs: readonly string[];
	readonly precedence: number;
}

/**
 * Table-driven registry of supported SDD frameworks (AD-8).
 * `.tarot/` always has highest precedence (`0`).
 */
export const SDD_FRAMEWORK_DESCRIPTORS: readonly SddFrameworkDescriptor[] = [
	{
		id: 'tarot',
		label: 'Tarot',
		rootCandidates: ['.tarot/specs'],
		artifactGlobs: ['**/.tarot/specs/**'],
		precedence: 0,
	},
	{
		id: 'bmad',
		label: 'BMAD',
		rootCandidates: ['_bmad-output', '_bmad'],
		artifactGlobs: ['**/_bmad-output/**', '**/_bmad/**'],
		precedence: 1,
	},
	{
		id: 'github-spec-kit',
		label: 'GitHub Spec Kit',
		rootCandidates: ['.specify', 'specs'],
		artifactGlobs: ['**/.specify/**', '**/specs/**'],
		precedence: 2,
	},
	{
		id: 'openspec',
		label: 'OpenSpec',
		rootCandidates: ['openspec'],
		artifactGlobs: ['**/openspec/**'],
		precedence: 3,
	},
	{
		id: 'superpowers',
		label: 'Superpowers',
		rootCandidates: ['docs/plans', '.superpowers'],
		artifactGlobs: ['**/docs/plans/**', '**/.superpowers/**'],
		precedence: 4,
	},
	{
		id: 'kiro',
		label: 'Kiro',
		rootCandidates: ['.kiro/specs'],
		artifactGlobs: ['**/.kiro/specs/**'],
		precedence: 5,
	},
];

export interface SddArtifactEntry {
	readonly framework: SddFrameworkId;
	readonly frameworkLabel: string;
	readonly slug: string;
	readonly dirPath: string;
	readonly rootPath: string;
	readonly files: readonly string[];
	readonly kind: SddSpecKind;
	readonly taskSummary: SpecTaskSummary;
	readonly specId?: string;
	readonly workflowType?: SddWorkflowType;
}

export interface SddDetectedFramework {
	readonly id: SddFrameworkId;
	readonly label: string;
	readonly rootPath: string;
	readonly matchedCandidate: string;
	readonly artifacts: readonly SddArtifactEntry[];
}

export interface SddPrecedenceNote {
	readonly slug: string;
	readonly winner: SddFrameworkId;
	readonly shadowed: SddFrameworkId;
	readonly message: string;
}

export interface SddDiscoveryResult {
	readonly frameworks: readonly SddDetectedFramework[];
	readonly entries: readonly SddArtifactEntry[];
	readonly precedenceNotes: readonly SddPrecedenceNote[];
}

export interface SddDiscoveryOptions {
	readonly includeKiro?: boolean;
	readonly includeExternal?: boolean;
	readonly trusted?: boolean;
	readonly safeMode?: boolean;
}

export type SddWriteBlockReason =
	| 'untrusted-workspace'
	| 'safe-mode'
	| 'outside-workspace'
	| 'non-sdd-path';

export interface SddWriteGuardResult {
	readonly allowed: boolean;
	readonly reason?: SddWriteBlockReason;
	readonly message?: string;
	readonly resolvedPath?: string;
	readonly framework?: SddFrameworkId;
}

export interface SddWriteResult {
	readonly written: boolean;
	readonly blocked: boolean;
	readonly reason?: SddWriteBlockReason;
	readonly message?: string;
	readonly path?: string;
	readonly framework?: SddFrameworkId;
}

const SKIPPED_DIR_NAMES = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.next']);
const STRUCTURED_SPEC_FILES = ['requirements.md', 'bugfix.md', 'design.md', 'tasks.md'] as const;
const EXTERNAL_ARTIFACT_EXTENSIONS = new Set(['.md', '.markdown', '.yaml', '.yml']);
const MAX_EXTERNAL_SCAN_DEPTH = 3;

export function getSddWatchGlobs(): readonly string[] {
	return SDD_FRAMEWORK_DESCRIPTORS.flatMap(d => d.artifactGlobs);
}

export function getSddFrameworkDescriptor(id: SddFrameworkId): SddFrameworkDescriptor {
	const found = SDD_FRAMEWORK_DESCRIPTORS.find(d => d.id === id);
	if (!found) {
		throw new Error(`Unknown SDD framework id: ${id}`);
	}
	return found;
}

export function getSddFrameworkLabel(id: SddFrameworkId): string {
	return getSddFrameworkDescriptor(id).label;
}

export function detectSddFrameworkFromRelPath(relPath: string): SddFrameworkId | undefined {
	const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
	for (const desc of SDD_FRAMEWORK_DESCRIPTORS) {
		for (const candidate of desc.rootCandidates) {
			if (normalized === candidate || normalized.startsWith(`${candidate}/`)) {
				return desc.id;
			}
		}
	}
	return undefined;
}

export function detectSddFrameworkFromPath(targetPath: string): SddFrameworkId | undefined {
	const normalized = targetPath.replace(/\\/g, '/');

	const findRightmostCandidatePos = (candidate: string): number => {
		let best = -1;
		const checkMatch = (pos: number): void => {
			if (pos < 0) {
				return;
			}
			// Do not treat the trailing `specs` of `.tarot/specs`, `.kiro/specs`, or `openspec/specs`
			// as a standalone `github-spec-kit` `specs/` root.
			if (candidate === 'specs') {
				const prefix = normalized.slice(0, pos);
				if (prefix.endsWith('.tarot/') || prefix.endsWith('.kiro/') || prefix.endsWith('openspec/')) {
					return;
				}
			}
			if (pos > best) {
				best = pos;
			}
		};

		let searchFrom = 0;
		const midToken = `/${candidate}/`;
		while (searchFrom < normalized.length) {
			const idx = normalized.indexOf(midToken, searchFrom);
			if (idx === -1) {
				break;
			}
			checkMatch(idx + 1);
			searchFrom = idx + 1;
		}
		if (normalized.endsWith(`/${candidate}`)) {
			checkMatch(normalized.length - candidate.length);
		}
		if (normalized.startsWith(`${candidate}/`) || normalized === candidate) {
			checkMatch(0);
		}
		return best;
	};

	let winner: { id: SddFrameworkId; pos: number; precedence: number } | undefined;
	for (const desc of SDD_FRAMEWORK_DESCRIPTORS) {
		for (const candidate of desc.rootCandidates) {
			const pos = findRightmostCandidatePos(candidate);
			if (pos === -1) {
				continue;
			}
			if (!winner || pos > winner.pos || (pos === winner.pos && desc.precedence < winner.precedence)) {
				winner = { id: desc.id, pos, precedence: desc.precedence };
			}
		}
	}
	return winner?.id;
}

interface ParsedSpecConfigMeta {
	readonly specId?: string;
	readonly specType?: SddSpecKind;
	readonly workflowType?: SddWorkflowType;
}

function parseKiroConfigSafe(raw: string): ParsedSpecConfigMeta | undefined {
	try {
		const parsed = JSON.parse(raw) as Record<string, unknown>;
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			return undefined;
		}
		const specId = typeof parsed.specId === 'string' && parsed.specId.trim() ? parsed.specId.trim() : undefined;
		const specType: SddSpecKind | undefined = parsed.specType === 'bugfix' || parsed.specType === 'feature'
			? parsed.specType
			: undefined;
		const workflowType: SddWorkflowType | undefined = parsed.workflowType === 'design-first' || parsed.workflowType === 'requirements-first'
			? parsed.workflowType
			: undefined;
		if (!specId && !specType && !workflowType) {
			return undefined;
		}
		return { specId, specType, workflowType };
	} catch {
		return undefined;
	}
}

async function resolveRealIfInsideRoot(candidatePath: string, rootReal: string): Promise<string | undefined> {
	try {
		const stat = await fs.stat(candidatePath);
		if (!stat.isDirectory()) {
			return undefined;
		}
		const real = await fs.realpath(candidatePath);
		if (!isPathInsideRoot(real, rootReal)) {
			return undefined;
		}
		return real;
	} catch {
		return undefined;
	}
}

async function resolveNearestExistingReal(targetAbs: string): Promise<string | undefined> {
	let current = targetAbs;
	const trailingSegments: string[] = [];
	while (true) {
		try {
			const stat = await fs.lstat(current);
			if (stat.isSymbolicLink()) {
				// Reject any dangling symlink whose target cannot be resolved.
				const real = await fs.realpath(current).catch(() => undefined);
				if (!real) {
					return undefined;
				}
				return trailingSegments.length === 0
					? real
					: path.join(real, ...trailingSegments.reverse());
			}
			const real = await fs.realpath(current);
			return trailingSegments.length === 0
				? real
				: path.join(real, ...trailingSegments.reverse());
		} catch (err) {
			if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
				return undefined;
			}
			const parent = path.dirname(current);
			if (parent === current) {
				return undefined;
			}
			trailingSegments.push(path.basename(current));
			current = parent;
		}
	}
}

async function readStructuredSpecDir(
	dirPath: string,
	slug: string,
	rootPath: string,
	desc: SddFrameworkDescriptor,
): Promise<SddArtifactEntry> {
	const existing: string[] = [];
	let taskSummary: SpecTaskSummary = { total: 0, done: 0, tasks: [] };

	for (const fileName of STRUCTURED_SPEC_FILES) {
		const fullPath = path.join(dirPath, fileName);
		try {
			const content = await fs.readFile(fullPath, 'utf8');
			existing.push(fileName);
			if (fileName === 'tasks.md') {
				taskSummary = parseTasksMarkdown(content);
			}
		} catch {
			// File is optional or unreadable; skip cleanly.
		}
	}

	let configMeta: ParsedSpecConfigMeta | undefined;
	if (desc.id === 'kiro' || desc.id === 'tarot') {
		const rawConfig = await fs.readFile(path.join(dirPath, '.config.kiro'), 'utf8').catch(() => undefined);
		if (rawConfig) {
			configMeta = parseKiroConfigSafe(rawConfig);
		}
	}

	const kind: SddSpecKind = configMeta?.specType ?? (existing.includes('bugfix.md') ? 'bugfix' : 'feature');
	return {
		framework: desc.id,
		frameworkLabel: desc.label,
		slug,
		dirPath,
		rootPath,
		files: existing,
		kind,
		taskSummary,
		specId: configMeta?.specId,
		workflowType: configMeta?.workflowType,
	};
}

async function scanStructuredSpecsRoot(
	rootPath: string,
	desc: SddFrameworkDescriptor,
): Promise<SddArtifactEntry[]> {
	try {
		const entries = await fs.readdir(rootPath, { withFileTypes: true });
		const dirs = entries.filter(e => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
		const specs: SddArtifactEntry[] = [];
		for (const dir of dirs) {
			specs.push(await readStructuredSpecDir(path.join(rootPath, dir.name), dir.name, rootPath, desc));
		}
		return specs;
	} catch {
		return [];
	}
}

async function scanExternalSddRoot(
	rootPath: string,
	rootReal: string,
	desc: SddFrameworkDescriptor,
): Promise<SddArtifactEntry[]> {
	const results: SddArtifactEntry[] = [];

	const walk = async (dirPath: string, depth: number): Promise<void> => {
		let dirEntries;
		try {
			dirEntries = await fs.readdir(dirPath, { withFileTypes: true });
		} catch {
			return;
		}
		dirEntries.sort((a, b) => a.name.localeCompare(b.name));

		const files: string[] = [];
		let taskSummary: SpecTaskSummary = { total: 0, done: 0, tasks: [] };
		const subdirs: string[] = [];

		for (const entry of dirEntries) {
			if (entry.isDirectory()) {
				if (!SKIPPED_DIR_NAMES.has(entry.name) && !entry.name.startsWith('.')) {
					subdirs.push(path.join(dirPath, entry.name));
				}
				continue;
			}
			if (!entry.isFile()) {
				continue;
			}
			const ext = path.extname(entry.name).toLowerCase();
			if (!EXTERNAL_ARTIFACT_EXTENSIONS.has(ext)) {
				continue;
			}
			const fullPath = path.join(dirPath, entry.name);
			try {
				const realFile = await fs.realpath(fullPath);
				if (!isPathInsideRoot(realFile, rootReal)) {
					continue;
				}
				if (entry.name.toLowerCase() === 'tasks.md') {
					const content = await fs.readFile(realFile, 'utf8');
					taskSummary = parseTasksMarkdown(content);
				}
				files.push(entry.name);
			} catch {
				// Skip unreadable or broken-symlink artifact without breaking discovery.
			}
		}

		if (files.length > 0) {
			const rel = path.relative(rootPath, dirPath).replace(/\\/g, '/');
			const slug = rel ? rel : path.basename(rootPath);
			const kind: SddSpecKind = files.includes('bugfix.md') ? 'bugfix' : 'feature';
			results.push({
				framework: desc.id,
				frameworkLabel: desc.label,
				slug,
				dirPath,
				rootPath,
				files,
				kind,
				taskSummary,
			});
		}

		if (depth < MAX_EXTERNAL_SCAN_DEPTH) {
			for (const sub of subdirs) {
				await walk(sub, depth + 1);
			}
		}
	};

	await walk(rootPath, 0);
	return results;
}

export class SddWorkspaceAdapter {
	readonly descriptors: readonly SddFrameworkDescriptor[] = SDD_FRAMEWORK_DESCRIPTORS;

	async discover(workspaceRoot: string, options?: SddDiscoveryOptions): Promise<SddDiscoveryResult> {
		if (!workspaceRoot) {
			return { frameworks: [], entries: [], precedenceNotes: [] };
		}
		if (options?.trusted === false) {
			return { frameworks: [], entries: [], precedenceNotes: [] };
		}

		const safeMode = options?.safeMode ?? isTarotSafeModeActive();
		const includeExternal = (options?.includeExternal ?? true) && !safeMode;
		const includeKiro = (options?.includeKiro ?? true) && includeExternal;

		const rootAbs = path.resolve(workspaceRoot);
		const rootReal = await fs.realpath(rootAbs).catch(() => rootAbs);

		const frameworks: SddDetectedFramework[] = [];
		const orderedDescriptors = [...this.descriptors].sort((a, b) => a.precedence - b.precedence);

		for (const desc of orderedDescriptors) {
			if (desc.id !== 'tarot' && !includeExternal) {
				continue;
			}
			if (desc.id === 'kiro' && !includeKiro) {
				continue;
			}

			for (const candidate of desc.rootCandidates) {
				const candidateAbs = path.join(rootAbs, candidate);
				const candidateReal = await resolveRealIfInsideRoot(candidateAbs, rootReal);
				if (!candidateReal) {
					continue;
				}

				const artifacts = (desc.id === 'tarot' || desc.id === 'kiro')
					? await scanStructuredSpecsRoot(candidateAbs, desc)
					: await scanExternalSddRoot(candidateAbs, rootReal, desc);

				frameworks.push({
					id: desc.id,
					label: desc.label,
					rootPath: candidateAbs,
					matchedCandidate: candidate,
					artifacts,
				});
			}
		}

		const bySlug = new Map<string, SddArtifactEntry>();
		const precedenceNotes: SddPrecedenceNote[] = [];

		for (const fw of frameworks) {
			for (const entry of fw.artifacts) {
				const key = entry.slug.toLowerCase();
				const existing = bySlug.get(key);
				if (existing) {
					precedenceNotes.push({
						slug: entry.slug,
						winner: existing.framework,
						shadowed: entry.framework,
						message: `${existing.framework} (${existing.dirPath}) takes precedence over ${entry.framework} (${entry.dirPath}) for "${entry.slug}".`,
					});
					continue;
				}
				bySlug.set(key, entry);
			}
		}

		const entries = [...bySlug.values()].sort((a, b) => a.slug.localeCompare(b.slug));
		return { frameworks, entries, precedenceNotes };
	}

	async guardWrite(
		workspaceRoot: string,
		targetPath: string,
		options: { readonly trusted: boolean; readonly safeMode?: boolean },
	): Promise<SddWriteGuardResult> {
		if (!options.trusted) {
			return {
				allowed: false,
				reason: 'untrusted-workspace',
				message: 'External SDD writes are blocked in untrusted workspaces.',
			};
		}
		const safeMode = options.safeMode ?? isTarotSafeModeActive();
		if (safeMode) {
			return {
				allowed: false,
				reason: 'safe-mode',
				message: 'External SDD writes are blocked while Safe Mode is active.',
			};
		}

		const rootAbs = path.resolve(workspaceRoot);
		const rootReal = await fs.realpath(rootAbs).catch(() => rootAbs);
		const targetAbs = path.isAbsolute(targetPath)
			? path.resolve(targetPath)
			: path.resolve(rootAbs, targetPath);

		const targetReal = await resolveNearestExistingReal(targetAbs);
		if (!targetReal || !isPathInsideRoot(targetReal, rootReal)) {
			return {
				allowed: false,
				reason: 'outside-workspace',
				message: 'Target path escapes workspace root.',
			};
		}

		const relFromRoot = path.relative(rootReal, targetReal).replace(/\\/g, '/');
		const framework = detectSddFrameworkFromRelPath(relFromRoot);
		if (!framework) {
			return {
				allowed: false,
				reason: 'non-sdd-path',
				message: 'Target path is not inside a recognized SDD directory.',
			};
		}

		return {
			allowed: true,
			resolvedPath: targetReal,
			framework,
		};
	}

	async writeArtifact(
		workspaceRoot: string,
		targetPath: string,
		content: string,
		options: { readonly trusted: boolean; readonly safeMode?: boolean },
	): Promise<SddWriteResult> {
		const guard = await this.guardWrite(workspaceRoot, targetPath, options);
		if (!guard.allowed || !guard.resolvedPath) {
			return {
				written: false,
				blocked: true,
				reason: guard.reason,
				message: guard.message,
			};
		}
		await fs.mkdir(path.dirname(guard.resolvedPath), { recursive: true });
		await fs.writeFile(guard.resolvedPath, content, 'utf8');
		return {
			written: true,
			blocked: false,
			path: guard.resolvedPath,
			framework: guard.framework,
		};
	}
}
