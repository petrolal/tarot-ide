/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { TarotMcpConfigService } from '../mcp/mcpConfigService';
import { TarotPowersService } from '../powers/powersService';
import { TarotSkillsService } from '../skills/skillsService';

export type DiscoveryCacheBucket = 'powers' | 'skills' | 'mcp';

type PowersDiscoverResult = Awaited<ReturnType<TarotPowersService['discover']>>;
type SkillsDiscoverResult = Awaited<ReturnType<TarotSkillsService['discover']>>;
type McpDiscoverResult = Awaited<ReturnType<TarotMcpConfigService['discover']>>;
type ExtraSkillsArg = Parameters<TarotSkillsService['discover']>[2];
type ExtraMcpServersArg = Parameters<TarotMcpConfigService['discover']>[2];

function makeScopeKey(workspaceRoot: string | undefined, trusted: boolean, extraKey = ''): string {
	return `${workspaceRoot ?? '__global__'}::${trusted ? '1' : '0'}::${extraKey}`;
}

/**
 * In-memory per-workspace cache for `.tarot/{powers,skills,settings/mcp.json}` discovery
 * across consecutive chat turns (TD-21). Invalidated by a `FileSystemWatcher` and workspace
 * trust/folder change events in `TarotAgentPanelProvider`.
 *
 * Pure (no `vscode` dependency) so it can be unit-tested directly with `node --test`.
 */
export class TurnDiscoveryCache {
	private readonly powersCache = new Map<string, Promise<PowersDiscoverResult>>();
	private readonly skillsCache = new Map<string, Promise<SkillsDiscoverResult>>();
	private readonly mcpCache = new Map<string, Promise<McpDiscoverResult>>();

	getPowers(
		service: Pick<TarotPowersService, 'discover'>,
		workspaceRoot: string | undefined,
		trusted: boolean,
	): Promise<PowersDiscoverResult> {
		const key = makeScopeKey(workspaceRoot, trusted);
		let entry = this.powersCache.get(key);
		if (!entry) {
			entry = service.discover(workspaceRoot, trusted).catch(err => {
				this.powersCache.delete(key);
				throw err;
			});
			this.powersCache.set(key, entry);
		}
		return entry;
	}

	getSkills(
		service: Pick<TarotSkillsService, 'discover'>,
		workspaceRoot: string | undefined,
		trusted: boolean,
		extraSkills?: ExtraSkillsArg,
	): Promise<SkillsDiscoverResult> {
		const extraKey = (extraSkills ?? []).map(s => `${s.id}:${s.name}`).join('|');
		const key = makeScopeKey(workspaceRoot, trusted, extraKey);
		let entry = this.skillsCache.get(key);
		if (!entry) {
			entry = service.discover(workspaceRoot, trusted, extraSkills).catch(err => {
				this.skillsCache.delete(key);
				throw err;
			});
			this.skillsCache.set(key, entry);
		}
		return entry;
	}

	getMcp(
		service: Pick<TarotMcpConfigService, 'discover'>,
		workspaceRoot: string | undefined,
		trusted: boolean,
		extraServers?: ExtraMcpServersArg,
	): Promise<McpDiscoverResult> {
		const extraKey = (extraServers ?? []).map(s => `${s.name}:${s.transport}:${s.enabled ? '1' : '0'}`).join('|');
		const key = makeScopeKey(workspaceRoot, trusted, extraKey);
		let entry = this.mcpCache.get(key);
		if (!entry) {
			entry = service.discover(workspaceRoot, trusted, extraServers).catch(err => {
				this.mcpCache.delete(key);
				throw err;
			});
			this.mcpCache.set(key, entry);
		}
		return entry;
	}

	invalidate(bucket?: DiscoveryCacheBucket): void {
		if (!bucket || bucket === 'powers') {
			this.powersCache.clear();
		}
		if (!bucket || bucket === 'skills') {
			this.skillsCache.clear();
		}
		if (!bucket || bucket === 'mcp') {
			this.mcpCache.clear();
		}
	}

	/** Invalidates the appropriate bucket(s) based on a changed file path under `.tarot/`. */
	invalidateForPath(fsPath: string): void {
		const norm = fsPath.replace(/\\/g, '/');
		if (norm.includes('/.tarot/powers/')) {
			// Powers can contribute bundled skills and MCP servers, so invalidate all three.
			this.invalidate();
		} else if (norm.includes('/.tarot/skills/')) {
			this.invalidate('skills');
		} else if (norm.endsWith('/.tarot/settings/mcp.json')) {
			this.invalidate('mcp');
		} else {
			this.invalidate();
		}
	}
}
