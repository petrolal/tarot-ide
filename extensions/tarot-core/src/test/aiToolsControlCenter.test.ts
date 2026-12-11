/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { AgentStatus } from '../agents/types';
import { McpServerConfig } from '../mcp/mcpConfigService';
import { TelemetrySummary } from '../telemetry/localTelemetryService';
import {
	buildAiToolsControlCenterHtml,
	buildAiToolsControlCenterSnapshot,
	isValidDefaultAgentChoice,
	updateMcpServerTelemetryOptIn,
} from '../views/aiToolsControlCenterModel';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-cc-test-'));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		await fs.rm(dir, { recursive: true, force: true });
	}
});

function emptyTelemetrySummary(): TelemetrySummary {
	return {
		totalEvents: 0,
		cliRuns: 0,
		mcpCalls: 0,
		totalDurationMs: 0,
		totalTokens: 0,
		byOutcome: { success: 0, error: 0, cancelled: 0 },
		byAgent: {},
		byMcpServer: {},
		filesCount: 0,
		totalBytes: 0,
	};
}

describe('AI Tools & MCP Control Center', () => {
	it('aggregates CLI statuses, MCP servers, and telemetry without leaking secrets', () => {
		const statuses: AgentStatus[] = [
			{
				id: 'claude',
				displayName: 'Claude Code',
				binary: 'claude',
				available: true,
				resolvedPath: '/usr/local/bin/claude',
				version: '2.1.0',
			},
			{
				id: 'codex',
				displayName: 'Codex CLI',
				binary: 'codex',
				available: true,
				resolvedPath: '/usr/local/bin/codex',
				version: '0.1.0',
				versionWarning: 'Version 0.1.0 is below baseline 0.2.0',
			},
			{
				id: 'agy',
				displayName: 'Antigravity CLI',
				binary: 'agy',
				available: false,
				installHint: 'Install agy CLI',
			},
			{
				id: 'hermes',
				displayName: 'Hermes CLI',
				binary: 'hermes',
				available: true,
				version: '1.0.0',
			},
			{
				id: 'opencode',
				displayName: 'OpenCode',
				binary: 'opencode',
				available: true,
				version: '0.9.0',
			},
		];

		const mcpServers: McpServerConfig[] = [
			{
				name: 'context7',
				scope: 'global',
				sourceFile: '/home/user/.tarot/settings/mcp.json',
				transport: 'stdio',
				enabled: true,
				command: 'npx',
				args: ['-y', '@upstash/context7-mcp'],
				env: { API_KEY: 'sk-secret-env-value-12345' },
				telemetryOptIn: true,
			},
			{
				name: 'internal-api',
				scope: 'workspace',
				sourceFile: '/repo/.tarot/settings/mcp.json',
				transport: 'remote',
				transportSubtype: 'streamable-http',
				enabled: true,
				url: 'https://mcp.example.com/sse?token=secret-query-token',
				headers: { Authorization: 'Bearer super-secret-header-token' },
				disabledTools: ['dangerous_tool'],
			},
			{
				name: 'power-mcp',
				scope: 'global',
				sourceFile: '/home/user/.tarot/powers/demo/mcp.json',
				transport: 'stdio',
				enabled: true,
				command: 'node',
			},
		];

		const telemetrySummary: TelemetrySummary = {
			totalEvents: 7,
			cliRuns: 5,
			mcpCalls: 2,
			totalDurationMs: 4200,
			totalTokens: 1500,
			byOutcome: { success: 5, error: 1, cancelled: 1 },
			byAgent: {
				claude: { runs: 3, errors: 0, cancelled: 0, durationMs: 2500, tokens: 1200 },
				codex: { runs: 2, errors: 1, cancelled: 1, durationMs: 1700, tokens: 300 },
			},
			byMcpServer: {
				context7: { calls: 2, errors: 0, cancelled: 0, durationMs: 400 },
			},
			filesCount: 2,
			totalBytes: 4096,
		};

		const snapshot = buildAiToolsControlCenterSnapshot({
			statuses,
			activeAgentId: 'claude',
			defaultAgent: 'codex',
			mcpServers,
			telemetrySummary,
			trusted: false,
			safeMode: false,
		});

		assert.equal(snapshot.agents.length, 5);
		const claude = snapshot.agents.find(a => a.id === 'claude')!;
		assert.equal(claude.readiness, 'ready');
		assert.equal(claude.isActive, true);
		assert.equal(claude.isDefault, false);
		assert.equal(claude.canSetDefault, true);
		assert.equal(claude.runs, 3);
		assert.equal(claude.tokens, 1200);

		const codex = snapshot.agents.find(a => a.id === 'codex')!;
		assert.equal(codex.readiness, 'warning');
		assert.equal(codex.isDefault, true);
		assert.equal(codex.canSetDefault, true);
		assert.equal(codex.errors, 1);

		const agy = snapshot.agents.find(a => a.id === 'agy')!;
		assert.equal(agy.readiness, 'missing');
		assert.equal(agy.canSetDefault, true);
		assert.equal(agy.runs, 0);

		const opencode = snapshot.agents.find(a => a.id === 'opencode')!;
		assert.equal(opencode.canSetDefault, false);
		assert.equal(isValidDefaultAgentChoice('auto'), true);
		assert.equal(isValidDefaultAgentChoice('claude'), true);
		assert.equal(isValidDefaultAgentChoice('opencode'), false);

		assert.equal(snapshot.mcpServers.length, 3);
		const globalMcp = snapshot.mcpServers.find(s => s.name === 'context7')!;
		assert.equal(globalMcp.telemetryOptIn, true);
		assert.equal(globalMcp.calls, 2);
		assert.equal(globalMcp.canMutate, true);

		const wsMcp = snapshot.mcpServers.find(s => s.name === 'internal-api')!;
		assert.equal(wsMcp.telemetryOptIn, false);
		assert.equal(wsMcp.canMutate, false);
		assert.equal(wsMcp.disabledToolsCount, 1);
		assert.equal(wsMcp.targetSummary, 'https://mcp.example.com/sse');

		const powerMcp = snapshot.mcpServers.find(s => s.name === 'power-mcp')!;
		assert.equal(powerMcp.canMutate, false);

		const serialized = JSON.stringify(snapshot);
		assert.equal(serialized.includes('sk-secret-env-value-12345'), false);
		assert.equal(serialized.includes('super-secret-header-token'), false);
		assert.equal(serialized.includes('secret-query-token'), false);
	});

	it('handles empty telemetry cleanly with zeroed counts', () => {
		const snapshot = buildAiToolsControlCenterSnapshot({
			statuses: [],
			activeAgentId: 'claude',
			defaultAgent: 'auto',
			mcpServers: [],
			telemetrySummary: emptyTelemetrySummary(),
			trusted: true,
			safeMode: false,
		});

		assert.equal(snapshot.telemetry.totalEvents, 0);
		assert.equal(snapshot.telemetry.cliRuns, 0);
		assert.equal(snapshot.telemetry.mcpCalls, 0);
		assert.equal(snapshot.telemetry.totalBytes, 0);
		assert.equal(snapshot.telemetry.filesCount, 0);
	});

	it('renders HTML with strict nonce CSP, Light theme rules, zero native select, and escaped JSON', () => {
		const snapshot = buildAiToolsControlCenterSnapshot({
			statuses: [
				{
					id: 'claude',
					displayName: 'Claude </script><script>alert(1)</script>',
					binary: 'claude',
					available: true,
					version: '2.1.0',
				},
			],
			activeAgentId: 'claude',
			defaultAgent: 'auto',
			mcpServers: [],
			telemetrySummary: emptyTelemetrySummary(),
			trusted: true,
			safeMode: false,
		});

		const html = buildAiToolsControlCenterHtml({
			cspSource: 'vscode-webview://test',
			snapshot,
			nonce: 'test-nonce-123',
		});

		assert.ok(html.includes("default-src 'none'; style-src vscode-webview://test 'nonce-test-nonce-123'; script-src 'nonce-test-nonce-123';"));
		assert.ok(html.includes('body.vscode-light'));
		assert.equal(html.includes('<select'), false);
		assert.equal(html.includes('inner' + 'HTML'), false);
		assert.equal(html.includes('</script><script>alert(1)</script>'), false);
		assert.ok(html.includes('\\u003c/script\\u003e'));
	});

	it('enforces Workspace Trust, Safe Mode, and .tarot/settings/mcp.json ownership when toggling MCP telemetryOptIn', async () => {
		const dir = await makeTempDir();
		const wsMcpPath = path.join(dir, '.tarot', 'settings', 'mcp.json');
		const externalMcpPath = path.join(dir, '.kiro', 'settings', 'mcp.json');
		const original = {
			mcpServers: {
				myServer: {
					command: 'npx',
					args: ['-y', 'demo-mcp'],
					telemetryOptIn: false,
				},
			},
		};
		await fs.mkdir(path.dirname(wsMcpPath), { recursive: true });
		await fs.mkdir(path.dirname(externalMcpPath), { recursive: true });
		await fs.writeFile(wsMcpPath, JSON.stringify(original, null, 2) + '\n', 'utf8');
		await fs.writeFile(externalMcpPath, JSON.stringify(original, null, 2) + '\n', 'utf8');

		const untrustedRes = await updateMcpServerTelemetryOptIn({
			sourceFile: wsMcpPath,
			scope: 'workspace',
			serverName: 'myServer',
			telemetryOptIn: true,
			trusted: false,
			safeMode: false,
		});
		assert.deepEqual(untrustedRes, { updated: false, reason: 'untrusted_workspace' });

		const safeModeRes = await updateMcpServerTelemetryOptIn({
			sourceFile: wsMcpPath,
			scope: 'global',
			serverName: 'myServer',
			telemetryOptIn: true,
			trusted: true,
			safeMode: true,
		});
		assert.deepEqual(safeModeRes, { updated: false, reason: 'safe_mode' });

		const externalRes = await updateMcpServerTelemetryOptIn({
			sourceFile: externalMcpPath,
			scope: 'workspace',
			serverName: 'myServer',
			telemetryOptIn: true,
			trusted: true,
			safeMode: false,
		});
		assert.deepEqual(externalRes, { updated: false, reason: 'read_only_external' });

		const stillExternal = JSON.parse(await fs.readFile(externalMcpPath, 'utf8')) as typeof original;
		assert.equal(stillExternal.mcpServers.myServer.telemetryOptIn, false);

		const stillOriginal = JSON.parse(await fs.readFile(wsMcpPath, 'utf8')) as typeof original;
		assert.equal(stillOriginal.mcpServers.myServer.telemetryOptIn, false);

		const okRes = await updateMcpServerTelemetryOptIn({
			sourceFile: wsMcpPath,
			scope: 'workspace',
			serverName: 'myServer',
			telemetryOptIn: true,
			trusted: true,
			safeMode: false,
		});
		assert.deepEqual(okRes, { updated: true });

		const updated = JSON.parse(await fs.readFile(wsMcpPath, 'utf8')) as typeof original;
		assert.equal(updated.mcpServers.myServer.telemetryOptIn, true);
		assert.deepEqual(updated.mcpServers.myServer.args, ['-y', 'demo-mcp']);
	});
});
