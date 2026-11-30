/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { AgentMode, AttachedContext, ContextProviderKind } from '../agents/types';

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

export interface SlashRunPromptOptions {
	readonly displayPrompt?: string;
	readonly explicitSkillIds?: string[];
}

export interface SlashCommandHost {
	readonly isTrusted: boolean;
	readonly workspaceRoot?: string;
	executeCommand(commandId: string): Promise<void>;
	generateSpecFromActiveSession(): Promise<void>;
	setMode(mode: AgentMode): Promise<void>;
	toggleAgentFocusMode(): Promise<void>;
	clearSession(): void;
	resolveContextProvider(kind: ContextProviderKind): Promise<AttachedContext | undefined>;
	addAttachment(attachment: AttachedContext): void;
	runPrompt(prompt: string, options?: SlashRunPromptOptions): Promise<unknown>;
	discoverSkills(workspaceRoot: string | undefined, trusted: boolean): Promise<readonly SlashSkillEntry[]>;
	discoverSteering(workspaceRoot: string | undefined): Promise<readonly SlashSteeringEntry[]>;
}

/**
 * Splits a raw slash-command input into its normalized lowercase command token
 * (including the leading `/`) and trimmed argument tail.
 */
export function parseSlashCommand(rawCmd: string): ParsedSlashCommand | undefined {
	const trimmed = rawCmd.trim();
	if (!trimmed.startsWith('/')) {
		return undefined;
	}
	const spaceIdx = trimmed.search(/\s/);
	const command = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
	const args = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();
	return { command, args };
}

/**
 * Dispatches built-in and dynamically discovered (`/skill`, `/steering`) slash commands
 * without coupling the routing logic to VS Code UI internals.
 */
export async function dispatchSlashCommand(rawCmd: string, host: SlashCommandHost): Promise<boolean> {
	const parsed = parseSlashCommand(rawCmd);
	if (!parsed) {
		return false;
	}
	const { command, args } = parsed;

	switch (command) {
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
			await host.executeCommand('tarot.specs.create');
			return true;
		case '/plan':
			await host.setMode('plan');
			return true;
		case '/steering':
			await host.executeCommand('tarot.steering.generate');
			return true;
		case '/focus':
			await host.toggleAgentFocusMode();
			return true;
		case '/clear':
			host.clearSession();
			return true;
		case '/workflow-run':
			await host.executeCommand('tarot.workflows.run');
			return true;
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
		default: {
			if (!host.isTrusted) {
				return false;
			}
			const targetId = command.slice(1);
			if (!targetId) {
				return false;
			}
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
