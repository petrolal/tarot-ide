/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { isTarotSafeModeActive } from '../permissions/safeMode';
import { McpScope, McpTransport, RawMcpServerEntry, TarotMcpConfigService } from './mcpConfigService';

export interface McpCatalogEntry {
	readonly id: string;
	readonly name: string;
	readonly description: string;
	readonly category?: string;
	readonly approvedBy?: string;
	readonly transport: McpTransport;
	readonly command?: string;
	readonly args?: readonly string[];
	readonly env?: Readonly<Record<string, string>>;
	readonly url?: string;
	readonly headers?: Readonly<Record<string, string>>;
	readonly autoApprove?: readonly string[];
}

export interface ParsedMcpCatalog {
	readonly team?: string;
	readonly entries: McpCatalogEntry[];
	readonly errors: readonly string[];
}

export interface McpCatalogDiscoveryResult extends ParsedMcpCatalog {
	readonly catalogPath?: string;
	readonly exists: boolean;
}

export interface McpCatalogInstallResult {
	readonly ok: boolean;
	readonly filePath?: string;
	readonly alreadyExists?: boolean;
	readonly error?: string;
}

const CATALOG_SERVER_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

function asStringRecord(value: unknown): Record<string, string> | undefined {
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		return undefined;
	}
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
		if (typeof v === 'string') {
			out[k] = v;
		}
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

function isAllowedCatalogServerUrl(rawUrl: string): boolean {
	try {
		const parsed = new URL(rawUrl);
		if (parsed.protocol === 'https:') {
			return true;
		}
		if (parsed.protocol === 'http:') {
			const host = parsed.hostname.toLowerCase();
			return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
		}
		return false;
	} catch {
		return false;
	}
}

/**
 * Parses a workspace-local `.tarot/settings/mcp-catalog.json` file (M6.27).
 * Rejects external registry delegation (`remoteUrl` / `registryUrl` / `marketplaceUrl`) so the
 * catalog stays strictly workspace/team-owned with zero external marketplace dependency (AGENTS.md §2c).
 * Pure — unit-testable.
 */
export function parseMcpCatalogJson(raw: unknown, sourceFile: string): ParsedMcpCatalog {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return { entries: [], errors: [`${sourceFile}: root must be a JSON object.`] };
	}

	const root = raw as Record<string, unknown>;
	const errors: string[] = [];

	// Privacy invariant (AGENTS.md §2c / M6.27 DoD): never delegate to external third-party marketplaces.
	for (const forbiddenKey of ['remoteUrl', 'registryUrl', 'marketplaceUrl', 'externalRegistry']) {
		if (root[forbiddenKey] !== undefined) {
			errors.push(`${sourceFile}: "${forbiddenKey}" is not allowed; MCP catalogs must be self-contained in .tarot/settings/mcp-catalog.json.`);
		}
	}

	const team = typeof root.team === 'string' && root.team.trim() ? root.team.trim() : undefined;
	const rawServers = root.servers ?? root.mcpServers;
	if (rawServers === undefined) {
		return { team, entries: [], errors };
	}

	const pairs: Array<{ id: string; obj: unknown }> = [];
	if (Array.isArray(rawServers)) {
		for (const item of rawServers) {
			if (!item || typeof item !== 'object' || Array.isArray(item)) {
				errors.push(`${sourceFile}: each catalog server entry must be an object.`);
				continue;
			}
			const rec = item as Record<string, unknown>;
			const id = typeof rec.id === 'string' ? rec.id.trim() : (typeof rec.name === 'string' ? rec.name.trim() : '');
			pairs.push({ id, obj: rec });
		}
	} else if (rawServers && typeof rawServers === 'object') {
		for (const [id, item] of Object.entries(rawServers as Record<string, unknown>)) {
			pairs.push({ id: id.trim(), obj: item });
		}
	} else {
		errors.push(`${sourceFile}: "servers" must be an array or an object map.`);
		return { team, entries: [], errors };
	}

	const entries: McpCatalogEntry[] = [];
	const seenIds = new Set<string>();

	for (const { id, obj } of pairs) {
		if (!id || !CATALOG_SERVER_ID_RE.test(id)) {
			errors.push(`${sourceFile}: invalid or missing catalog server id "${id}".`);
			continue;
		}
		const key = id.toLowerCase();
		if (seenIds.has(key)) {
			errors.push(`${sourceFile}: duplicate catalog server id "${id}".`);
			continue;
		}
		if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
			errors.push(`${sourceFile}: catalog server "${id}" must be an object.`);
			continue;
		}
		const rec = obj as Record<string, unknown>;
		const command = typeof rec.command === 'string' && rec.command.trim() ? rec.command.trim() : undefined;
		const url = typeof rec.url === 'string' && rec.url.trim() ? rec.url.trim() : undefined;
		if (!command && !url) {
			errors.push(`${sourceFile}: catalog server "${id}" must specify either "command" (stdio) or "url" (remote).`);
			continue;
		}
		if (url && !isAllowedCatalogServerUrl(url)) {
			errors.push(`${sourceFile}: catalog server "${id}" has disallowed URL "${url}" (only https:// or localhost http:// is permitted).`);
			continue;
		}
		const args = Array.isArray(rec.args) ? rec.args.filter((a): a is string => typeof a === 'string') : undefined;
		const autoApprove = Array.isArray(rec.autoApprove) ? rec.autoApprove.filter((a): a is string => typeof a === 'string') : undefined;

		seenIds.add(key);
		entries.push({
			id,
			name: typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : id,
			description: typeof rec.description === 'string' && rec.description.trim()
				? rec.description.trim()
				: `${url ? 'Remote' : 'Local stdio'} MCP server`,
			category: typeof rec.category === 'string' && rec.category.trim() ? rec.category.trim() : undefined,
			approvedBy: typeof rec.approvedBy === 'string' && rec.approvedBy.trim() ? rec.approvedBy.trim() : undefined,
			transport: url ? 'remote' : 'stdio',
			command,
			args,
			env: asStringRecord(rec.env),
			url,
			headers: asStringRecord(rec.headers),
			autoApprove,
		});
	}

	return {
		team,
		entries: entries.sort((a, b) => a.id.localeCompare(b.id)),
		errors,
	};
}

/** Converts one curated catalog entry into a clean `mcp.json` server object without secret leakage. */
export function catalogEntryToMcpServerEntry(entry: McpCatalogEntry): RawMcpServerEntry {
	if (entry.transport === 'remote' && entry.url) {
		return {
			url: entry.url,
			...(entry.headers ? { headers: { ...entry.headers } } : {}),
			...(entry.autoApprove && entry.autoApprove.length > 0 ? { autoApprove: [...entry.autoApprove] } : {}),
			enabled: true,
		};
	}
	return {
		command: entry.command,
		...(entry.args && entry.args.length > 0 ? { args: [...entry.args] } : {}),
		...(entry.env ? { env: { ...entry.env } } : {}),
		...(entry.autoApprove && entry.autoApprove.length > 0 ? { autoApprove: [...entry.autoApprove] } : {}),
		enabled: true,
	};
}

/**
 * Internal Workspace/Team MCP Marketplace service (`M6.27`):
 * - Reads curated team-approved MCP servers **exclusively** from `<workspaceRoot>/.tarot/settings/mcp-catalog.json`
 *   (never from remote third-party marketplaces).
 * - Strictly enforces `trusted === true` and `!isTarotSafeModeActive()`.
 * - Installs only **one explicitly chosen server at a time** (always opt-in, never auto-installed).
 */
export class TarotMcpCatalogService {
	getCatalogPath(workspaceRoot: string): string {
		const rootAbs = path.resolve(workspaceRoot);
		return path.join(rootAbs, '.tarot', 'settings', 'mcp-catalog.json');
	}

	async discoverCatalog(
		workspaceRoot: string | undefined,
		trusted: boolean,
	): Promise<McpCatalogDiscoveryResult> {
		if (!workspaceRoot || !trusted || isTarotSafeModeActive()) {
			return { exists: false, entries: [], errors: [] };
		}
		const catalogPath = this.getCatalogPath(workspaceRoot);
		let rawText: string;
		try {
			rawText = await fs.readFile(catalogPath, 'utf8');
		} catch {
			return { catalogPath, exists: false, entries: [], errors: [] };
		}

		try {
			const parsed = parseMcpCatalogJson(JSON.parse(rawText), catalogPath);
			return {
				catalogPath,
				exists: true,
				team: parsed.team,
				entries: parsed.entries,
				errors: parsed.errors,
			};
		} catch (err) {
			return {
				catalogPath,
				exists: true,
				entries: [],
				errors: [`${catalogPath}: ${err instanceof Error ? err.message : String(err)}`],
			};
		}
	}

	/**
	 * Opt-in installation of **one single** server from the workspace team catalog into the
	 * developer's chosen `mcp.json` (`global` or `workspace`). Never bulk-installs.
	 */
	async installServerEntry(
		entry: McpCatalogEntry,
		targetScope: McpScope,
		workspaceRoot: string | undefined,
		trusted: boolean,
		mcpConfigService: TarotMcpConfigService,
		options?: { readonly overwrite?: boolean },
	): Promise<McpCatalogInstallResult> {
		if (!trusted || isTarotSafeModeActive()) {
			return { ok: false, error: 'Workspace must be trusted and not in Safe Mode to install MCP catalog servers.' };
		}
		if (targetScope === 'workspace' && !workspaceRoot) {
			return { ok: false, error: 'A workspace folder is required to install into workspace mcp.json.' };
		}
		const targetFile = targetScope === 'workspace'
			? mcpConfigService.getWorkspaceMcpConfigPath(workspaceRoot!)
			: mcpConfigService.getGlobalMcpConfigPath();

		const rawEntry = catalogEntryToMcpServerEntry(entry);
		const res = await mcpConfigService.upsertServer(targetFile, entry.id, rawEntry, {
			overwrite: options?.overwrite,
		});
		if (res.alreadyExists) {
			return { ok: false, alreadyExists: true, filePath: res.filePath, error: `MCP server "${entry.id}" is already installed in ${res.filePath}.` };
		}
		return { ok: res.installed, filePath: res.filePath };
	}

	/** Creates a starter `.tarot/settings/mcp-catalog.json` template in the workspace (does not overwrite). */
	async ensureStarterCatalogTemplate(workspaceRoot: string): Promise<string> {
		const catalogPath = this.getCatalogPath(workspaceRoot);
		try {
			await fs.access(catalogPath);
			return catalogPath;
		} catch {
			// Create new template below
		}
		await fs.mkdir(path.dirname(catalogPath), { recursive: true });
		const template = {
			version: '1',
			team: path.basename(path.resolve(workspaceRoot)),
			servers: [
				{
					id: 'filesystem-docs',
					name: 'Workspace Docs MCP',
					description: 'Servidor MCP local aprovado pelo time para consulta somente leitura de documentação.',
					category: 'docs',
					approvedBy: 'team',
					command: 'npx',
					args: ['-y', '@modelcontextprotocol/server-filesystem', './docs'],
				},
			],
		};
		await fs.writeFile(catalogPath, JSON.stringify(template, null, 2) + '\n', 'utf8');
		return catalogPath;
	}
}
