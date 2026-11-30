/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { BUILT_IN_AGENT_PROFILES, CustomAgentProfile } from '../agents/customAgentService';
import { buildSlashCommandCatalog, BUILT_IN_SLASH_COMMANDS, SlashCommandItem } from '../commands/slashCommandRegistry';

export interface ManualSteeringCommand {
	readonly command: string;
	readonly id: string;
	readonly description: string;
}

export interface DynamicCatalogSnapshot {
	readonly agentProfiles: CustomAgentProfile[];
	readonly manualSteeringCommands: ManualSteeringCommand[];
	readonly slashCommands: SlashCommandItem[];
}

export interface DynamicCatalogSkillItem {
	readonly id: string;
	readonly name: string;
	readonly description?: string;
}

export interface DynamicCatalogSteeringItem {
	readonly id: string;
	readonly inclusion: string;
	readonly description?: string;
	readonly fileName: string;
}

export interface DynamicCatalogDependencies {
	discoverCustomAgents(workspaceRoot: string | undefined, trusted: boolean): Promise<CustomAgentProfile[]>;
	discoverSkills(workspaceRoot: string | undefined, trusted: boolean): Promise<readonly DynamicCatalogSkillItem[]>;
	discoverSteering(workspaceRoot: string | undefined): Promise<readonly DynamicCatalogSteeringItem[]>;
}

/**
 * Resolves the dynamic catalogs shown in the Agent Panel (Custom Agent profiles,
 * `/skill` commands, and `/steering` manual/auto commands) while enforcing Workspace Trust
 * and deduplicating slash command IDs (skills take precedence over steering docs).
 */
export async function resolveDynamicCatalogs(
	deps: DynamicCatalogDependencies,
	options: { workspaceRoot?: string; trusted: boolean },
): Promise<DynamicCatalogSnapshot> {
	if (!options.trusted) {
		return {
			agentProfiles: [...BUILT_IN_AGENT_PROFILES],
			manualSteeringCommands: [],
			slashCommands: [...BUILT_IN_SLASH_COMMANDS],
		};
	}

	const [agentProfiles, skills, docs] = await Promise.all([
		deps.discoverCustomAgents(options.workspaceRoot, options.trusted),
		deps.discoverSkills(options.workspaceRoot, options.trusted),
		deps.discoverSteering(options.workspaceRoot),
	]);

	const seen = new Set<string>();
	const manualSteeringCommands: ManualSteeringCommand[] = [];

	// Skills invoked via `/<id>` (M3.8b)
	for (const skill of skills) {
		const key = skill.id.toLowerCase();
		if (seen.has(key)) {
			continue;
		}
		seen.add(key);
		manualSteeringCommands.push({
			command: `/${skill.id}`,
			id: skill.id,
			description: skill.description ? `[skill] ${skill.description}` : `[skill] ${skill.name}`,
		});
	}

	// Manual and auto steering docs invoked via `/<id>` (M3.8b)
	for (const doc of docs) {
		if (doc.inclusion !== 'manual' && doc.inclusion !== 'auto') {
			continue;
		}
		const key = doc.id.toLowerCase();
		if (seen.has(key)) {
			continue;
		}
		seen.add(key);
		manualSteeringCommands.push({
			command: `/${doc.id}`,
			id: doc.id,
			description: doc.description || doc.fileName,
		});
	}

	return {
		agentProfiles,
		manualSteeringCommands,
		slashCommands: buildSlashCommandCatalog({
			agentProfiles,
			skills,
			steeringDocs: docs,
		}),
	};
}
