/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { getGlobalKiroDir, getWorkspaceKiroDir, isKiroInteropEnabled } from '../config/kiroInterop';
import { isTarotSafeModeActive } from '../permissions/safeMode';

export type McpScope = 'workspace' | 'global';
export type McpTransport = 'stdio' | 'remote';
export type McpTransportSubtype = 'stdio' | 'sse' | 'http' | 'streamable-http';
export type McpAuthStatus = 'none' | 'pending-sign-in' | 'authenticated' | 'expired';

/**
 * Pure mirror of `tarot.mcp.approvedEnvVars` (KI-22). Kept empty by default so cloned
 * repositories can never exfiltrate arbitrary host environment variables via `${VAR_NAME}`.
 */
let approvedMcpEnvVarsMirror: readonly string[] = [];

export function setApprovedMcpEnvVars(names: readonly string[]): void {
	approvedMcpEnvVarsMirror = [...new Set(
		names
			.filter((n): n is string => typeof n === 'string' && /^[A-Z_][A-Z0-9_]*$/.test(n.trim()))
			.map(n => n.trim()),
	)];
}

export function getApprovedMcpEnvVars(): readonly string[] {
	return approvedMcpEnvVarsMirror;
}

/** Confines a Power/plugin ID into a single safe directory segment under `~/.tarot/plugin-data/`. */
export function sanitizePluginDataId(pluginId: string): string {
	const cleaned = pluginId
		.trim()
		.replace(/\.\.+/g, '')
		.replace(/[^a-zA-Z0-9._-]+/g, '-')
		.replace(/^[.-]+|[.-]+$/g, '');
	return cleaned || 'plugin';
}

export interface PluginMcpTokenContext {
	readonly pluginRoot: string;
	readonly pluginDataDir: string;
}

/**
 * KI-16: Resolves Agent Plugins 1.0/1.1 `${PLUGIN_ROOT}` (plus `${CLAUDE_PLUGIN_ROOT}` alias)
 * and `${PLUGIN_DATA}` tokens strictly to confined resolved paths.
 */
export function resolvePluginMcpTokens(value: string, ctx: PluginMcpTokenContext): string {
	const root = path.resolve(ctx.pluginRoot);
	const data = path.resolve(ctx.pluginDataDir);
	return value
		.replace(/\$\{(?:PLUGIN_ROOT|CLAUDE_PLUGIN_ROOT)\}/g, root)
		.replace(/\$\{PLUGIN_DATA\}/g, data);
}

const PLUGIN_RESERVED_TOKENS = new Set(['PLUGIN_ROOT', 'CLAUDE_PLUGIN_ROOT', 'PLUGIN_DATA']);

/**
 * KI-22: Expands `${VAR_NAME}` placeholders inside MCP `env` or `headers` blocks ONLY when
 * `VAR_NAME` is explicitly listed in `approvedEnvVars`. Unapproved variables are left unexpanded
 * and reported by name in `blockedVars` (never logging or exposing secret values).
 */
export function expandApprovedMcpEnvVars(
	record: Readonly<Record<string, string>> | undefined,
	options?: {
		readonly approvedEnvVars?: readonly string[];
		readonly processEnv?: NodeJS.ProcessEnv;
	},
): { readonly resolved: Record<string, string>; readonly blockedVars: readonly string[] } {
	if (!record) {
		return { resolved: {}, blockedVars: [] };
	}
	const approved = new Set(options?.approvedEnvVars ?? approvedMcpEnvVarsMirror);
	const env = options?.processEnv ?? process.env;
	const blocked = new Set<string>();
	const resolved: Record<string, string> = {};

	for (const [k, rawVal] of Object.entries(record)) {
		resolved[k] = rawVal.replace(/\$\{([A-Z_][A-Z0-9_]*)\}/g, (match, varName: string) => {
			if (PLUGIN_RESERVED_TOKENS.has(varName)) {
				return match;
			}
			if (!approved.has(varName)) {
				blocked.add(varName);
				return match;
			}
			const hostValue = env[varName];
			return hostValue !== undefined ? hostValue : match;
		});
	}

	return { resolved, blockedVars: [...blocked].sort() };
}

/**
 * Deferred OAuth metadata stored in `mcp.json` (M6.28).
 * Never stores tokens or client secrets — tokens live exclusively in OS Keychain / `vscode.SecretStorage`.
 */
export interface McpOAuthConfig {
	readonly required: boolean;
	readonly authUrl?: string;
	readonly scopes?: readonly string[];
}

export interface McpServerConfig {
	readonly name: string;
	readonly scope: McpScope;
	readonly sourceFile: string;
	readonly transport: McpTransport;
	/** KI-16: Explicit transport subtype from `type` (e.g. `"streamable-http"`, `"sse"`, `"http"`, `"stdio"`). */
	readonly transportSubtype?: McpTransportSubtype;
	readonly enabled: boolean;
	/** Local stdio transport */
	readonly command?: string;
	readonly args?: readonly string[];
	readonly env?: Readonly<Record<string, string>>;
	/** Remote HTTP/SSE/Streamable-HTTP transport */
	readonly url?: string;
	readonly headers?: Readonly<Record<string, string>>;
	readonly autoApprove?: readonly string[];
	/** KI-16: Granular per-tool denylist for this MCP server (e.g. `["delete_repository", "force_*"]`). */
	readonly disabledTools?: readonly string[];
	/** KI-22: Optional per-server request/startup timeout in milliseconds. */
	readonly timeoutMs?: number;
	/** E02: Opt-in flag allowing local telemetry capture for this MCP server's tool calls. */
	readonly telemetryOptIn?: boolean;
	/** Optional deferred OAuth requirement (M6.28). */
	readonly oauth?: McpOAuthConfig;
}

export interface ParsedMcpConfig {
	readonly servers: McpServerConfig[];
	readonly errors: readonly string[];
}

/** Raw JSON entry written under `mcpServers.<name>` in `mcp.json`. */
export interface RawMcpServerEntry {
	readonly type?: McpTransportSubtype;
	readonly command?: string;
	readonly args?: readonly string[];
	readonly env?: Readonly<Record<string, string>>;
	readonly url?: string;
	readonly headers?: Readonly<Record<string, string>>;
	readonly autoApprove?: readonly string[];
	readonly disabledTools?: readonly string[];
	readonly timeout?: number;
	readonly enabled?: boolean;
	readonly telemetryOptIn?: boolean;
	readonly telemetry?: { readonly enabled?: boolean };
	readonly auth?: {
		readonly type: 'oauth';
		readonly authUrl?: string;
		readonly scopes?: readonly string[];
	};
}

/** Minimal `vscode.SecretStorage`-compatible interface so `McpDeferredOAuthManager` stays pure & testable. */
export interface McpSecretStoreLike {
	get(key: string): PromiseLike<string | undefined>;
	store(key: string, value: string): PromiseLike<void>;
	delete(key: string): PromiseLike<void>;
}

const FORBIDDEN_PLAINTEXT_OAUTH_KEYS = ['accessToken', 'access_token', 'refreshToken', 'refresh_token', 'token', 'clientSecret', 'client_secret'];

function isValidHttpsUrl(raw: string): boolean {
	try {
		return new URL(raw).protocol === 'https:';
	} catch {
		return false;
	}
}

function parseOAuthBlock(
	obj: Record<string, unknown>,
	serverName: string,
	sourceFile: string,
	errors: string[],
): McpOAuthConfig | undefined {
	const authObj = obj.auth && typeof obj.auth === 'object' && !Array.isArray(obj.auth)
		? (obj.auth as Record<string, unknown>)
		: undefined;
	const oauthObj = obj.oauth && typeof obj.oauth === 'object' && !Array.isArray(obj.oauth)
		? (obj.oauth as Record<string, unknown>)
		: undefined;
	const explicitFlag = obj.requiresOAuth === true;

	const block = oauthObj ?? (authObj && String(authObj.type ?? '').toLowerCase() === 'oauth' ? authObj : undefined);
	if (!block && !explicitFlag) {
		return undefined;
	}

	if (block) {
		for (const key of FORBIDDEN_PLAINTEXT_OAUTH_KEYS) {
			if (block[key] !== undefined) {
				errors.push(`${sourceFile}: server "${serverName}" must not store plaintext OAuth secret "${key}" in mcp.json; use Tarot SecretStorage sign-in instead.`);
			}
		}
	}

	const required = block ? block.required !== false : true;
	let authUrl: string | undefined;
	if (block && typeof block.authUrl === 'string' && block.authUrl.trim()) {
		const trimmed = block.authUrl.trim();
		if (isValidHttpsUrl(trimmed)) {
			authUrl = trimmed;
		} else {
			errors.push(`${sourceFile}: server "${serverName}" oauth.authUrl must use https://.`);
		}
	}
	const scopes = block && Array.isArray(block.scopes)
		? block.scopes.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).map(s => s.trim())
		: undefined;

	return {
		required,
		authUrl,
		scopes: scopes && scopes.length > 0 ? scopes : undefined,
	};
}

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

/** Parses `.tarot/settings/mcp.json`, `.kiro/settings/mcp.json`, or a Power `mcp.json`. Pure — unit-testable. */
export function parseMcpConfigJson(
	raw: unknown,
	sourceFile: string,
	scope: McpScope,
	options?: { readonly pluginContext?: PluginMcpTokenContext },
): ParsedMcpConfig {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return { servers: [], errors: [`${sourceFile}: root must be a JSON object.`] };
	}
	const root = raw as Record<string, unknown>;
	const map = root.mcpServers;
	const legacyPowers = root.Powers ?? root.powers;
	if (map === undefined && legacyPowers === undefined) {
		return { servers: [], errors: [] };
	}
	if (map !== undefined && (!map || typeof map !== 'object' || Array.isArray(map))) {
		return { servers: [], errors: [`${sourceFile}: "mcpServers" must be an object.`] };
	}

	const combinedEntries: Array<[string, unknown]> = [];
	if (legacyPowers && typeof legacyPowers === 'object' && !Array.isArray(legacyPowers)) {
		// KI-06: Legacy Kiro `~/.kiro/settings/mcp.json` may register Power servers under `Powers`.
		for (const [powerKey, powerVal] of Object.entries(legacyPowers as Record<string, unknown>)) {
			if (!powerVal || typeof powerVal !== 'object' || Array.isArray(powerVal)) {
				continue;
			}
			const powerObj = powerVal as Record<string, unknown>;
			if (powerObj.mcpServers && typeof powerObj.mcpServers === 'object' && !Array.isArray(powerObj.mcpServers)) {
				for (const [srvName, srvEntry] of Object.entries(powerObj.mcpServers as Record<string, unknown>)) {
					combinedEntries.push([srvName, srvEntry]);
				}
			} else if (typeof powerObj.command === 'string' || typeof powerObj.url === 'string') {
				combinedEntries.push([powerKey, powerObj]);
			}
		}
	}
	if (map && typeof map === 'object' && !Array.isArray(map)) {
		for (const [srvName, srvEntry] of Object.entries(map as Record<string, unknown>)) {
			combinedEntries.push([srvName, srvEntry]);
		}
	}

	const servers: McpServerConfig[] = [];
	const errors: string[] = [];

	const resolveToken = (s: string): string => options?.pluginContext ? resolvePluginMcpTokens(s, options.pluginContext) : s;
	const resolveRecordTokens = (rec: Record<string, string> | undefined): Record<string, string> | undefined => {
		if (!rec || !options?.pluginContext) {
			return rec;
		}
		const out: Record<string, string> = {};
		for (const [k, v] of Object.entries(rec)) {
			out[k] = resolvePluginMcpTokens(v, options.pluginContext);
		}
		return out;
	};

	for (const [name, entry] of combinedEntries) {
		if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
			errors.push(`${sourceFile}: server "${name}" must be an object.`);
			continue;
		}
		const obj = entry as Record<string, unknown>;
		const command = typeof obj.command === 'string' && obj.command.trim() ? resolveToken(obj.command.trim()) : undefined;
		const url = typeof obj.url === 'string' && obj.url.trim() ? resolveToken(obj.url.trim()) : undefined;
		if (!command && !url) {
			errors.push(`${sourceFile}: server "${name}" must specify either "command" (stdio) or "url" (remote).`);
			continue;
		}
		const rawType = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : undefined;
		const transportSubtype: McpTransportSubtype | undefined =
			rawType === 'streamable-http' || rawType === 'streamable_http' || rawType === 'streamablehttp' ? 'streamable-http'
				: rawType === 'sse' ? 'sse'
					: rawType === 'http' ? 'http'
						: rawType === 'stdio' ? 'stdio'
							: undefined;
		const transport: McpTransport = url || transportSubtype === 'streamable-http' || transportSubtype === 'sse' || transportSubtype === 'http'
			? 'remote'
			: 'stdio';
		const args = Array.isArray(obj.args)
			? obj.args.filter((a): a is string => typeof a === 'string').map(resolveToken)
			: undefined;
		const autoApprove = Array.isArray(obj.autoApprove)
			? obj.autoApprove.filter((a): a is string => typeof a === 'string' && a.trim().length > 0).map(a => a.trim())
			: undefined;
		const disabledTools = Array.isArray(obj.disabledTools)
			? obj.disabledTools.filter((a): a is string => typeof a === 'string' && a.trim().length > 0).map(a => a.trim())
			: undefined;
		const rawTimeout = typeof obj.timeout === 'number' && Number.isFinite(obj.timeout) && obj.timeout > 0
			? Math.round(obj.timeout)
			: undefined;
		const disabled = obj.disabled === true || obj.enabled === false;
		const telemetryObj = obj.telemetry && typeof obj.telemetry === 'object' && !Array.isArray(obj.telemetry)
			? (obj.telemetry as Record<string, unknown>)
			: undefined;
		const telemetryOptIn = obj.telemetryOptIn === true || telemetryObj?.enabled === true;
		const oauth = parseOAuthBlock(obj, name, sourceFile, errors);
		servers.push({
			name,
			scope,
			sourceFile,
			transport,
			transportSubtype,
			enabled: !disabled,
			command,
			args,
			env: resolveRecordTokens(asStringRecord(obj.env)),
			url,
			headers: resolveRecordTokens(asStringRecord(obj.headers)),
			autoApprove: autoApprove && autoApprove.length > 0 ? autoApprove : undefined,
			disabledTools: disabledTools && disabledTools.length > 0 ? disabledTools : undefined,
			timeoutMs: rawTimeout,
			telemetryOptIn: telemetryOptIn || undefined,
			oauth,
		});
	}

	return { servers, errors };
}

/**
 * Partitions enabled MCP servers into immediately usable (`ready`) vs deferred OAuth servers
 * awaiting sign-in or re-authentication (`pendingSignIn` / `expired`), ensuring an OAuth-pending
 * server never blocks connecting other MCPs or running chat turns (M6.28). Pure.
 */
export function partitionReadyAndPendingMcpServers(
	servers: readonly McpServerConfig[],
	getStatus: (server: McpServerConfig) => McpAuthStatus,
): {
	readonly ready: McpServerConfig[];
	readonly pendingSignIn: McpServerConfig[];
	readonly expired: McpServerConfig[];
} {
	const ready: McpServerConfig[] = [];
	const pendingSignIn: McpServerConfig[] = [];
	const expired: McpServerConfig[] = [];

	for (const server of servers) {
		if (!server.enabled) {
			continue;
		}
		const status = getStatus(server);
		if (status === 'pending-sign-in') {
			pendingSignIn.push(server);
		} else if (status === 'expired') {
			expired.push(server);
		} else {
			ready.push(server);
		}
	}
	return { ready, pendingSignIn, expired };
}

/**
 * Formats discovered MCP servers into prompt context without ever leaking header/env secret values
 * or OAuth tokens (AGENTS.md §2d, M6.28).
 */
export function formatMcpContext(
	servers: readonly McpServerConfig[],
	getStatus?: (server: McpServerConfig) => McpAuthStatus,
): string {
	if (servers.length === 0) {
		return 'No MCP servers configured.';
	}
	return servers.map(s => {
		const remoteLabel = s.transportSubtype && s.transportSubtype !== 'stdio' ? s.transportSubtype : 'remote';
		const target = s.transport === 'remote'
			? `${remoteLabel} ${s.url}`
			: `stdio ${s.command}${s.args && s.args.length > 0 ? ' ' + s.args.join(' ') : ''}`;
		const status = s.enabled ? 'enabled' : 'disabled';
		const authStatus = getStatus ? getStatus(s) : (s.oauth?.required ? 'pending-sign-in' : 'none');
		const authTag = authStatus === 'pending-sign-in'
			? ' · ⏳ Pending Sign-In'
			: authStatus === 'expired'
				? ' · ⚠ Auth Expired'
				: authStatus === 'authenticated'
					? ' · ✓ Signed In'
					: '';
		const extras: string[] = [];
		if (s.headers && Object.keys(s.headers).length > 0) {
			extras.push(`headers: [${Object.keys(s.headers).join(', ')}]`);
		}
		if (s.env && Object.keys(s.env).length > 0) {
			extras.push(`env: [${Object.keys(s.env).join(', ')}]`);
		}
		if (s.disabledTools && s.disabledTools.length > 0) {
			extras.push(`disabledTools: [${s.disabledTools.join(', ')}]`);
		}
		if (s.timeoutMs) {
			extras.push(`timeout: ${s.timeoutMs}ms`);
		}
		return `- ${s.name} (${s.scope}, ${status}${authTag}): ${target}${extras.length > 0 ? ' · ' + extras.join(' · ') : ''}`;
	}).join('\n');
}

function wildcardMatches(pattern: string, candidate: string): boolean {
	const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
	return new RegExp(`^${escaped}$`, 'i').test(candidate);
}

export function parseMcpToolName(rawToolName: string): { readonly serverName?: string; readonly toolName: string; readonly trimmed: string } {
	const trimmed = rawToolName.trim();
	const claudeStyle = trimmed.match(/^mcp__([^_](?:[^_]|_(?!_))*)__(.+)$/i);
	if (claudeStyle) {
		return { serverName: claudeStyle[1], toolName: claudeStyle[2], trimmed };
	}
	const sepMatch = trimmed.match(/^([^:/]+)[:/](.+)$/);
	if (sepMatch) {
		return { serverName: sepMatch[1], toolName: sepMatch[2], trimmed };
	}
	return { toolName: trimmed, trimmed };
}

/**
 * E02: Returns `true` only when an MCP server is enabled, explicitly opted-in to local
 * telemetry, and (when `toolName` is provided) the tool is not blocked by `disabledTools`.
 */
export function isMcpServerTelemetryOptedIn(
	server: Pick<McpServerConfig, 'enabled' | 'telemetryOptIn' | 'disabledTools'>,
	toolName?: string,
): boolean {
	if (!server.enabled || server.telemetryOptIn !== true) {
		return false;
	}
	if (toolName && server.disabledTools && server.disabledTools.length > 0) {
		const parsed = parseMcpToolName(toolName);
		if (!parsed.trimmed) {
			return false;
		}
		for (const pattern of server.disabledTools) {
			if (wildcardMatches(pattern, parsed.toolName) || wildcardMatches(pattern, parsed.trimmed)) {
				return false;
			}
		}
	}
	return true;
}

/**
 * KI-16: Checks whether an MCP tool invocation (`mcp__<server>__<tool>`, `<server>:<tool>`,
 * `<server>/<tool>`, or raw tool name) is blocked by any enabled server's `disabledTools` list.
 */
export function isMcpToolDisabled(
	toolName: string,
	servers: readonly McpServerConfig[],
): { readonly disabled: boolean; readonly serverName?: string; readonly matchedPattern?: string } {
	const { serverName: parsedServer, toolName: parsedTool, trimmed } = parseMcpToolName(toolName);
	if (!trimmed) {
		return { disabled: false };
	}

	for (const server of servers) {
		if (!server.enabled || !server.disabledTools || server.disabledTools.length === 0) {
			continue;
		}
		const serverMatches = !parsedServer || parsedServer.toLowerCase() === server.name.toLowerCase();
		if (!serverMatches) {
			continue;
		}
		for (const pattern of server.disabledTools) {
			if (wildcardMatches(pattern, parsedTool) || wildcardMatches(pattern, trimmed)) {
				return { disabled: true, serverName: server.name, matchedPattern: pattern };
			}
		}
	}
	return { disabled: false };
}

/**
 * KI-16: Collects Claude CLI `--disallowedTools` specifiers (`mcp__<server>__<tool>`) for all
 * enabled MCP servers that declare `disabledTools`.
 */
export function collectClaudeDisallowedMcpTools(servers: readonly McpServerConfig[]): string[] {
	const out = new Set<string>();
	for (const server of servers) {
		if (!server.enabled || !server.disabledTools || server.disabledTools.length === 0) {
			continue;
		}
		for (const tool of server.disabledTools) {
			const cleaned = tool.trim();
			if (!cleaned) {
				continue;
			}
			out.add(cleaned.startsWith('mcp__') ? cleaned : `mcp__${server.name}__${cleaned}`);
		}
	}
	return [...out];
}

interface StoredOAuthRecord {
	readonly token: string;
	readonly authenticatedAt: number;
	readonly expiresAt?: number;
}

interface AuthStatusMeta {
	readonly status: 'pending-sign-in' | 'authenticated' | 'expired';
	readonly expiresAt?: number;
}

const DEFAULT_PENDING_OAUTH_TTL_MS = 10 * 60_000;

/**
 * Non-blocking deferred OAuth manager for MCP servers (M6.28):
 * - Keeps OAuth tokens strictly in OS Keychain / `vscode.SecretStorage` (`tarot.mcp.oauth.<name>`).
 * - Never writes tokens to `.tarot/`, never logs tokens, and never blocks other MCPs or chat turns
 *   while a server is `⏳ Pending Sign-In`.
 */
export class McpDeferredOAuthManager {
	private readonly statusByServer = new Map<string, AuthStatusMeta>();
	private readonly listeners = new Set<() => void>();

	constructor(private readonly secretStore: McpSecretStoreLike) { }

	private keyFor(serverName: string): string {
		return `tarot.mcp.oauth.${serverName.trim().toLowerCase()}`;
	}

	onDidChangeStatus(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	private emit(): void {
		for (const listener of this.listeners) {
			try {
				listener();
			} catch {
				// Ignore listener errors
			}
		}
	}

	getStatus(server: Pick<McpServerConfig, 'name' | 'oauth'>, nowMs = Date.now()): McpAuthStatus {
		if (!server.oauth?.required) {
			return 'none';
		}
		const key = server.name.trim().toLowerCase();
		const meta = this.statusByServer.get(key);
		if (!meta) {
			return 'pending-sign-in';
		}
		if (meta.expiresAt !== undefined && nowMs >= meta.expiresAt) {
			return 'expired';
		}
		return meta.status;
	}

	/**
	 * Marks a server as `⏳ Pending Sign-In` immediately and non-blockingly so the developer can
	 * continue chatting and using other MCP servers while completing OAuth in the background.
	 */
	startDeferredSignIn(serverName: string, ttlMs = DEFAULT_PENDING_OAUTH_TTL_MS, nowMs = Date.now()): { readonly expiresAt: number } {
		const key = serverName.trim().toLowerCase();
		const expiresAt = nowMs + Math.max(1000, ttlMs);
		this.statusByServer.set(key, { status: 'pending-sign-in', expiresAt });
		this.emit();
		return { expiresAt };
	}

	/**
	 * Hydrates authentication status metadata from `SecretStorage` without exposing or logging the
	 * stored token value. Safe to run in the background on startup.
	 */
	async hydrateServerStatus(serverName: string, nowMs = Date.now()): Promise<McpAuthStatus> {
		const key = serverName.trim().toLowerCase();
		const raw = await this.secretStore.get(this.keyFor(serverName));
		if (!raw) {
			const existing = this.statusByServer.get(key);
			if (!existing) {
				this.statusByServer.set(key, { status: 'pending-sign-in' });
			}
			return this.getStatus({ name: serverName, oauth: { required: true } }, nowMs);
		}
		try {
			const parsed = JSON.parse(raw) as Partial<StoredOAuthRecord>;
			if (typeof parsed.token === 'string' && parsed.token.trim()) {
				const expired = typeof parsed.expiresAt === 'number' && nowMs >= parsed.expiresAt;
				this.statusByServer.set(key, {
					status: expired ? 'expired' : 'authenticated',
					expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : undefined,
				});
				this.emit();
				return expired ? 'expired' : 'authenticated';
			}
		} catch {
			// Legacy plain token string stored directly in SecretStorage
			this.statusByServer.set(key, { status: 'authenticated' });
			this.emit();
			return 'authenticated';
		}
		this.statusByServer.set(key, { status: 'pending-sign-in' });
		this.emit();
		return 'pending-sign-in';
	}

	/** Stores the OAuth token exclusively in `SecretStorage` (never `.tarot/` or logs) and marks server authenticated. */
	async completeSignIn(
		serverName: string,
		token: string,
		options?: { readonly expiresInSec?: number; readonly nowMs?: number },
	): Promise<boolean> {
		const trimmed = token.trim();
		if (!trimmed) {
			return false;
		}
		const nowMs = options?.nowMs ?? Date.now();
		const expiresAt = typeof options?.expiresInSec === 'number' && options.expiresInSec > 0
			? nowMs + options.expiresInSec * 1000
			: undefined;
		const payload: StoredOAuthRecord = {
			token: trimmed,
			authenticatedAt: nowMs,
			expiresAt,
		};
		await this.secretStore.store(this.keyFor(serverName), JSON.stringify(payload));
		this.statusByServer.set(serverName.trim().toLowerCase(), {
			status: 'authenticated',
			expiresAt,
		});
		this.emit();
		return true;
	}

	/** Deletes the OAuth token from `SecretStorage` and returns the server to `pending-sign-in`. */
	async signOut(serverName: string): Promise<void> {
		await this.secretStore.delete(this.keyFor(serverName));
		this.statusByServer.set(serverName.trim().toLowerCase(), { status: 'pending-sign-in' });
		this.emit();
	}

	/** Transitions any timed-out pending sign-ins or expired tokens to `'expired'` and notifies listeners. */
	checkExpirations(nowMs = Date.now()): boolean {
		let changed = false;
		for (const [key, meta] of this.statusByServer.entries()) {
			if (meta.status !== 'expired' && meta.expiresAt !== undefined && nowMs >= meta.expiresAt) {
				this.statusByServer.set(key, { status: 'expired', expiresAt: meta.expiresAt });
				changed = true;
			}
		}
		if (changed) {
			this.emit();
		}
		return changed;
	}
}

/**
 * Discovers MCP server configurations from `~/.tarot/settings/mcp.json` (global) and
 * `.tarot/settings/mcp.json` (workspace — wins on duplicate names).
 */
export class TarotMcpConfigService {
	getGlobalMcpConfigPath(): string {
		return path.join(os.homedir(), '.tarot', 'settings', 'mcp.json');
	}

	getGlobalKiroMcpConfigPath(): string {
		return path.join(getGlobalKiroDir(), 'settings', 'mcp.json');
	}

	getWorkspaceMcpConfigPath(workspaceRoot: string): string {
		return path.join(workspaceRoot, '.tarot', 'settings', 'mcp.json');
	}

	getWorkspaceKiroMcpConfigPath(workspaceRoot: string): string {
		return path.join(getWorkspaceKiroDir(workspaceRoot), 'settings', 'mcp.json');
	}

	/**
	 * `trusted` is mandatory (TD-16, AGENTS.md §2d): workspace `.tarot/settings/mcp.json` and
	 * `.kiro/settings/mcp.json` are never read unless `trusted === true`, even if a caller passes a real `workspaceRoot`.
	 */
	async discover(
		workspaceRoot: string | undefined,
		trusted: boolean,
		extraPowerServers?: readonly McpServerConfig[],
		options?: { readonly includeKiro?: boolean },
	): Promise<{
		readonly servers: McpServerConfig[];
		readonly errors: readonly string[];
	}> {
		if (isTarotSafeModeActive()) {
			return { servers: [], errors: [] };
		}
		const includeKiro = options?.includeKiro ?? isKiroInteropEnabled();
		const byName = new Map<string, McpServerConfig>();
		const errors: string[] = [];

		if (includeKiro) {
			const kiroGlobalRes = await this.readFile(this.getGlobalKiroMcpConfigPath(), 'global');
			errors.push(...kiroGlobalRes.errors);
			for (const s of kiroGlobalRes.servers) {
				byName.set(s.name, s);
			}
		}

		const globalRes = await this.readFile(this.getGlobalMcpConfigPath(), 'global');
		errors.push(...globalRes.errors);
		for (const s of globalRes.servers) {
			byName.set(s.name, s);
		}

		for (const s of extraPowerServers ?? []) {
			byName.set(s.name, s);
		}

		if (workspaceRoot && trusted) {
			if (includeKiro) {
				const kiroWsRes = await this.readFile(this.getWorkspaceKiroMcpConfigPath(workspaceRoot), 'workspace');
				errors.push(...kiroWsRes.errors);
				for (const s of kiroWsRes.servers) {
					byName.set(s.name, s);
				}
			}
			const wsRes = await this.readFile(this.getWorkspaceMcpConfigPath(workspaceRoot), 'workspace');
			errors.push(...wsRes.errors);
			for (const s of wsRes.servers) {
				byName.set(s.name, s);
			}
		}

		return {
			servers: [...byName.values()].sort((a, b) => a.name.localeCompare(b.name)),
			errors,
		};
	}

	/**
	 * Safely inserts or updates a single server entry under `mcpServers` in `targetFilePath`,
	 * preserving all other servers and top-level keys (used by M6.27 opt-in catalog installation).
	 */
	async upsertServer(
		targetFilePath: string,
		serverName: string,
		entry: RawMcpServerEntry,
		options?: { readonly overwrite?: boolean },
	): Promise<{ readonly installed: boolean; readonly alreadyExists?: boolean; readonly filePath: string }> {
		let doc: Record<string, unknown> = {};
		try {
			const existingText = await fs.readFile(targetFilePath, 'utf8');
			const parsed = JSON.parse(existingText);
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
				doc = parsed as Record<string, unknown>;
			}
		} catch {
			// File does not exist yet or is empty; start fresh.
		}

		const existingMap = (doc.mcpServers && typeof doc.mcpServers === 'object' && !Array.isArray(doc.mcpServers))
			? { ...(doc.mcpServers as Record<string, unknown>) }
			: {};

		if (serverName in existingMap && options?.overwrite !== true) {
			return { installed: false, alreadyExists: true, filePath: targetFilePath };
		}

		existingMap[serverName] = entry;
		doc.mcpServers = existingMap;

		await fs.mkdir(path.dirname(targetFilePath), { recursive: true });
		await fs.writeFile(targetFilePath, JSON.stringify(doc, null, 2) + '\n', 'utf8');
		return { installed: true, filePath: targetFilePath };
	}

	private async readFile(filePath: string, scope: McpScope): Promise<ParsedMcpConfig> {
		let text: string;
		try {
			text = await fs.readFile(filePath, 'utf8');
		} catch {
			return { servers: [], errors: [] };
		}
		try {
			return parseMcpConfigJson(JSON.parse(text), filePath, scope);
		} catch (err) {
			return { servers: [], errors: [`${filePath}: ${err instanceof Error ? err.message : String(err)}`] };
		}
	}
}
