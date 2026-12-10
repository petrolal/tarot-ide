/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { Capability } from '../permissions/permissionTypes';

export type PermissionRequestHookCallback = (
	toolName: string,
	capability: Capability,
	target: string,
) => Promise<{ readonly blocked: boolean; readonly reason?: string }>;

/**
 * The slice of `TarotPermissionsService` this module needs — kept as a narrow structural
 * interface (rather than importing the concrete class) so it's unit-testable with a plain fake,
 * no `vscode`-heavy service construction required.
 */
export interface PermissionDecisionSource {
	evaluate(capability: Capability, value?: string): Promise<{ readonly effect: string; readonly reason?: string }>;
	evaluateShellCommand(command: string): Promise<{ readonly decision: { readonly effect: string; readonly reason?: string } }>;
	promptApproval(capability: Capability, description: string, matchPatterns: readonly string[]): Promise<boolean>;
	/** M7.8: optional `PermissionRequest` hook runner invoked before evaluating/prompting. */
	readonly onPermissionRequest?: PermissionRequestHookCallback;
	/** KI-16: optional check against configured MCP `disabledTools` (immediately denies without prompting). */
	readonly isMcpToolDisabled?: (toolName: string) => boolean | Promise<boolean>;
}

/**
 * M7.3 — real bidirectional pre-write/pre-command approval for the 2 BYOA protocols that expose
 * a bridge for it: ACP's `session/request_permission` (`acpAdapter.ts`) and `claude`'s
 * `--permission-prompt-tool` via a local MCP server (`claudePermissionPromptServer.ts`). Both
 * funnel into this one module so there is exactly one place that decides against the permissions
 * policy and, when the decision is genuinely `ask`, shows the real blocking Allow/Deny prompt —
 * instead of each adapter's own earlier approximation (ACP's old bridge ran `{ headless: true }`
 * unconditionally, silently turning every `ask` into a `deny`; `codex`/`agy` have no bridge at
 * all and keep relying on Tarot's **post-hoc** `fileWriteReviewGate.ts`, which is why that gate's
 * card is explicitly labelled "Advisory" — see `types.ts`'s `FileWriteApprovalGate.enforcementKind`).
 */

function inferCapabilityAndTarget(toolName: string, params: Record<string, unknown> | undefined): { readonly capability: Capability; readonly target: string } {
	const lower = toolName.toLowerCase();
	// Checked first and unambiguously: an `mcp__<server>__<tool>`-shaped name can otherwise
	// collide with the write/read keyword checks below (e.g. "mcp__github__create_issue"
	// contains "create" — caught by this test's own "falls back to the raw tool name" case).
	if (lower.startsWith('mcp') || lower.includes('mcp__')) {
		return { capability: 'mcp', target: toolName };
	}
	if (lower.includes('bash') || lower.includes('shell') || lower.includes('exec') || lower.includes('terminal') || lower.includes('command')) {
		const command = typeof params?.command === 'string' ? params.command : toolName;
		return { capability: 'shell', target: command };
	}
	const path = typeof params?.path === 'string' ? params.path
		: typeof params?.file_path === 'string' ? params.file_path
		: typeof params?.filePath === 'string' ? params.filePath
		: toolName;
	if (lower.includes('write') || lower.includes('edit') || lower.includes('delete') || lower.includes('create')) {
		return { capability: 'fs_write', target: path };
	}
	if (lower.includes('read') || lower.includes('glob') || lower.includes('grep') || lower.includes('search')) {
		return { capability: 'fs_read', target: path };
	}
	return { capability: 'shell', target: toolName };
}

/**
 * Decides a BYOA tool call against the permissions policy, showing the real interactive prompt
 * when (and only when) the policy says `ask` — never `{ headless: true }`, since every caller of
 * this function is already inside an active, awaited turn that can show a blocking dialog.
 */
export async function resolvePermissionRequest(
	permissionsService: PermissionDecisionSource,
	toolName: string,
	params: Record<string, unknown> | undefined,
	onPermissionRequest?: PermissionRequestHookCallback,
): Promise<'allow' | 'deny'> {
	const { capability, target } = inferCapabilityAndTarget(toolName, params);
	if (capability === 'mcp' && permissionsService.isMcpToolDisabled) {
		const blockedByMcpConfig = await permissionsService.isMcpToolDisabled(target);
		if (blockedByMcpConfig) {
			return 'deny';
		}
	}
	const hookCallback = onPermissionRequest ?? permissionsService.onPermissionRequest;
	if (hookCallback) {
		const hookResult = await hookCallback(toolName, capability, target);
		if (hookResult.blocked) {
			return 'deny';
		}
	}
	const decision = capability === 'shell'
		? (await permissionsService.evaluateShellCommand(target)).decision
		: await permissionsService.evaluate(capability, target);
	if (decision.effect === 'allow') {
		return 'allow';
	}
	if (decision.effect === 'deny') {
		return 'deny';
	}
	// 'ask' (or the subagent-scoped 'evaluate', which only a narrower profile scope can resolve
	// further — with none here, it means the same as 'ask'): show the real prompt and wait.
	const allowed = await permissionsService.promptApproval(
		capability,
		vscode.l10n.t('The agent wants to run:\n\n{0}\n\n{1}', target, decision.reason ?? ''),
		[target],
	);
	return allowed ? 'allow' : 'deny';
}

/**
 * ACP adapter dependency: `AcpAdapterDependencies.evaluatePermission`. Always resolves to a
 * definitive `allow`/`deny` (the prompt above never returns early as `ask`), so
 * `acpParser.ts::resolveAcpPermissionOption`'s mode/autonomy fallback is only ever reached when
 * this dependency is omitted entirely (e.g. in the TD-42 contract tests).
 */
export function createAcpApprovalBridge(
	permissionsService: PermissionDecisionSource,
	onPermissionRequest?: PermissionRequestHookCallback,
): (toolName: string, params: Record<string, unknown> | undefined) => Promise<'allow' | 'deny' | 'ask'> {
	return (toolName, params) => resolvePermissionRequest(permissionsService, toolName, params, onPermissionRequest);
}
