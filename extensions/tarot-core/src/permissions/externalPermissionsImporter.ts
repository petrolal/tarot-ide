/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { getGlobalKiroDir } from '../config/kiroInterop';
import { parsePermissionsDocument, PermissionRule } from './permissionTypes';
import { parseYamlLite, YamlLiteError } from './yamlLite';

export interface ExternalPermissionsImportPreview {
	readonly sourcePath: string;
	readonly targetPath: string;
	readonly existingRules: readonly PermissionRule[];
	readonly incomingRules: readonly PermissionRule[];
	readonly newRules: readonly PermissionRule[];
	readonly duplicateCount: number;
	readonly errors: readonly string[];
	readonly previewLines: readonly string[];
}

export interface ExternalPermissionsImportResult {
	readonly targetPath: string;
	readonly addedCount: number;
	readonly totalCount: number;
}

export function getDefaultExternalUserPermissionsPath(homeDir = os.homedir()): string {
	return path.join(getGlobalKiroDir(homeDir), 'settings', 'permissions.yaml');
}

function ruleFingerprint(rule: PermissionRule): string {
	const match = rule.match ? [...rule.match].sort() : [];
	const exclude = rule.exclude ? [...rule.exclude].sort() : [];
	return JSON.stringify({
		capability: rule.capability,
		effect: rule.effect,
		match,
		exclude,
	});
}

function formatRulePreviewLine(rule: PermissionRule): string {
	const scopeParts: string[] = [];
	if (rule.match && rule.match.length > 0) {
		scopeParts.push(`match=[${rule.match.join(', ')}]`);
	}
	if (rule.exclude && rule.exclude.length > 0) {
		scopeParts.push(`exclude=[${rule.exclude.join(', ')}]`);
	}
	const suffix = scopeParts.length > 0 ? ` (${scopeParts.join(' · ')})` : '';
	return `${rule.effect.toUpperCase()} ${rule.capability}${suffix}`;
}

async function readRulesFromYaml(filePath: string): Promise<{ readonly rules: readonly PermissionRule[]; readonly errors: readonly string[]; readonly missing: boolean }> {
	let rawText: string;
	try {
		rawText = await fs.readFile(filePath, 'utf8');
	} catch {
		return { rules: [], errors: [], missing: true };
	}
	try {
		let parsed: unknown = parseYamlLite(rawText);
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && !('version' in (parsed as Record<string, unknown>))) {
			parsed = { version: 1, ...(parsed as Record<string, unknown>) };
		}
		const doc = parsePermissionsDocument(parsed, filePath);
		return { rules: doc.rules, errors: doc.errors, missing: false };
	} catch (err) {
		const msg = err instanceof YamlLiteError ? err.message : (err instanceof Error ? err.message : String(err));
		return { rules: [], errors: [`${filePath}: ${msg}`], missing: false };
	}
}

/** Formats Tarot permissions rules into canonical `permissions.yaml` (`version: 1`) compatible with `yamlLite`. */
export function serializePermissionsYaml(rules: readonly PermissionRule[]): string {
	const yamlStr = (val: string): string => JSON.stringify(val.replace(/[\r\n]+/g, ' ').trim());
	const lines: string[] = [
		'# Tarot IDE User Permissions (stored outside repositories)',
		'version: 1',
	];
	if (rules.length === 0) {
		lines.push('rules: []', '');
		return lines.join('\n');
	}
	lines.push('rules:');
	for (const rule of rules) {
		lines.push(`  - capability: ${rule.capability}`);
		lines.push(`    effect: ${rule.effect}`);
		if (rule.match && rule.match.length > 0) {
			lines.push('    match:');
			for (const m of rule.match) {
				lines.push(`      - ${yamlStr(m)}`);
			}
		}
		if (rule.exclude && rule.exclude.length > 0) {
			lines.push('    exclude:');
			for (const ex of rule.exclude) {
				lines.push(`      - ${yamlStr(ex)}`);
			}
		}
		if (rule.reason) {
			lines.push(`    reason: ${yamlStr(rule.reason)}`);
		}
	}
	lines.push('');
	return lines.join('\n');
}

/**
 * KI-09 — Previews importing user permission rules from an external `permissions.yaml` into
 * `~/.tarot/settings/permissions.yaml` without mutating any file on disk.
 */
export async function previewExternalPermissionsImport(
	sourcePath: string,
	targetPath: string,
): Promise<ExternalPermissionsImportPreview> {
	const [source, existing] = await Promise.all([
		readRulesFromYaml(sourcePath),
		readRulesFromYaml(targetPath),
	]);
	const errors = [...source.errors, ...existing.errors];
	if (source.missing) {
		errors.push(`Source permissions file not found: ${sourcePath}`);
	}

	const existingSet = new Set(existing.rules.map(ruleFingerprint));
	const seenIncoming = new Set<string>();
	const newRules: PermissionRule[] = [];
	let duplicateCount = 0;

	for (const rule of source.rules) {
		const fp = ruleFingerprint(rule);
		if (existingSet.has(fp) || seenIncoming.has(fp)) {
			duplicateCount++;
			continue;
		}
		seenIncoming.add(fp);
		newRules.push(rule);
	}

	return {
		sourcePath,
		targetPath,
		existingRules: existing.rules,
		incomingRules: source.rules,
		newRules,
		duplicateCount,
		errors,
		previewLines: newRules.map(formatRulePreviewLine),
	};
}

/**
 * KI-09 — Applies an explicitly confirmed import of external user permission rules into
 * `~/.tarot/settings/permissions.yaml` (preserving all existing rules and deduplicating).
 */
export async function applyExternalPermissionsImport(
	preview: ExternalPermissionsImportPreview,
): Promise<ExternalPermissionsImportResult> {
	const combined = [...preview.existingRules, ...preview.newRules];
	await fs.mkdir(path.dirname(preview.targetPath), { recursive: true });
	await fs.writeFile(preview.targetPath, serializePermissionsYaml(combined), 'utf8');
	return {
		targetPath: preview.targetPath,
		addedCount: preview.newRules.length,
		totalCount: combined.length,
	};
}
