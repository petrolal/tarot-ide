/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import {
	AgentKnowledgeQuerySource,
	CustomAgentProfile,
	resolveAgentKnowledgeResources,
	resolveAgentSkillResources,
	resolveConfinedAgentFileResources,
} from '../agents/customAgentService';
import { AttachedContext } from '../agents/types';
import { loadTarotIgnoreMatcher } from '../context/ignoreService';
import {
	collectClaudeDisallowedMcpTools,
	McpDeferredOAuthManager,
	partitionReadyAndPendingMcpServers,
	TarotMcpConfigService,
} from '../mcp/mcpConfigService';
import { resolveMemoryContext, TarotMemoryService } from '../memory/memoryService';
import { isTarotSafeModeActive } from '../permissions/safeMode';
import { matchPowersForPrompt, TarotPowersService } from '../powers/powersService';
import { resolveSkillsForPrompt, TarotSkillsService } from '../skills/skillsService';
import { formatOutputStyleContext, TarotSteeringService } from '../steering/steeringService';
import { TarotRecipeLoader } from '../workflows/recipeLoader';
import { buildUseWorkflowsContext, UseWorkflowsPolicyValue } from '../workflows/workflowViewHelpers';
import { TurnDiscoveryCache } from './turnDiscoveryCache';

export interface TurnContextDependencies {
	readonly steeringService: TarotSteeringService;
	readonly powersService: TarotPowersService;
	readonly skillsService: TarotSkillsService;
	readonly mcpConfigService: TarotMcpConfigService;
	readonly mcpOAuthManager?: McpDeferredOAuthManager;
	readonly discoveryCache?: TurnDiscoveryCache;
	readonly recipeLoader?: TarotRecipeLoader;
	/** KI-18: Optional local Knowledge Library (`TarotCrewService`) for `knowledge://` custom agent resources. */
	readonly crewService?: AgentKnowledgeQuerySource;
	/** KI-20: Optional local cross-session Markdown memory store. */
	readonly memoryService?: TarotMemoryService;
}

export interface TurnContextInput {
	readonly workspaceRoot?: string;
	readonly prompt: string;
	readonly activeProfile?: CustomAgentProfile;
	readonly activeFiles: readonly string[];
	readonly attachments: readonly AttachedContext[];
	readonly explicitSkillIds?: readonly string[];
	/** Active session Output Style ID (`M6.32`, resolved from `.tarot/steering/output-styles/`). */
	readonly outputStyleId?: string;
	/** M7.9: Runtime values of `tarot.workflows.enabled` and `tarot.workflows.useWorkflows`. */
	readonly workflowsEnabled?: boolean;
	readonly useWorkflows?: UseWorkflowsPolicyValue;
	/** KI-20: Runtime value of `tarot.memory.autoRecall` (defaults to `true`). */
	readonly memoryAutoRecall?: boolean;
}

export interface TurnContextResult {
	readonly systemContext?: string;
	readonly appliedSteering: readonly string[];
	/** KI-16: MCP tools blocked via `disabledTools` across enabled MCP servers. */
	readonly disabledMcpTools?: readonly string[];
}

/**
 * Assembles the per-turn `systemContext` (Custom Agent profile + workspace-confined `file://`
 * resources, Steering docs, keyword-activated Powers, progressive-disclosure Skills, and MCP
 * server summary) while strictly enforcing Workspace Trust for all `.tarot/` artifacts.
 */
export async function assembleTurnSystemContext(
	deps: TurnContextDependencies,
	input: TurnContextInput,
): Promise<TurnContextResult> {
	// M6.33: In Safe Mode, never read AGENTS.md, Steering, Powers, Skills, MCP, or custom agent resources from `.tarot/`.
	if (isTarotSafeModeActive()) {
		return { systemContext: undefined, appliedSteering: [] };
	}
	const isTrusted = vscode.workspace.isTrusted;
	const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

	const activeProfile = input.activeProfile;
	const ignoreMatcher = await loadTarotIgnoreMatcher(wsRoot);

	const resolvedResourcesPromise = (
		isTrusted && activeProfile && activeProfile.origin !== 'builtIn'
		&& activeProfile.resources && activeProfile.resources.length > 0 && input.workspaceRoot
	)
		? Promise.all([
			resolveConfinedAgentFileResources(activeProfile.resources, input.workspaceRoot, {
				isIgnored: rel => ignoreMatcher.isIgnored(rel),
			}),
			resolveAgentKnowledgeResources(activeProfile.resources, input.workspaceRoot, deps.crewService, {
				fallbackQuery: input.prompt,
				isIgnored: rel => ignoreMatcher.isIgnored(rel),
			}),
		]).then(([fileBlocks, knowledgeBlocks]) =>
			[...fileBlocks, ...knowledgeBlocks].map(b => `\n#### Resource: ${b.relativePath}\n${b.content}`),
		)
		: Promise.resolve([] as string[]);

	const [steeringResolution, discoveredPowers, resolvedResources, activeOutputStyle] = await Promise.all([
		isTrusted
			? deps.steeringService.resolveForTurn({
				workspaceRoot: wsRoot,
				prompt: input.prompt,
				activeFiles: [...input.activeFiles],
				attachments: [...input.attachments],
				trusted: isTrusted,
			})
			: Promise.resolve({ applied: [], formattedContext: undefined as string | undefined }),
		isTrusted && activeProfile?.includePowers !== false
			? (deps.discoveryCache
				? deps.discoveryCache.getPowers(deps.powersService, wsRoot, isTrusted)
				: deps.powersService.discover(wsRoot, isTrusted))
			: Promise.resolve(undefined),
		resolvedResourcesPromise,
		input.outputStyleId
			? deps.steeringService.resolveOutputStyle(input.outputStyleId, wsRoot, isTrusted)
			: Promise.resolve(undefined),
	]);

	const systemContextSections: string[] = [];
	if (activeProfile && activeProfile.origin !== 'builtIn') {
		const lines: string[] = [`### Active Custom Agent: ${activeProfile.name} (${activeProfile.origin})`];
		if (activeProfile.tools && activeProfile.tools.length > 0) {
			lines.push(`Allowed tools: ${activeProfile.tools.join(', ')}`);
		}
		if (activeProfile.excludedTools && activeProfile.excludedTools.length > 0) {
			lines.push(`Excluded tools (do not use): ${activeProfile.excludedTools.join(', ')}`);
		}
		if (activeProfile.prompt) {
			lines.push(activeProfile.prompt);
		}
		for (const block of resolvedResources) {
			if (block) {
				lines.push(block);
			}
		}
		systemContextSections.push(lines.join('\n'));
	}

	if (steeringResolution.formattedContext) {
		systemContextSections.push(steeringResolution.formattedContext);
	}

	if (deps.memoryService && input.memoryAutoRecall !== false) {
		const memories = await deps.memoryService.discover(wsRoot, isTrusted).catch(() => []);
		const recalled = resolveMemoryContext(memories, input.prompt);
		if (recalled.formattedContext) {
			systemContextSections.push(recalled.formattedContext);
		}
	}
	const ignoreNotice = ignoreMatcher.formatAdvisoryIgnoreNotice();
	if (ignoreNotice) {
		systemContextSections.push(ignoreNotice);
	}

	if (activeOutputStyle) {
		systemContextSections.push(formatOutputStyleContext(activeOutputStyle));
	}

	let disabledMcpTools: readonly string[] | undefined;
	if (isTrusted) {
		const powerActivation = discoveredPowers
			? matchPowersForPrompt(discoveredPowers, input.prompt)
			: { activePowers: [], skills: [], mcpServers: [] };
		if (powerActivation.summaryContext) {
			systemContextSections.push(powerActivation.summaryContext);
		}
		const [skills, mcpResult] = await Promise.all([
			deps.discoveryCache
				? deps.discoveryCache.getSkills(deps.skillsService, wsRoot, isTrusted, powerActivation.skills)
				: deps.skillsService.discover(wsRoot, isTrusted, powerActivation.skills),
			activeProfile?.includeMcpJson !== false
				? (deps.discoveryCache
					? deps.discoveryCache.getMcp(deps.mcpConfigService, wsRoot, isTrusted, powerActivation.mcpServers)
					: deps.mcpConfigService.discover(wsRoot, isTrusted, powerActivation.mcpServers))
				: Promise.resolve(undefined),
		]);
		const profileSkillIds = resolveAgentSkillResources(activeProfile?.resources, skills, wsRoot);
		const combinedSkillIds = [...(input.explicitSkillIds ?? []), ...profileSkillIds];
		const skillsResolution = resolveSkillsForPrompt(skills, input.prompt, {
			explicitSkillIds: combinedSkillIds.length > 0 ? combinedSkillIds : undefined,
		});
		if (skillsResolution.catalogContext) {
			systemContextSections.push(skillsResolution.catalogContext);
		}
		if (skillsResolution.activeContext) {
			systemContextSections.push(skillsResolution.activeContext);
		}
		if (mcpResult) {
			const partitioned = partitionReadyAndPendingMcpServers(
				mcpResult.servers,
				s => deps.mcpOAuthManager ? deps.mcpOAuthManager.getStatus(s) : (s.oauth?.required ? 'pending-sign-in' : 'none'),
			);
			if (partitioned.ready.length > 0) {
				systemContextSections.push(`Configured MCP Servers: ${partitioned.ready.map(s => `${s.name} (${s.transportSubtype ?? s.transport})`).join(', ')}`);
			}
			const disallowed = collectClaudeDisallowedMcpTools(partitioned.ready);
			if (disallowed.length > 0) {
				disabledMcpTools = disallowed;
				systemContextSections.push(`Disabled MCP Tools (do not call): ${disallowed.join(', ')}`);
			}
			const waiting = [...partitioned.pendingSignIn, ...partitioned.expired];
			if (waiting.length > 0) {
				systemContextSections.push(`MCP Servers Pending OAuth Sign-In (non-blocking, unavailable until signed in): ${waiting.map(s => s.name).join(', ')}`);
			}
		}
		if (deps.recipeLoader && input.workflowsEnabled && input.useWorkflows && input.useWorkflows !== 'onlyWhenAsked') {
			const discoveredRecipes = await deps.recipeLoader.discover(wsRoot, isTrusted).catch(() => undefined);
			const wfGuidance = discoveredRecipes
				? buildUseWorkflowsContext({
					workflowsEnabled: input.workflowsEnabled,
					useWorkflows: input.useWorkflows,
					recipes: discoveredRecipes.recipes.map(r => ({ name: r.name, description: r.recipe.description })),
				})
				: undefined;
			if (wfGuidance) {
				systemContextSections.push(wfGuidance);
			}
		}
	}

	const appliedSteering = [
		...steeringResolution.applied.map(item => item.label),
		...(activeOutputStyle ? [`output-style: ${activeOutputStyle.id}`] : []),
	];

	return {
		systemContext: systemContextSections.length > 0 ? systemContextSections.join('\n\n') : undefined,
		appliedSteering,
		disabledMcpTools,
	};
}
