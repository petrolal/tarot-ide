/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

export type SlashCommandCategory = 'workflow' | 'code' | 'session' | 'config' | 'dynamic';

export type SlashDynamicKind = 'agent' | 'skill' | 'steering';

export interface SlashCommandItem {
	/** Canonical slash token including leading `/`, e.g. `/review`. */
	readonly command: string;
	/** Short display name without leading `/`. */
	readonly name: string;
	/** Concise English description shown in the autocomplete popup and `/help`. */
	readonly description: string;
	readonly category: SlashCommandCategory;
	readonly categoryLabel: string;
	readonly aliases?: readonly string[];
	readonly takesArgs?: boolean;
	readonly dynamicKind?: SlashDynamicKind;
	readonly dynamicId?: string;
}

export interface SlashCommandDynamicSources {
	readonly agentProfiles?: readonly { readonly id: string; readonly name: string; readonly description?: string; readonly origin?: string }[];
	readonly skills?: readonly { readonly id: string; readonly name: string; readonly description?: string }[];
	readonly steeringDocs?: readonly { readonly id: string; readonly inclusion: string; readonly description?: string; readonly fileName: string }[];
}

export interface ParsedSlashInput {
	readonly rawCommand: string;
	readonly canonicalCommand: string;
	readonly args: string;
	readonly matchedItem?: SlashCommandItem;
}

export const SLASH_CATEGORY_LABELS: Readonly<Record<SlashCommandCategory, string>> = {
	workflow: 'Workflow & Modes',
	code: 'Code & Review',
	session: 'Session & Context',
	config: 'Config & Tools',
	dynamic: 'Agents, Skills & Steering',
};

export const SLASH_CATEGORY_ORDER: readonly SlashCommandCategory[] = [
	'workflow',
	'code',
	'session',
	'config',
	'dynamic',
];

export const BUILT_IN_SLASH_COMMANDS: readonly SlashCommandItem[] = [
	// Workflow & Modes
	{ command: '/spec', name: 'spec', description: 'Create a structured Feature or Bugfix Spec (EARS)', category: 'workflow', categoryLabel: SLASH_CATEGORY_LABELS.workflow },
	{ command: '/quick-spec', name: 'quick-spec', description: 'Generate a streamlined Quick Spec for focused tasks', category: 'workflow', categoryLabel: SLASH_CATEGORY_LABELS.workflow },
	{ command: '/generate-spec', name: 'generate-spec', description: 'Convert the current chat session into a formal Spec', category: 'workflow', categoryLabel: SLASH_CATEGORY_LABELS.workflow },
	{ command: '/bugfix', name: 'bugfix', description: 'Start a Bugfix Spec with Current/Expected/Unchanged EARS', category: 'workflow', categoryLabel: SLASH_CATEGORY_LABELS.workflow },
	{ command: '/plan', name: 'plan', description: 'Switch to Plan Mode (read-only analysis & design)', category: 'workflow', categoryLabel: SLASH_CATEGORY_LABELS.workflow },
	{ command: '/vibe', name: 'vibe', description: 'Switch to Vibe Mode (direct iterative coding)', category: 'workflow', categoryLabel: SLASH_CATEGORY_LABELS.workflow },
	{ command: '/workflow', name: 'workflow', description: 'Run a multi-agent Workflow Recipe', category: 'workflow', categoryLabel: SLASH_CATEGORY_LABELS.workflow, aliases: ['/workflow-run'] },
	{ command: '/focus', name: 'focus', description: 'Toggle 3-pane Agent Focus Mode', category: 'workflow', categoryLabel: SLASH_CATEGORY_LABELS.workflow },
	{ command: '/compare', name: 'compare', description: 'Run the same prompt across 2–3 local CLIs in isolated worktrees and compare diffs', category: 'workflow', categoryLabel: SLASH_CATEGORY_LABELS.workflow, aliases: ['/run-on-all'], takesArgs: true },

	// Code & Review
	{ command: '/review', name: 'review', description: 'Review current #Git Diff and #Problems', category: 'code', categoryLabel: SLASH_CATEGORY_LABELS.code },
	{ command: '/diff', name: 'diff', description: 'Open pending inline review or workspace Git diff', category: 'code', categoryLabel: SLASH_CATEGORY_LABELS.code },
	{ command: '/rewind', name: 'rewind', description: 'Jump back to an earlier turn (Fork or Restore Checkpoint)', category: 'code', categoryLabel: SLASH_CATEGORY_LABELS.code, takesArgs: true },
	{ command: '/undo', name: 'undo', description: 'Restore files from the most recent turn checkpoint', category: 'code', categoryLabel: SLASH_CATEGORY_LABELS.code },

	// Session & Context
	{ command: '/compact', name: 'compact', description: 'Summarize and compact conversation context', category: 'session', categoryLabel: SLASH_CATEGORY_LABELS.session, takesArgs: true },
	{ command: '/recap', name: 'recap', description: 'Show a concise local recap of the active session', category: 'session', categoryLabel: SLASH_CATEGORY_LABELS.session },
	{ command: '/context', name: 'context', description: 'Attach files, diff, problems, or specs (# context)', category: 'session', categoryLabel: SLASH_CATEGORY_LABELS.session },
	{ command: '/clear', name: 'clear', description: 'Start a fresh chat session', category: 'session', categoryLabel: SLASH_CATEGORY_LABELS.session },
	{ command: '/export', name: 'export', description: 'Export active session transcript (ZIP, Markdown, or JSON)', category: 'session', categoryLabel: SLASH_CATEGORY_LABELS.session },
	{ command: '/help', name: 'help', description: 'List all available slash commands', category: 'session', categoryLabel: SLASH_CATEGORY_LABELS.session },

	// Config & Tools
	{ command: '/model', name: 'model', description: 'Switch the active model for the current agent', category: 'config', categoryLabel: SLASH_CATEGORY_LABELS.config, takesArgs: true },
	{ command: '/output-style', name: 'output-style', description: 'Switch active response persona for this session (e.g. concise, teaching, strict-tdd, off)', category: 'config', categoryLabel: SLASH_CATEGORY_LABELS.config, aliases: ['/style'], takesArgs: true },
	{ command: '/permissions', name: 'permissions', description: 'Open Tarot permissions policy (permissions.yaml)', category: 'config', categoryLabel: SLASH_CATEGORY_LABELS.config },
	{ command: '/hook', name: 'hook', description: 'Open or create an Agent Hook (.tarot/hooks/)', category: 'config', categoryLabel: SLASH_CATEGORY_LABELS.config },
	{ command: '/schedule', name: 'schedule', description: 'Open or create a Scheduled Cron Job', category: 'config', categoryLabel: SLASH_CATEGORY_LABELS.config },
	{ command: '/mcp', name: 'mcp', description: 'Open MCP servers configuration (mcp.json)', category: 'config', categoryLabel: SLASH_CATEGORY_LABELS.config },
	{ command: '/steering', name: 'steering', description: 'Generate or update foundational Steering docs', category: 'config', categoryLabel: SLASH_CATEGORY_LABELS.config },
	{ command: '/memory', name: 'memory', description: 'Save or manage local cross-session Markdown memory (.tarot/memory/)', category: 'config', categoryLabel: SLASH_CATEGORY_LABELS.config, takesArgs: true },
	{ command: '/upgrade-agent', name: 'upgrade-agent', description: 'Upgrade legacy custom agent JSON files into .tarot/agents/', category: 'config', categoryLabel: SLASH_CATEGORY_LABELS.config, takesArgs: true },
];

/**
 * Builds the complete, deduplicated slash command catalog combining built-in commands
 * and dynamically discovered Custom Agents, Skills, and Manual/Auto Steering docs.
 */
export function buildSlashCommandCatalog(sources: SlashCommandDynamicSources = {}): SlashCommandItem[] {
	const items: SlashCommandItem[] = [...BUILT_IN_SLASH_COMMANDS];
	const seen = new Set<string>();
	for (const item of items) {
		seen.add(item.command.toLowerCase());
		for (const alias of item.aliases ?? []) {
			seen.add(alias.toLowerCase());
		}
	}

	// Custom agents (non-built-in profiles) invocable via `/<profile-id>`
	for (const profile of sources.agentProfiles ?? []) {
		if (profile.origin === 'builtIn') {
			continue;
		}
		const cmd = `/${profile.id}`.toLowerCase();
		if (seen.has(cmd)) {
			continue;
		}
		seen.add(cmd);
		items.push({
			command: `/${profile.id}`,
			name: profile.id,
			description: profile.description ? `[agent] ${profile.description}` : `[agent] Switch to ${profile.name}`,
			category: 'dynamic',
			categoryLabel: SLASH_CATEGORY_LABELS.dynamic,
			takesArgs: true,
			dynamicKind: 'agent',
			dynamicId: profile.id,
		});
	}

	// Skills invocable via `/<skill-id>`
	for (const skill of sources.skills ?? []) {
		const cmd = `/${skill.id}`.toLowerCase();
		if (seen.has(cmd)) {
			continue;
		}
		seen.add(cmd);
		items.push({
			command: `/${skill.id}`,
			name: skill.id,
			description: skill.description ? `[skill] ${skill.description}` : `[skill] ${skill.name}`,
			category: 'dynamic',
			categoryLabel: SLASH_CATEGORY_LABELS.dynamic,
			takesArgs: true,
			dynamicKind: 'skill',
			dynamicId: skill.id,
		});
	}

	// Manual and auto steering docs invocable via `/<steering-id>`
	for (const doc of sources.steeringDocs ?? []) {
		if (doc.inclusion !== 'manual' && doc.inclusion !== 'auto') {
			continue;
		}
		const cmd = `/${doc.id}`.toLowerCase();
		if (seen.has(cmd)) {
			continue;
		}
		seen.add(cmd);
		items.push({
			command: `/${doc.id}`,
			name: doc.id,
			description: doc.description ? `[steering] ${doc.description}` : `[steering] ${doc.fileName}`,
			category: 'dynamic',
			categoryLabel: SLASH_CATEGORY_LABELS.dynamic,
			takesArgs: true,
			dynamicKind: 'steering',
			dynamicId: doc.id,
		});
	}

	return items;
}

/**
 * Computes a fuzzy match score (higher is better; `0` means no match) for a slash command
 * against a user query (with or without leading `/`).
 */
export function scoreSlashCommandMatch(item: SlashCommandItem, rawQuery: string): number {
	const cleaned = rawQuery.trim().toLowerCase().replace(/^\/+/, '');
	if (!cleaned) {
		return 1;
	}

	const name = item.name.toLowerCase();
	if (name === cleaned) {
		return 1000;
	}
	if (name.startsWith(cleaned)) {
		return 800 - (name.length - cleaned.length);
	}
	for (const alias of item.aliases ?? []) {
		const aliasName = alias.toLowerCase().replace(/^\/+/, '');
		if (aliasName === cleaned) {
			return 950;
		}
		if (aliasName.startsWith(cleaned)) {
			return 750 - (aliasName.length - cleaned.length);
		}
	}
	const subIdx = name.indexOf(cleaned);
	if (subIdx !== -1) {
		return 600 - subIdx * 5;
	}

	// Ordered fuzzy subsequence match on command name
	let qi = 0;
	let consecutive = 0;
	let maxConsecutive = 0;
	for (let i = 0; i < name.length && qi < cleaned.length; i++) {
		if (name[i] === cleaned[qi]) {
			qi++;
			consecutive++;
			if (consecutive > maxConsecutive) {
				maxConsecutive = consecutive;
			}
		} else {
			consecutive = 0;
		}
	}
	if (qi === cleaned.length) {
		return 400 + maxConsecutive * 10 - (name.length - cleaned.length);
	}

	// Description substring match
	const desc = item.description.toLowerCase();
	if (desc.includes(cleaned)) {
		return 200;
	}

	return 0;
}

/**
 * Filters and ranks slash commands against a query string.
 * When `query` is empty (or just `/`), preserves the canonical category ordering.
 */
export function filterSlashCommands(
	commands: readonly SlashCommandItem[],
	query: string,
): SlashCommandItem[] {
	const cleaned = query.trim().replace(/^\/+/, '');
	if (!cleaned) {
		return [...commands];
	}

	return commands
		.map((item, idx) => ({ item, score: scoreSlashCommandMatch(item, cleaned), idx }))
		.filter(entry => entry.score > 0)
		.sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
		.map(entry => entry.item);
}

/**
 * Parses raw chat input starting with `/` and resolves canonical command + aliases against the catalog.
 */
export function resolveSlashInput(
	rawInput: string,
	commands: readonly SlashCommandItem[] = BUILT_IN_SLASH_COMMANDS,
): ParsedSlashInput | undefined {
	const trimmed = rawInput.trim();
	if (!trimmed.startsWith('/')) {
		return undefined;
	}
	const spaceIdx = trimmed.search(/\s/);
	const rawCommand = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
	const args = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();
	if (rawCommand === '/') {
		return undefined;
	}

	const matchedItem = commands.find(
		item => item.command.toLowerCase() === rawCommand
			|| (item.aliases ?? []).some(a => a.toLowerCase() === rawCommand),
	);

	return {
		rawCommand,
		canonicalCommand: matchedItem ? matchedItem.command.toLowerCase() : rawCommand,
		args,
		matchedItem,
	};
}

/**
 * Formats a Markdown help summary of all slash commands grouped by category for `/help`.
 */
export function formatSlashHelpMarkdown(commands: readonly SlashCommandItem[]): string {
	const lines: string[] = ['### Available Slash Commands', ''];
	for (const category of SLASH_CATEGORY_ORDER) {
		const group = commands.filter(c => c.category === category);
		if (group.length === 0) {
			continue;
		}
		lines.push(`**${SLASH_CATEGORY_LABELS[category]}**`);
		for (const item of group) {
			const aliasSuffix = item.aliases && item.aliases.length > 0 ? ` *(alias: ${item.aliases.join(', ')})*` : '';
			lines.push(`- \`${item.command}\` — ${item.description}${aliasSuffix}`);
		}
		lines.push('');
	}
	return lines.join('\n').trim();
}
