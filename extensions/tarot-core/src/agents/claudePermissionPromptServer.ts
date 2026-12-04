/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { PermissionDecisionSource, resolvePermissionRequest } from './permissionBridge';

/**
 * M7.3 — the `claude --permission-prompt-tool` half of the real pre-write approval bridge (the
 * ACP half is `permissionBridge.ts::createAcpApprovalBridge`). `claude` has no channel back into
 * this extension on its own; the documented mechanism (confirmed 2026-12-04 against
 * code.claude.com/docs/en/cli-reference — the flag table's own example:
 * `claude -p --mcp-config ./mcp.json --permission-prompt-tool mcp__permissions__approve "query"`)
 * is a real CLI flag, `--permission-prompt-tool <mcp__server__tool>`, naming an MCP tool claude
 * calls, as the MCP *client*, for every action `--permission-mode default` would otherwise ask
 * about — waiting for that tool's JSON result before proceeding. (An earlier version of this file
 * guessed a `--settings '{"permissionPromptToolName": ...}'` route instead, based on the Agent
 * SDK's in-process `canUseTool` option of the same name; `--permission-prompt-tool` is the real,
 * documented CLI flag and is what's actually wired in `claudeAdapter.ts` now.)
 *
 * That MCP server has to be a real child process `claude` itself spawns over stdio (MCP's stdio
 * transport), so it can't call any `vscode` API directly. `createClaudePermissionBridge()` below
 * starts a small Unix-socket listener IN this extension host and writes a standalone, dependency-
 * free launcher script (`MCP_SERVER_SCRIPT`) to a throwaway temp dir; that script does nothing but
 * speak minimal MCP JSON-RPC to claude on one side and forward each permission request over the
 * socket to `resolvePermissionRequest()` — the exact same decide-then-maybe-prompt logic the ACP
 * bridge uses — on the other, so there is still only one place that ever shows the real approval UI.
 *
 * ⚠ Residual verification: the CLI flag itself and the `canUseTool` response shape
 * (`{behavior: "allow", updatedInput}` / `{behavior: "deny", message}`) are confirmed from
 * Anthropic's own docs; the exact `tools/call` *argument* shape an MCP permission-prompt tool
 * receives (here assumed `{tool_name, input}`, the same field names `canUseTool` takes) is not
 * documented for the MCP path specifically and is not confirmed live against a real
 * `claude --permission-mode default` run in this environment — that would need a
 * `TAROT_REAL_CLI=1`-style run that actually spends API credits to trigger a real permission
 * request. If claude's actual argument shape differs, `MCP_SERVER_SCRIPT` below is what to fix;
 * `claudeAdapter.ts` falls back to today's `acceptEdits` behavior whenever this bridge fails to
 * start, so a protocol mismatch degrades, not crashes.
 */

const MCP_SERVER_NAME = 'tarot-permission-bridge';
export const CLAUDE_PERMISSION_TOOL_NAME = 'approve_tool_use';
/** `settings.permissionPromptToolName` must be the tool's fully MCP-qualified name. */
export const CLAUDE_PERMISSION_PROMPT_TOOL_NAME = `mcp__${MCP_SERVER_NAME}__${CLAUDE_PERMISSION_TOOL_NAME}`;

/**
 * Standalone, dependency-free (plain Node, no `vscode`) MCP server: speaks just enough JSON-RPC
 * over stdio to answer `initialize`/`tools/list`/`tools/call` for the one permission tool, and
 * forwards each `tools/call` to the extension host over the Unix socket named by
 * `TAROT_PERMISSION_BRIDGE_SOCKET`, newline-delimited JSON both ways.
 */
const MCP_SERVER_SCRIPT = `#!/usr/bin/env node
'use strict';
const net = require('net');
const readline = require('readline');

const socketPath = process.env.TAROT_PERMISSION_BRIDGE_SOCKET;
const toolName = process.env.TAROT_PERMISSION_TOOL_NAME || '${CLAUDE_PERMISSION_TOOL_NAME}';

function send(payload) {
	process.stdout.write(JSON.stringify(Object.assign({ jsonrpc: '2.0' }, payload)) + '\\n');
}

function requestDecision(targetToolName, input) {
	return new Promise(resolve => {
		let settled = false;
		const finish = value => { if (!settled) { settled = true; resolve(value); } };
		const socket = net.createConnection(socketPath, () => {
			socket.write(JSON.stringify({ toolName: targetToolName, input: input || {} }) + '\\n');
		});
		let buf = '';
		socket.on('data', chunk => {
			buf += chunk.toString('utf8');
			const nl = buf.indexOf('\\n');
			if (nl === -1) { return; }
			const line = buf.slice(0, nl);
			socket.end();
			try { finish(JSON.parse(line)); } catch { finish({ behavior: 'deny', message: 'Tarot permission bridge returned invalid JSON.' }); }
		});
		socket.on('error', () => finish({ behavior: 'deny', message: 'Tarot permission bridge is unavailable.' }));
	});
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', rawLine => {
	const line = rawLine.trim();
	if (!line) { return; }
	let msg;
	try { msg = JSON.parse(line); } catch { return; }

	if (msg.method === 'initialize') {
		send({ id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: '${MCP_SERVER_NAME}', version: '1.0.0' } } });
		return;
	}
	if (msg.method === 'notifications/initialized' || typeof msg.id === 'undefined') {
		return;
	}
	if (msg.method === 'tools/list') {
		send({
			id: msg.id,
			result: {
				tools: [{
					name: toolName,
					description: 'Asks Tarot IDE to approve or deny a claude tool call before it runs.',
					inputSchema: {
						type: 'object',
						properties: { tool_name: { type: 'string' }, input: { type: 'object' } },
						required: ['tool_name', 'input'],
					},
				}],
			},
		});
		return;
	}
	if (msg.method === 'tools/call' && msg.params && msg.params.name === toolName) {
		const args = msg.params.arguments || {};
		requestDecision(args.tool_name || 'unknown', args.input).then(decision => {
			send({ id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify(decision) }] } });
		});
		return;
	}
	send({ id: msg.id, error: { code: -32601, message: 'Method not found: ' + msg.method } });
});
`;

export interface ClaudePermissionBridgeHandle {
	readonly mcpConfigPath: string;
	/** The exact value for `claude`'s `--permission-prompt-tool` flag. */
	readonly permissionPromptToolName: string;
	dispose(): void;
}

/**
 * Starts the extension-host side of the bridge for one `claude` run in Supervised mode: a Unix
 * socket listener plus a throwaway `--mcp-config` JSON pointing at a freshly-written copy of
 * `MCP_SERVER_SCRIPT`. Returns the exact `--mcp-config` path and `--permission-prompt-tool` value
 * `claudeAdapter.ts` needs to add to its argv; `dispose()` tears down the socket and the temp dir.
 */
export function createClaudePermissionBridge(
	permissionsService: PermissionDecisionSource,
	onBridgeError: (message: string) => void,
): ClaudePermissionBridgeHandle {
	const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tarot-claude-permission-'));
	const socketPath = path.join(runDir, `bridge-${crypto.randomUUID()}.sock`);
	const scriptPath = path.join(runDir, 'mcpServer.cjs');
	fs.writeFileSync(scriptPath, MCP_SERVER_SCRIPT, { encoding: 'utf8', mode: 0o755 });

	const server = net.createServer(socket => {
		let buf = '';
		socket.on('data', chunk => {
			buf += chunk.toString('utf8');
			const nl = buf.indexOf('\n');
			if (nl === -1) {
				return;
			}
			const line = buf.slice(0, nl);
			void (async () => {
				try {
					const parsed = JSON.parse(line) as { toolName?: string; input?: Record<string, unknown> };
					const decision = await resolvePermissionRequest(permissionsService, parsed.toolName ?? 'unknown', parsed.input);
					// `updatedInput` echoes the input back unchanged (Tarot never rewrites a tool
					// call, only allows/denies it) — docs note that before v2.1.207, an allow result
					// omitting it was rejected as a validation error and the call denied anyway.
					const reply = decision === 'allow'
						? { behavior: 'allow', updatedInput: parsed.input ?? {} }
						: { behavior: 'deny', message: 'Denied by the Tarot IDE permissions policy or the user.' };
					socket.end(`${JSON.stringify(reply)}\n`);
				} catch (err) {
					onBridgeError(err instanceof Error ? err.message : String(err));
					socket.end(`${JSON.stringify({ behavior: 'deny', message: 'Tarot permission bridge error.' })}\n`);
				}
			})();
		});
		socket.on('error', () => undefined);
	});
	server.listen(socketPath);

	const mcpConfigPath = path.join(runDir, 'mcp-config.json');
	fs.writeFileSync(mcpConfigPath, JSON.stringify({
		mcpServers: {
			[MCP_SERVER_NAME]: {
				command: process.execPath,
				args: [scriptPath],
				env: {
					TAROT_PERMISSION_BRIDGE_SOCKET: socketPath,
					TAROT_PERMISSION_TOOL_NAME: CLAUDE_PERMISSION_TOOL_NAME,
				},
			},
		},
	}, null, 2), 'utf8');

	let disposed = false;
	return {
		mcpConfigPath,
		permissionPromptToolName: CLAUDE_PERMISSION_PROMPT_TOOL_NAME,
		dispose(): void {
			if (disposed) {
				return;
			}
			disposed = true;
			try {
				server.close();
			} catch {
				// Already closed.
			}
			try {
				fs.rmSync(runDir, { recursive: true, force: true });
			} catch {
				// Best-effort temp-dir cleanup.
			}
		},
	};
}
