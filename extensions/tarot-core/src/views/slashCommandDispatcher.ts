/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { AgentMode, AttachedContext, ContextProviderKind } from '../agents/types';
import {
	BUILT_IN_SLASH_COMMANDS,
	formatSlashHelpMarkdown,
	resolveSlashInput,
	SlashCommandItem,
} from '../commands/slashCommandRegistry';

export interface ParsedSlashCommand {
	readonly command: string;
	readonly args: string;
}

export interface SlashSkillEntry {
	readonly id: string;
	readonly name: string;
}

export interface SlashSteeringEntry {
	readonly id: string;
	readonly inclusion: string;
	readonly fileName: string;
	readonly filePath: string;
	readonly body: string;
}

export interface SlashAgentProfileEntry {
	readonly id: string;
	readonly name: string;
	readonly origin?: string;
}

export interface SlashRunPromptOptions {
	readonly displayPrompt?: string;
	readonly explicitSkillIds?: string[];
}

export interface SlashCommandHost {
	readonly isTrusted: boolean;
	readonly workspaceRoot?: string;
	readonly slashCommands?: readonly SlashCommandItem[];
	readonly agentProfiles?: readonly SlashAgentProfileEntry[];
	executeCommand(commandId: string, ...args: unknown[]): Promise<void>;
	generateSpecFromActiveSession(): Promise<void>;
	setMode(mode: AgentMode): Promise<void>;
	toggleAgentFocusMode(): Promise<void>;
	clearSession(): void;
	resolveContextProvider(kind: ContextProviderKind): Promise<AttachedContext | undefined>;
	addAttachment(attachment: AttachedContext): void;
	runPrompt(prompt: string, options?: SlashRunPromptOptions): Promise<unknown>;
	discoverSkills(workspaceRoot: string | undefined, trusted: boolean): Promise<readonly SlashSkillEntry[]>;
	discoverSteering(workspaceRoot: string | undefined): Promise<readonly SlashSteeringEntry[]>;
	selectAgentProfile?(profileId: string): Promise<void>;
	openDiff?(): Promise<void>;
	rewindSession?(turnArg?: string): Promise<void>;
	undoLastCheckpoint?(): Promise<void>;
	compactSession?(guidance?: string): Promise<void>;
	recapSession?(): Promise<void>;
	openContextPicker?(): Promise<void>;
	exportSession?(): Promise<void>;
	showHelp?(markdown: string): Promise<void>;
	pickModel?(modelArg?: string): Promise<void>;
	selectOutputStyle?(styleArg?: string): Promise<void>;
	runMultiCliCompare?(prompt?: string): Promise<void>;
}

/**
 * Splits a raw slash-command input into its normalized lowercase command token
 * (including the leading `/`) and trimmed argument tail.
 */
export function parseSlashCommand(rawCmd: string): ParsedSlashCommand | undefined {
	const resolved = resolveSlashInput(rawCmd, BUILT_IN_SLASH_COMMANDS);
	if (!resolved) {
		return undefined;
	}
	return { command: resolved.canonicalCommand, args: resolved.args };
}

/**
 * Dispatches built-in and dynamically discovered (`/<agent>`, `/<skill>`, `/<steering>`)
 * slash commands without coupling routing logic to VS Code UI internals (TD-17 + M6.2).
 */
export async function dispatchSlashCommand(rawCmd: string, host: SlashCommandHost): Promise<boolean> {
	const catalog = host.slashCommands ?? BUILT_IN_SLASH_COMMANDS;
	const resolved = resolveSlashInput(rawCmd, catalog);
	if (!resolved) {
		return false;
	}
	const { canonicalCommand: command, args } = resolved;

	switch (command) {
		// Workflow & Modes
		case '/spec':
			await host.executeCommand('tarot.specs.create');
			return true;
		case '/quick-spec':
			await host.executeCommand('tarot.specs.quickSpec');
			return true;
		case '/generate-spec':
			await host.generateSpecFromActiveSession();
			return true;
		case '/bugfix':
			await host.executeCommand('tarot.specs.create', 'bugfix');
			return true;
		case '/plan':
			await host.setMode('plan');
			return true;
		case '/vibe':
			await host.setMode('vibe');
			return true;
		case '/workflow':
		case '/workflow-run':
			await host.executeCommand('tarot.workflows.run');
			return true;
		case '/focus':
			await host.toggleAgentFocusMode();
			return true;
		case '/compare':
		case '/run-on-all':
			if (host.runMultiCliCompare) {
				await host.runMultiCliCompare(args || undefined);
			} else {
				await host.executeCommand('tarot.agents.runOnAll');
			}
			return true;

		// Code & Review
		case '/review': {
			const [diffAtt, probAtt] = await Promise.all([
				host.resolveContextProvider('gitDiff'),
				host.resolveContextProvider('problems'),
			]);
			if (diffAtt) {
				host.addAttachment(diffAtt);
			}
			if (probAtt) {
				host.addAttachment(probAtt);
			}
			await host.runPrompt('Revise as alterações atuais (#Git Diff) e quaisquer erros em #Problems. Aponte bugs, riscos de segurança e melhorias objetivas.');
			return true;
		}
		case '/diff':
			if (host.openDiff) {
				await host.openDiff();
			} else {
				await host.executeCommand('tarot.review.open');
			}
			return true;
		case '/rewind':
			if (host.rewindSession) {
				await host.rewindSession(args || undefined);
				return true;
			}
			return false;
		case '/undo':
			if (host.undoLastCheckpoint) {
				await host.undoLastCheckpoint();
				return true;
			}
			return false;

		// Session & Context
		case '/compact':
			if (host.compactSession) {
				await host.compactSession(args || undefined);
				return true;
			}
			return false;
		case '/recap':
			if (host.recapSession) {
				await host.recapSession();
				return true;
			}
			return false;
		case '/context':
			if (host.openContextPicker) {
				await host.openContextPicker();
				return true;
			}
			return false;
		case '/clear':
			host.clearSession();
			return true;
		case '/export':
			if (host.exportSession) {
				await host.exportSession();
				return true;
			}
			return false;
		case '/help':
			if (host.showHelp) {
				await host.showHelp(formatSlashHelpMarkdown(catalog));
				return true;
			}
			return false;

		// Config & Tools
		case '/model':
			if (host.pickModel) {
				await host.pickModel(args || undefined);
				return true;
			}
			return false;
		case '/output-style':
			if (host.selectOutputStyle) {
				await host.selectOutputStyle(args || undefined);
				return true;
			}
			return false;
		case '/permissions':
			await host.executeCommand(
				host.workspaceRoot
					? 'tarot.permissions.openWorkspacePermissions'
					: 'tarot.permissions.openUserPermissions',
			);
			return true;
		case '/hook':
			await host.executeCommand('tarot.hooks.openEditor');
			return true;
		case '/schedule':
			await host.executeCommand('tarot.schedule.openEditor');
			return true;
		case '/mcp':
			await host.executeCommand('tarot.mcp.openConfig');
			return true;
		case '/steering':
			await host.executeCommand('tarot.steering.generate');
			return true;
		case '/memory':
			await host.executeCommand('tarot.memory.manage');
			return true;
		case '/upgrade-agent':
			await host.executeCommand('tarot.agents.upgradeLegacy');
			return true;

		// Dynamic Discovery: /<agent-profile>, /<skill-id>, /<steering-id>
		default: {
			if (!host.isTrusted) {
				return false;
			}
			const targetId = command.slice(1);
			if (!targetId) {
				return false;
			}

			// 1. Custom Agent Profile
			const matchedProfile = (host.agentProfiles ?? []).find(
				p => p.origin !== 'builtIn' && p.id.toLowerCase() === targetId,
			);
			if (matchedProfile && host.selectAgentProfile) {
				await host.selectAgentProfile(matchedProfile.id);
				if (args) {
					await host.runPrompt(args, { displayPrompt: `/${matchedProfile.id} ${args}` });
				}
				return true;
			}

			// 2. Agent Skill
			const skills = await host.discoverSkills(host.workspaceRoot, host.isTrusted);
			const matchedSkill = skills.find(s => s.id.toLowerCase() === targetId || s.name.toLowerCase() === targetId);
			if (matchedSkill) {
				const promptToRun = args || `Aplique a skill "${matchedSkill.name}" (/${matchedSkill.id}).`;
				await host.runPrompt(promptToRun, {
					displayPrompt: args ? `/${matchedSkill.id} ${args}` : `/${matchedSkill.id}`,
					explicitSkillIds: [matchedSkill.id],
				});
				return true;
			}

			// 3. Manual / Auto Steering doc
			const docs = await host.discoverSteering(host.workspaceRoot);
			const matched = docs.find(d => (d.inclusion === 'manual' || d.inclusion === 'auto') && d.id.toLowerCase() === targetId);
			if (!matched) {
				return false;
			}
			host.addAttachment({
				kind: 'steering',
				label: matched.fileName,
				path: matched.filePath,
				content: matched.body,
			});
			const promptToRun = args || `Siga as instruções de steering em ${matched.fileName}.`;
			await host.runPrompt(promptToRun, {
				displayPrompt: args ? `/${matched.id} ${args}` : `/${matched.id}`,
			});
			return true;
		}
	}
}
