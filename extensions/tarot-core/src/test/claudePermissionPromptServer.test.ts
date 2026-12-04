/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import './vscodeTestShim';

import * as assert from 'node:assert/strict';
import * as cp from 'node:child_process';
import * as fs from 'node:fs';
import { describe, it } from 'node:test';
import { CLAUDE_PERMISSION_PROMPT_TOOL_NAME, CLAUDE_PERMISSION_TOOL_NAME, createClaudePermissionBridge } from '../agents/claudePermissionPromptServer';
import { PermissionDecisionSource } from '../agents/permissionBridge';

function makeFakeSource(decision: 'allow' | 'deny'): PermissionDecisionSource {
	return {
		async evaluate() {
			return { effect: decision };
		},
		async evaluateShellCommand() {
			return { decision: { effect: decision } };
		},
		async promptApproval() {
			return decision === 'allow';
		},
	};
}

interface McpServerConfig {
	readonly mcpServers: Record<string, { readonly command: string; readonly args: readonly string[]; readonly env: Record<string, string> }>;
}

/**
 * Drives the standalone `mcpServer.cjs` the bridge writes exactly as `claude` itself would, as
 * the MCP *client*, over its stdio — `initialize` -> `tools/list` -> `tools/call` — without
 * needing the real `claude` binary at all (same technique the TD-42 ACP contract tests use for
 * a fake ACP client/server pair). This verifies the bridge's OWN protocol compliance and its
 * round trip to `resolvePermissionRequest`; it does not verify claude's own, separate decision to
 * call `permissionPromptToolName` in the first place (see the residual-verification note in
 * `claudePermissionPromptServer.ts`).
 */
async function callToolOverStdio(scriptPath: string, env: Record<string, string>, toolInput: { tool_name: string; input: Record<string, unknown> }): Promise<{ toolsList: unknown; toolCallResult: unknown }> {
	const child = cp.spawn(process.execPath, [scriptPath], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
	const responses = new Map<number, unknown>();
	let buf = '';
	child.stdout.on('data', (chunk: Buffer) => {
		buf += chunk.toString('utf8');
		let nl: number;
		while ((nl = buf.indexOf('\n')) !== -1) {
			const line = buf.slice(0, nl);
			buf = buf.slice(nl + 1);
			if (!line.trim()) {
				continue;
			}
			const msg = JSON.parse(line) as { id?: number };
			if (typeof msg.id === 'number') {
				responses.set(msg.id, msg);
			}
		}
	});

	const waitFor = (id: number, timeoutMs = 5_000): Promise<unknown> => {
		const start = Date.now();
		return new Promise((resolve, reject) => {
			const tick = () => {
				if (responses.has(id)) {
					resolve(responses.get(id));
					return;
				}
				if (Date.now() - start > timeoutMs) {
					reject(new Error(`Timed out waiting for response id=${id}`));
					return;
				}
				setTimeout(tick, 20);
			};
			tick();
		});
	};

	const send = (payload: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...payload })}\n`);

	send({ id: 1, method: 'initialize', params: {} });
	await waitFor(1);
	send({ method: 'notifications/initialized' });
	send({ id: 2, method: 'tools/list', params: {} });
	const toolsList = await waitFor(2);
	send({ id: 3, method: 'tools/call', params: { name: CLAUDE_PERMISSION_TOOL_NAME, arguments: toolInput } });
	const toolCallResult = await waitFor(3);

	child.kill('SIGTERM');
	return { toolsList, toolCallResult };
}

describe('agents.claudePermissionPromptServer (M7.3)', () => {
	it('settingsJson points permissionPromptToolName at the one tool mcp-config.json exposes', () => {
		const bridge = createClaudePermissionBridge(makeFakeSource('allow'), () => undefined);
		try {
			const settings = JSON.parse(bridge.settingsJson) as { permissionPromptToolName: string };
			assert.equal(settings.permissionPromptToolName, CLAUDE_PERMISSION_PROMPT_TOOL_NAME);

			const config = JSON.parse(fs.readFileSync(bridge.mcpConfigPath, 'utf8')) as McpServerConfig;
			const [serverName, serverDef] = Object.entries(config.mcpServers)[0];
			assert.equal(CLAUDE_PERMISSION_PROMPT_TOOL_NAME, `mcp__${serverName}__${CLAUDE_PERMISSION_TOOL_NAME}`);
			assert.ok(fs.existsSync(serverDef.args[0]), 'the mcp server script referenced by mcp-config.json must exist on disk');
		} finally {
			bridge.dispose();
		}
	});

	it('round-trips tools/list and an allowed tools/call over real stdio, exactly as claude (the MCP client) would', async () => {
		const bridge = createClaudePermissionBridge(makeFakeSource('allow'), () => undefined);
		try {
			const config = JSON.parse(fs.readFileSync(bridge.mcpConfigPath, 'utf8')) as McpServerConfig;
			const [, serverDef] = Object.entries(config.mcpServers)[0];
			const { toolsList, toolCallResult } = await callToolOverStdio(serverDef.args[0], serverDef.env, { tool_name: 'write_file', input: { path: 'a.ts' } });

			const tools = (toolsList as { result: { tools: Array<{ name: string }> } }).result.tools;
			assert.equal(tools.length, 1);
			assert.equal(tools[0].name, CLAUDE_PERMISSION_TOOL_NAME);

			const content = (toolCallResult as { result: { content: Array<{ text: string }> } }).result.content;
			const decision = JSON.parse(content[0].text) as { behavior: string };
			assert.equal(decision.behavior, 'allow');
		} finally {
			bridge.dispose();
		}
	});

	it('round-trips a denied tools/call with a message', async () => {
		const bridge = createClaudePermissionBridge(makeFakeSource('deny'), () => undefined);
		try {
			const config = JSON.parse(fs.readFileSync(bridge.mcpConfigPath, 'utf8')) as McpServerConfig;
			const [, serverDef] = Object.entries(config.mcpServers)[0];
			const { toolCallResult } = await callToolOverStdio(serverDef.args[0], serverDef.env, { tool_name: 'run_command', input: { command: 'rm -rf /' } });

			const content = (toolCallResult as { result: { content: Array<{ text: string }> } }).result.content;
			const decision = JSON.parse(content[0].text) as { behavior: string; message?: string };
			assert.equal(decision.behavior, 'deny');
			assert.ok(decision.message);
		} finally {
			bridge.dispose();
		}
	});

	it('dispose() removes the temp dir (mcp-config.json and the server script)', () => {
		const bridge = createClaudePermissionBridge(makeFakeSource('allow'), () => undefined);
		const configPath = bridge.mcpConfigPath;
		assert.ok(fs.existsSync(configPath));
		bridge.dispose();
		assert.ok(!fs.existsSync(configPath));
		assert.doesNotThrow(() => bridge.dispose());
	});
});
