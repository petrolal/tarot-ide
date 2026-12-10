/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { AgentEvent, AgentMode, AttachedContext, AutonomyMode } from '../types';

export interface JsonRpcMessage {
	readonly jsonrpc?: string;
	readonly id?: number | string;
	readonly method?: string;
	readonly params?: Record<string, unknown>;
	readonly result?: Record<string, unknown>;
	readonly error?: { readonly code?: number; readonly message?: string };
}

export interface AcpPermissionOption {
	readonly optionId?: string;
	readonly kind?: string;
}

export interface AcpAgentCapabilities {
	readonly loadSession: boolean;
	readonly supportsImagePrompt: boolean;
	/** KI-11: Optional extension methods advertised under `agentCapabilities._meta`. */
	readonly extensionMethods: readonly string[];
}

export interface AcpDynamicCommand {
	readonly name: string;
	readonly description?: string;
}

export type AcpPromptContentBlock =
	| { readonly type: 'text'; readonly text: string }
	| { readonly type: 'image'; readonly mimeType: string; readonly data: string };

/**
 * KI-10 & KI-11: Extracts relevant ACP server capabilities from the `initialize` JSON-RPC result
 * (`agentCapabilities.loadSession`, `promptCapabilities.image`, and optional `_meta` extension methods). Pure.
 */
export function parseAcpCapabilities(initResult: Record<string, unknown> | undefined): AcpAgentCapabilities {
	const caps = (initResult?.agentCapabilities && typeof initResult.agentCapabilities === 'object'
		? initResult.agentCapabilities
		: undefined) as Record<string, unknown> | undefined;
	const promptCaps = (caps?.promptCapabilities && typeof caps.promptCapabilities === 'object'
		? caps.promptCapabilities
		: undefined) as Record<string, unknown> | undefined;
	const meta = (caps?._meta && typeof caps._meta === 'object'
		? caps._meta
		: undefined) as Record<string, unknown> | undefined;
	const kiroMeta = (meta?.kiro && typeof meta.kiro === 'object'
		? meta.kiro
		: undefined) as Record<string, unknown> | undefined;
	const rawMethods = Array.isArray(kiroMeta?.extensionMethods)
		? kiroMeta.extensionMethods
		: (Array.isArray(meta?.extensionMethods) ? meta.extensionMethods : []);
	const extensionMethods = rawMethods
		.filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
		.map(m => m.trim());
	return {
		loadSession: caps?.loadSession === true,
		supportsImagePrompt: promptCaps?.image === true,
		extensionMethods,
	};
}

/**
 * KI-11: Translates extended ACP notifications (context-meter metadata and dynamic command
 * catalogs, e.g. `_kiro.dev/metadata`, `session/metadata`, `_kiro.dev/commands/available`,
 * `available_commands_update`) into Tarot `AgentEvent`s. Pure — unit-testable.
 */
export function parseAcpExtensionNotification(
	method: string,
	params: Record<string, unknown> | undefined,
): AgentEvent[] {
	if (!method || !params || typeof params !== 'object') {
		return [];
	}
	const lower = method.toLowerCase();

	if (lower.endsWith('/metadata') || lower === 'session/metadata') {
		const pctRaw = typeof params.contextUsagePercentage === 'number'
			? params.contextUsagePercentage
			: (typeof params.contextUsagePercent === 'number' ? params.contextUsagePercent : undefined);
		const usageObj = (params.usage && typeof params.usage === 'object' ? params.usage : undefined) as Record<string, unknown> | undefined;
		const inputTokens = typeof usageObj?.inputTokens === 'number' ? usageObj.inputTokens : undefined;
		const outputTokens = typeof usageObj?.outputTokens === 'number' ? usageObj.outputTokens : undefined;
		const totalTokens = typeof usageObj?.totalTokens === 'number'
			? usageObj.totalTokens
			: (inputTokens !== undefined && outputTokens !== undefined ? inputTokens + outputTokens : undefined);

		const metadata: Record<string, unknown> = {};
		if (pctRaw !== undefined && Number.isFinite(pctRaw)) {
			metadata.contextUsagePercent = Math.max(0, Math.min(100, pctRaw));
		}
		if (totalTokens !== undefined && totalTokens > 0) {
			metadata.turnUsage = { inputTokens, outputTokens, totalTokens };
		}
		if (Object.keys(metadata).length === 0) {
			return [];
		}
		return [{ type: 'status', metadata }];
	}

	if (lower.endsWith('/commands/available') || lower.includes('available_commands')) {
		const rawCommands = Array.isArray(params.commands)
			? params.commands
			: (Array.isArray(params.availableCommands) ? params.availableCommands : []);
		const acpCommands: AcpDynamicCommand[] = [];
		for (const item of rawCommands) {
			if (typeof item === 'string' && item.trim()) {
				acpCommands.push({ name: item.trim() });
			} else if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).name === 'string') {
				const rec = item as Record<string, unknown>;
				const name = (rec.name as string).trim();
				if (name) {
					acpCommands.push({
						name,
						description: typeof rec.description === 'string' ? rec.description.trim() : undefined,
					});
				}
			}
		}
		if (acpCommands.length === 0) {
			return [];
		}
		return [{ type: 'status', metadata: { acpCommands } }];
	}

	return [];
}

const DATA_URL_IMAGE_RE = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/;

/**
 * KI-10: Builds the ACP `session/prompt` content blocks array.
 * Always emits the text block; when `supportsImagePrompt === true`, also emits native ACP
 * `{ type: 'image', mimeType, data }` blocks for attached images that carry a valid base64 data URL.
 */
export function buildAcpPromptContentBlocks(
	promptText: string,
	attachments: readonly AttachedContext[] | undefined,
	supportsImagePrompt: boolean,
): AcpPromptContentBlock[] {
	const blocks: AcpPromptContentBlock[] = [{ type: 'text', text: promptText }];
	if (!supportsImagePrompt || !attachments || attachments.length === 0) {
		return blocks;
	}
	for (const att of attachments) {
		if (att.kind !== 'image' || !att.previewDataUrl) {
			continue;
		}
		const match = att.previewDataUrl.trim().match(DATA_URL_IMAGE_RE);
		if (!match) {
			continue;
		}
		const mimeType = att.mimeType?.startsWith('image/') ? att.mimeType : match[1];
		const data = match[2].replace(/\s+/g, '');
		if (data.length > 0) {
			blocks.push({ type: 'image', mimeType, data });
		}
	}
	return blocks;
}

/**
 * Pure permission option resolver for ACP `session/request_permission`.
 * Respects Tarot's evaluated policy decision first (`deny` / `allow`), and falls back
 * to the composer autonomy/mode when the policy returns `ask` or is unavailable.
 */
export function resolveAcpPermissionOption(
	params: Record<string, unknown> | undefined,
	mode: AgentMode,
	autonomy: AutonomyMode,
	policyDecision?: 'allow' | 'deny' | 'ask',
): AcpPermissionOption | undefined {
	const options = Array.isArray(params?.options) ? params!.options as AcpPermissionOption[] : [];
	if (options.length === 0) {
		return undefined;
	}
	const allowOpt = options.find(o => o.kind === 'allow_once' || o.kind === 'allow_always') ?? options[0];
	const rejectOpt = options.find(o => o.kind === 'reject_once' || o.kind === 'reject_always');

	if (policyDecision === 'deny') {
		return rejectOpt;
	}
	if (policyDecision === 'allow') {
		return allowOpt;
	}
	if (mode === 'plan' || autonomy === 'supervised') {
		return rejectOpt ?? allowOpt;
	}
	return allowOpt;
}

/**
 * Translates an ACP `session/update` notification into Tarot `AgentEvent`s.
 * Pure — no `vscode` import so it stays unit-testable via `node --test`.
 */
export function parseAcpSessionUpdate(params: Record<string, unknown> | undefined): AgentEvent[] {
	if (!params) {
		return [];
	}
	const update = (params.update && typeof params.update === 'object' ? params.update : params) as Record<string, unknown>;
	const kind = typeof update.sessionUpdate === 'string'
		? update.sessionUpdate
		: (typeof update.type === 'string' ? update.type : '');

	const contentObj = (update.content && typeof update.content === 'object' ? update.content : undefined) as Record<string, unknown> | undefined;
	const text = typeof contentObj?.text === 'string'
		? contentObj.text
		: (typeof update.text === 'string' ? update.text : undefined);

	if (kind === 'agent_message_chunk' || kind === 'text') {
		return text ? [{ type: 'text', content: text }] : [];
	}
	if (kind === 'agent_thought_chunk' || kind === 'thought') {
		return text ? [{ type: 'thought', content: text }] : [];
	}
	if (kind === 'tool_call') {
		const title = typeof update.title === 'string' ? update.title : (typeof update.toolName === 'string' ? update.toolName : 'tool');
		return [{ type: 'tool_start', toolName: title }];
	}
	if (kind === 'tool_call_update') {
		const status = typeof update.status === 'string' ? update.status : '';
		const title = typeof update.title === 'string' ? update.title : (typeof update.toolName === 'string' ? update.toolName : 'tool');
		if (status === 'completed' || status === 'failed') {
			return [{ type: 'tool_end', toolName: title }];
		}
	}
	return [];
}
