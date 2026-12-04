/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { AgentId, CustomAgentConfig } from '../agents/types';
import { LinuxSandboxConfig, SandboxFsMode, SandboxNetworkMode } from '../permissions/sandboxRunner';

export interface TarotAgentPathsConfig {
	readonly claude: string;
	readonly codex: string;
	readonly agy: string;
	readonly hermes: string;
}

export type DefaultSpecWorkflow = 'ask' | 'requirements-first' | 'design-first' | 'spec' | 'plan' | 'bugfix' | 'quick-spec';
export type UseWorkflowsPolicy = 'onlyWhenAsked' | 'onlyForLargeTasks' | 'asMuchAsPossible';

export interface TarotConfig {
	readonly defaultAgent: AgentId | 'auto';
	readonly agentPaths: TarotAgentPathsConfig;
	readonly timeoutMs: number;
	readonly customAgents: readonly CustomAgentConfig[];
	readonly defaultSpecWorkflow: DefaultSpecWorkflow;
	readonly workflowsEnabled: boolean;
	readonly useWorkflows: UseWorkflowsPolicy;
	readonly externalToolsInteropEnabled: boolean;
	readonly approvedMcpEnvVars: readonly string[];
	readonly memoryAutoRecall: boolean;
	readonly sandbox: LinuxSandboxConfig;
}

/** Local Fill-in-the-Middle backend for Tab Autocomplete (`M6.22`). */
export type FimProviderKind = 'ollama' | 'openai-compatible';

export interface TarotAutocompleteConfig {
	readonly enabled: boolean;
	readonly provider: FimProviderKind;
	readonly endpoint: string;
	readonly model: string;
	readonly debounceMs: number;
	readonly maxContextChars: number;
}

export function getTarotConfig(): TarotConfig {
	const cfg = vscode.workspace.getConfiguration('tarot');
	const rawPaths = cfg.get<Partial<TarotAgentPathsConfig>>('agents.paths', {});
	const rawCustom = cfg.get<readonly CustomAgentConfig[]>('agents.custom', []);

	return {
		defaultAgent: cfg.get<AgentId | 'auto'>('agents.default', 'auto'),
		agentPaths: {
			claude: (rawPaths.claude ?? '').trim(),
			codex: (rawPaths.codex ?? '').trim(),
			agy: (rawPaths.agy ?? '').trim(),
			hermes: (rawPaths.hermes ?? '').trim(),
		},
		timeoutMs: Math.max(10_000, cfg.get<number>('agents.timeoutMs', 300_000)),
		customAgents: Array.isArray(rawCustom) ? rawCustom.filter(c => Boolean(c && c.id && c.binary)) : [],
		defaultSpecWorkflow: cfg.get<DefaultSpecWorkflow>('specs.defaultWorkflow', 'ask'),
		workflowsEnabled: cfg.get<boolean>('workflows.enabled', false),
		useWorkflows: cfg.get<UseWorkflowsPolicy>('workflows.useWorkflows', 'onlyWhenAsked'),
		externalToolsInteropEnabled: cfg.get<boolean>('interop.externalTools.enabled', true),
		approvedMcpEnvVars: (cfg.get<readonly string[]>('mcp.approvedEnvVars', []) ?? [])
			.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
			.map(v => v.trim()),
		memoryAutoRecall: cfg.get<boolean>('memory.autoRecall', true),
		sandbox: {
			enabled: cfg.get<boolean>('sandbox.enabled', false),
			required: cfg.get<boolean>('sandbox.required', false),
			fsMode: cfg.get<SandboxFsMode>('sandbox.fsMode', 'workspace-write'),
			networkMode: cfg.get<SandboxNetworkMode>('sandbox.networkMode', 'none'),
		},
	};
}

export function getAutocompleteConfig(): TarotAutocompleteConfig {
	const cfg = vscode.workspace.getConfiguration('tarot.autocomplete');
	return {
		enabled: cfg.get<boolean>('enabled', false),
		provider: cfg.get<FimProviderKind>('provider', 'ollama'),
		endpoint: cfg.get<string>('endpoint', 'http://127.0.0.1:11434').trim(),
		model: cfg.get<string>('model', 'qwen2.5-coder:7b').trim(),
		debounceMs: Math.max(100, cfg.get<number>('debounceMs', 400)),
		maxContextChars: Math.max(200, cfg.get<number>('maxContextChars', 4000)),
	};
}
