/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { upgradeLegacyAgentJson } from '../agents/customAgentService';
import { parseHookFile } from '../hooks/hookTypes';
import { parseMcpConfigJson } from '../mcp/mcpConfigService';
import { parseYamlLite } from '../permissions/yamlLite';
import { validateWorkflow } from '../workflows/recipeValidator';
import { WorkflowRecipe } from '../workflows/workflowTypes';

export interface WorkspaceMigrationReport {
	readonly importedFiles: readonly string[];
	readonly skippedExisting: readonly string[];
	readonly warnings: readonly string[];
	readonly validationErrors: readonly string[];
	readonly summaryMarkdown: string;
}

export interface WorkspaceExportReport {
	readonly exportedFiles: readonly string[];
	readonly skippedExisting: readonly string[];
	readonly warnings: readonly string[];
}

async function exists(p: string): Promise<boolean> {
	return fs.access(p).then(() => true, () => false);
}

async function listFilesRecursive(rootDir: string): Promise<string[]> {
	const results: string[] = [];
	const walk = async (dir: string) => {
		let entries;
		try {
			entries = await fs.readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
			const full = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				await walk(full);
			} else if (entry.isFile()) {
				results.push(full);
			}
		}
	};
	await walk(rootDir);
	return results;
}

function rewriteExternalPointersToTarot(text: string, sourceDirName: string): string {
	const escaped = sourceDirName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return text
		.replace(new RegExp(`file://${escaped}/`, 'g'), 'file://.tarot/')
		.replace(new RegExp(`skill://${escaped}/`, 'g'), 'skill://.tarot/')
		.replace(new RegExp(`#\\[\\[file:${escaped}/`, 'g'), '#[[file:.tarot/');
}

function rewriteTarotPointersToTarget(text: string, targetDirName: string): string {
	return text
		.replace(/file:\/\/\.tarot\//g, `file://${targetDirName}/`)
		.replace(/skill:\/\/\.tarot\//g, `skill://${targetDirName}/`)
		.replace(/#\[\[file:\.tarot\//g, `#[[file:${targetDirName}/`);
}

function assertSafeDirName(dirName: string): string {
	const trimmed = dirName.trim();
	if (!trimmed || trimmed.includes('/') || trimmed.includes('\\') || trimmed === '.' || trimmed === '..') {
		throw new Error(`Invalid workspace config directory name: "${dirName}".`);
	}
	return trimmed;
}

/**
 * KI-12 — Imports and normalizes an external workspace config folder (default `.kiro/`) into
 * `.tarot/`, converting legacy hooks and agents (preserving M7.10 security invariants),
 * rewriting `file://` / `skill://` / `#[[file:...]]` pointers, merging ignore rules into
 * `.tarotignore`, and returning a full validation report. Never overwrites existing `.tarot/`
 * files unless `overwrite: true`.
 */
export async function importExternalWorkspaceToTarot(
	workspaceRoot: string,
	options?: { readonly overwrite?: boolean; readonly sourceDirName?: string },
): Promise<WorkspaceMigrationReport> {
	const overwrite = options?.overwrite === true;
	const sourceDirName = assertSafeDirName(options?.sourceDirName ?? '.kiro');
	const rootAbs = path.resolve(workspaceRoot);
	const sourceRoot = path.join(rootAbs, sourceDirName);
	const tarotRoot = path.join(rootAbs, '.tarot');

	const importedFiles: string[] = [];
	const skippedExisting: string[] = [];
	const warnings: string[] = [];
	const validationErrors: string[] = [];

	const writeSafe = async (targetPath: string, content: string): Promise<boolean> => {
		if (!targetPath.startsWith(rootAbs + path.sep)) {
			warnings.push(`Skipped out-of-workspace path: ${targetPath}`);
			return false;
		}
		if (!overwrite && await exists(targetPath)) {
			skippedExisting.push(path.relative(rootAbs, targetPath).replace(/\\/g, '/'));
			return false;
		}
		await fs.mkdir(path.dirname(targetPath), { recursive: true });
		await fs.writeFile(targetPath, content, 'utf8');
		importedFiles.push(path.relative(rootAbs, targetPath).replace(/\\/g, '/'));
		return true;
	};

	// 1. Copy & normalize known subdirectories
	const subdirs = ['specs', 'steering', 'hooks', 'agents', 'skills', 'powers', 'workflows', 'settings'] as const;
	for (const sub of subdirs) {
		const srcSub = path.join(sourceRoot, sub);
		if (!await exists(srcSub)) {
			continue;
		}
		const files = await listFilesRecursive(srcSub);
		for (const srcFile of files) {
			const relFromSub = path.relative(srcSub, srcFile);
			const lower = srcFile.toLowerCase();

			// Hooks: normalize legacy *.kiro.hook -> v1 *.json and validate all hook files
			if (sub === 'hooks' && (lower.endsWith('.json') || lower.endsWith('.kiro.hook'))) {
				const rawText = await fs.readFile(srcFile, 'utf8');
				try {
					const rawObj = JSON.parse(rawText);
					const parsed = parseHookFile(rawObj, srcFile, 'workspace');
					if (parsed.errors.length > 0) {
						validationErrors.push(...parsed.errors);
					}
					const outName = lower.endsWith('.kiro.hook')
						? relFromSub.slice(0, -'.kiro.hook'.length) + '.json'
						: relFromSub;
					const normalizedPayload = parsed.migrated
						? JSON.stringify({
							version: 'v1',
							hooks: parsed.hooks.map(h => ({
								name: h.name,
								...(h.description ? { description: h.description } : {}),
								enabled: h.enabled,
								trigger: h.trigger,
								...(h.matcher ? { matcher: h.matcher } : {}),
								timeout: h.timeout,
								action: h.action,
							})),
						}, null, 2) + '\n'
						: rawText;
					await writeSafe(path.join(tarotRoot, 'hooks', outName), normalizedPayload);
				} catch (err) {
					validationErrors.push(`${srcFile}: invalid JSON (${err instanceof Error ? err.message : String(err)})`);
				}
				continue;
			}

			// Custom Agents: deterministically upgrade legacy JSON (M7.10 safe) & rewrite resource pointers
			if (sub === 'agents' && (lower.endsWith('.json') || lower.endsWith('.md'))) {
				const rawText = rewriteExternalPointersToTarot(await fs.readFile(srcFile, 'utf8'), sourceDirName);
				let finalText = rawText;
				if (lower.endsWith('.json')) {
					const upgraded = upgradeLegacyAgentJson(rawText, 'workspace', srcFile);
					if (upgraded && upgraded.changed) {
						finalText = upgraded.upgradedJson;
						warnings.push(...upgraded.warnings.map(w => `${relFromSub}: ${w}`));
					}
				}
				await writeSafe(path.join(tarotRoot, 'agents', relFromSub), finalText);
				continue;
			}

			// Workflows: validate via recipeValidator
			if (sub === 'workflows' && /\.workflow\.(json|ya?ml)$/i.test(lower)) {
				const rawText = await fs.readFile(srcFile, 'utf8');
				try {
					const rawObj = lower.endsWith('.json') ? JSON.parse(rawText) : parseYamlLite(rawText);
					const check = validateWorkflow(rawObj as WorkflowRecipe, rootAbs);
					if (!check.valid) {
						validationErrors.push(...check.errors.map(e => `${relFromSub}: ${e}`));
					}
				} catch (err) {
					validationErrors.push(`${relFromSub}: ${err instanceof Error ? err.message : String(err)}`);
				}
				await writeSafe(path.join(tarotRoot, 'workflows', relFromSub), rawText);
				continue;
			}

			// Settings MCP: validate via parseMcpConfigJson
			if (sub === 'settings' && path.basename(lower) === 'mcp.json') {
				const rawText = await fs.readFile(srcFile, 'utf8');
				try {
					const parsed = parseMcpConfigJson(JSON.parse(rawText), srcFile, 'workspace');
					if (parsed.errors.length > 0) {
						validationErrors.push(...parsed.errors);
					}
				} catch (err) {
					validationErrors.push(`settings/mcp.json: ${err instanceof Error ? err.message : String(err)}`);
				}
				await writeSafe(path.join(tarotRoot, 'settings', relFromSub), rawText);
				continue;
			}

			// Text/Markdown files in steering/specs/skills/powers
			const rawContent = await fs.readFile(srcFile, 'utf8');
			const transformed = sub === 'steering' || lower.endsWith('.md')
				? rewriteExternalPointersToTarot(rawContent, sourceDirName)
				: rawContent;
			await writeSafe(path.join(tarotRoot, sub, relFromSub), transformed);
		}
	}

	// 2. Merge `.kiroignore` into `.tarotignore` (deduplicated lines)
	const externalIgnorePath = path.join(rootAbs, '.kiroignore');
	if (sourceDirName === '.kiro' && await exists(externalIgnorePath)) {
		const tarotIgnorePath = path.join(rootAbs, '.tarotignore');
		const incomingLines = (await fs.readFile(externalIgnorePath, 'utf8'))
			.split(/\r?\n/)
			.map(l => l.trim())
			.filter(l => l.length > 0 && !l.startsWith('#'));
		const existingText = await fs.readFile(tarotIgnorePath, 'utf8').catch(() => '');
		const existingSet = new Set(existingText.split(/\r?\n/).map(l => l.trim()).filter(Boolean));
		const additions = incomingLines.filter(l => !existingSet.has(l));
		if (additions.length > 0) {
			const nextText = (existingText.trimEnd() ? `${existingText.trimEnd()}\n` : '') + additions.join('\n') + '\n';
			await fs.writeFile(tarotIgnorePath, nextText, 'utf8');
			importedFiles.push('.tarotignore');
		}
	}

	const summaryMarkdown = [
		'# Workspace Migration Report',
		'',
		`- **Imported**: ${importedFiles.length} file(s)`,
		`- **Skipped (already existed in \`.tarot/\`)**: ${skippedExisting.length} file(s)`,
		`- **Warnings**: ${warnings.length}`,
		`- **Validation Errors**: ${validationErrors.length}`,
		...(importedFiles.length > 0 ? ['', '## Imported Files', ...importedFiles.map(f => `- \`${f}\``)] : []),
		...(warnings.length > 0 ? ['', '## Warnings', ...warnings.map(w => `- ${w}`)] : []),
		...(validationErrors.length > 0 ? ['', '## Validation Errors', ...validationErrors.map(e => `- ${e}`)] : []),
		'',
	].join('\n');

	return {
		importedFiles,
		skippedExisting,
		warnings,
		validationErrors,
		summaryMarkdown,
	};
}

/**
 * KI-13 — Exports compatible `.tarot/` artifacts (specs + workflow metadata, steering, hooks,
 * agents, skills, powers, workflows, settings/mcp.json) to a sibling workspace directory for
 * hybrid teams (never exports private `.tarot/sessions/`, `.tarot/checkpoints/`, or `.tarot/memory/`).
 */
export async function exportTarotWorkspace(
	workspaceRoot: string,
	targetDirName: string,
	options?: { readonly overwrite?: boolean; readonly writeSpecConfigMetadata?: boolean },
): Promise<WorkspaceExportReport> {
	const safeTarget = assertSafeDirName(targetDirName);
	if (safeTarget === '.tarot') {
		throw new Error('Export target directory must differ from ".tarot".');
	}
	const overwrite = options?.overwrite === true;
	const rootAbs = path.resolve(workspaceRoot);
	const tarotRoot = path.join(rootAbs, '.tarot');
	const targetRoot = path.join(rootAbs, safeTarget);

	const exportedFiles: string[] = [];
	const skippedExisting: string[] = [];
	const warnings: string[] = [];

	const exportableSubdirs = ['specs', 'steering', 'hooks', 'agents', 'skills', 'powers', 'workflows'] as const;
	for (const sub of exportableSubdirs) {
		const srcSub = path.join(tarotRoot, sub);
		if (!await exists(srcSub)) {
			continue;
		}
		const files = await listFilesRecursive(srcSub);
		for (const srcFile of files) {
			// Skip internal review sidecars / hook output logs
			const base = path.basename(srcFile);
			if (base === '.markdown-review-comments.json' || base === '.gitignore') {
				continue;
			}
			const relFromSub = path.relative(srcSub, srcFile);
			if (sub === 'hooks' && relFromSub.startsWith(`output${path.sep}`)) {
				continue;
			}
			const destPath = path.join(targetRoot, sub, relFromSub);
			if (!overwrite && await exists(destPath)) {
				skippedExisting.push(path.relative(rootAbs, destPath).replace(/\\/g, '/'));
				continue;
			}
			const rawText = await fs.readFile(srcFile, 'utf8');
			const outText = (sub === 'agents' || sub === 'steering' || srcFile.toLowerCase().endsWith('.md'))
				? rewriteTarotPointersToTarget(rawText, safeTarget)
				: rawText;
			await fs.mkdir(path.dirname(destPath), { recursive: true });
			await fs.writeFile(destPath, outText, 'utf8');
			exportedFiles.push(path.relative(rootAbs, destPath).replace(/\\/g, '/'));
		}
	}

	// Export settings/mcp.json only (never secrets/catalog internals)
	const srcMcp = path.join(tarotRoot, 'settings', 'mcp.json');
	if (await exists(srcMcp)) {
		const destMcp = path.join(targetRoot, 'settings', 'mcp.json');
		if (!overwrite && await exists(destMcp)) {
			skippedExisting.push(path.relative(rootAbs, destMcp).replace(/\\/g, '/'));
		} else {
			await fs.mkdir(path.dirname(destMcp), { recursive: true });
			await fs.writeFile(destMcp, await fs.readFile(srcMcp, 'utf8'), 'utf8');
			exportedFiles.push(path.relative(rootAbs, destMcp).replace(/\\/g, '/'));
		}
	}

	// KI-21 / KI-13: Optionally emit `.config.kiro` metadata per exported spec when exporting to `.kiro`
	if (options?.writeSpecConfigMetadata ?? (safeTarget === '.kiro')) {
		const destSpecsDir = path.join(targetRoot, 'specs');
		if (await exists(destSpecsDir)) {
			const specDirs = await fs.readdir(destSpecsDir, { withFileTypes: true }).catch(() => []);
			for (const entry of specDirs) {
				if (!entry.isDirectory()) {
					continue;
				}
				const specDir = path.join(destSpecsDir, entry.name);
				const cfgPath = path.join(specDir, '.config.kiro');
				if (await exists(cfgPath)) {
					continue;
				}
				const isBugfix = await exists(path.join(specDir, 'bugfix.md'));
				const hasDesign = await exists(path.join(specDir, 'design.md'));
				const hasReq = await exists(path.join(specDir, 'requirements.md'));
				const workflowType = !isBugfix && hasDesign && !hasReq ? 'design-first' : 'requirements-first';
				await fs.writeFile(
					cfgPath,
					JSON.stringify({ specId: entry.name, specType: isBugfix ? 'bugfix' : 'feature', workflowType }, null, 2) + '\n',
					'utf8',
				);
				exportedFiles.push(path.relative(rootAbs, cfgPath).replace(/\\/g, '/'));
			}
		}
	}

	return { exportedFiles, skippedExisting, warnings };
}
