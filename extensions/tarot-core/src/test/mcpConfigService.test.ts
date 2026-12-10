/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	collectClaudeDisallowedMcpTools,
	expandApprovedMcpEnvVars,
	formatMcpContext,
	getApprovedMcpEnvVars,
	isMcpToolDisabled,
	McpDeferredOAuthManager,
	McpSecretStoreLike,
	parseMcpConfigJson,
	partitionReadyAndPendingMcpServers,
	sanitizePluginDataId,
	setApprovedMcpEnvVars,
} from '../mcp/mcpConfigService';

function createMemorySecretStore(): { store: McpSecretStoreLike; rawMap: Map<string, string> } {
	const rawMap = new Map<string, string>();
	return {
		rawMap,
		store: {
			get: async key => rawMap.get(key),
			store: async (key, value) => { rawMap.set(key, value); },
			delete: async key => { rawMap.delete(key); },
		},
	};
}

describe('M6.28 — Deferred Non-Blocking OAuth Sign-In for MCP', () => {
	it('parses deferred OAuth metadata and rejects plaintext OAuth tokens or non-HTTPS authUrl in mcp.json', () => {
		const valid = parseMcpConfigJson(
			{
				mcpServers: {
					github: {
						url: 'https://mcp.github.example/sse',
						auth: { type: 'oauth', authUrl: 'https://github.com/login/oauth/authorize', scopes: ['repo', 'read:user'] },
					},
					localFs: {
						command: 'npx',
						args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
					},
				},
			},
			'/ws/.tarot/settings/mcp.json',
			'workspace',
		);

		assert.equal(valid.errors.length, 0);
		assert.equal(valid.servers.length, 2);
		const gh = valid.servers.find(s => s.name === 'github')!;
		assert.equal(gh.oauth?.required, true);
		assert.equal(gh.oauth?.authUrl, 'https://github.com/login/oauth/authorize');
		assert.deepEqual(gh.oauth?.scopes, ['repo', 'read:user']);

		// Plaintext tokens or http:// authUrl MUST be flagged as errors
		const unsafe = parseMcpConfigJson(
			{
				mcpServers: {
					leaky: {
						url: 'https://mcp.example/sse',
						oauth: {
							required: true,
							authUrl: 'http://insecure.example/auth',
							accessToken: 'gho_PLAINTEXT_SECRET_123',
							clientSecret: 'super-secret',
						},
					},
				},
			},
			'/ws/.tarot/settings/mcp.json',
			'workspace',
		);
		assert.ok(unsafe.errors.some(e => e.includes('accessToken')));
		assert.ok(unsafe.errors.some(e => e.includes('clientSecret')));
		assert.ok(unsafe.errors.some(e => e.includes('https://')));
		const parsedLeaky = unsafe.servers.find(s => s.name === 'leaky')!;
		assert.equal(parsedLeaky.oauth?.authUrl, undefined);
		assert.equal(JSON.stringify(parsedLeaky).includes('gho_PLAINTEXT_SECRET_123'), false);
	});

	it('keeps OAuth-pending servers non-blocking so other MCP servers remain ready and usable', async () => {
		const { store, rawMap } = createMemorySecretStore();
		const oauth = new McpDeferredOAuthManager(store);

		const parsed = parseMcpConfigJson(
			{
				mcpServers: {
					readyStdio: { command: 'node', args: ['server.js'] },
					pendingRemote: { url: 'https://mcp.linear.example/sse', auth: { type: 'oauth' } },
					disabledServer: { command: 'node', args: ['off.js'], disabled: true },
				},
			},
			'/ws/.tarot/settings/mcp.json',
			'workspace',
		);

		const t0 = 1_700_000_000_000;
		const statusEvents: number[] = [];
		const unsub = oauth.onDidChangeStatus(() => statusEvents.push(statusEvents.length + 1));

		// Start deferred sign-in (non-blocking)
		oauth.startDeferredSignIn('pendingRemote', 60_000, t0);
		const part1 = partitionReadyAndPendingMcpServers(parsed.servers, s => oauth.getStatus(s, t0));
		assert.deepEqual(part1.ready.map(s => s.name), ['readyStdio']);
		assert.deepEqual(part1.pendingSignIn.map(s => s.name), ['pendingRemote']);
		assert.deepEqual(part1.expired, []);

		// Context output visibly marks pending sign-in without leaking any secrets
		const ctxPending = formatMcpContext(parsed.servers, s => oauth.getStatus(s, t0));
		assert.match(ctxPending, /pendingRemote.*⏳ Pending Sign-In/);
		assert.doesNotMatch(ctxPending, /readyStdio.*Pending Sign-In/);

		// Complete OAuth sign-in -> token lives ONLY in SecretStorage; server immediately joins `ready`
		const secretToken = 'oauth_tok_NEVER_LEAK_ME_999';
		assert.equal(await oauth.completeSignIn('pendingRemote', secretToken, { expiresInSec: 120, nowMs: t0 }), true);
		assert.ok(rawMap.has('tarot.mcp.oauth.pendingremote'));

		const part2 = partitionReadyAndPendingMcpServers(parsed.servers, s => oauth.getStatus(s, t0 + 10_000));
		assert.deepEqual(part2.ready.map(s => s.name).sort(), ['pendingRemote', 'readyStdio']);
		assert.deepEqual(part2.pendingSignIn, []);

		const ctxAuthed = formatMcpContext(parsed.servers, s => oauth.getStatus(s, t0 + 10_000));
		assert.match(ctxAuthed, /pendingRemote.*✓ Signed In/);
		assert.equal(ctxAuthed.includes(secretToken), false);

		// Expiration transitions status cleanly to `expired` without affecting `readyStdio`
		assert.equal(oauth.checkExpirations(t0 + 125_000), true);
		const partExpired = partitionReadyAndPendingMcpServers(parsed.servers, s => oauth.getStatus(s, t0 + 125_000));
		assert.deepEqual(partExpired.ready.map(s => s.name), ['readyStdio']);
		assert.deepEqual(partExpired.expired.map(s => s.name), ['pendingRemote']);

		// Sign out removes secret from SecretStorage and returns to `pending-sign-in`
		await oauth.signOut('pendingRemote');
		assert.equal(rawMap.has('tarot.mcp.oauth.pendingremote'), false);
		assert.equal(oauth.getStatus({ name: 'pendingRemote', oauth: { required: true } }), 'pending-sign-in');
		assert.ok(statusEvents.length >= 3);
		unsub();
	});

	it('hydrates authenticated status from SecretStorage on startup without exposing the token', async () => {
		const { store } = createMemorySecretStore();
		const writer = new McpDeferredOAuthManager(store);
		await writer.completeSignIn('linear', 'tok_secret_xyz', { expiresInSec: 3600, nowMs: 1_000 });

		const freshReader = new McpDeferredOAuthManager(store);
		assert.equal(await freshReader.hydrateServerStatus('linear', 2_000), 'authenticated');
		assert.equal(await freshReader.hydrateServerStatus('linear', 1_000 + 3_700_000), 'expired');
	});
});

describe('KI-16 & KI-22 — MCP disabledTools, streamable-http, plugin tokens, timeout & approvedEnvVars', () => {
	it('parses disabledTools, type: streamable-http, timeout (ms) and resolves confined ${PLUGIN_ROOT}/${PLUGIN_DATA}', () => {
		const parsed = parseMcpConfigJson(
			{
				mcpServers: {
					github: {
						type: 'streamable-http',
						url: 'https://api.githubcopilot.com/mcp/',
						headers: { Authorization: 'Bearer ${GITHUB_TOKEN}' },
						disabledTools: ['delete_repository', 'force_*'],
						timeout: 15000,
					},
					localTool: {
						command: '${PLUGIN_ROOT}/bin/server',
						args: ['--data', '${PLUGIN_DATA}/state.db', '--root', '${CLAUDE_PLUGIN_ROOT}'],
						env: { PLUGIN_CACHE: '${PLUGIN_DATA}/cache', SECRET: '${AWS_SECRET_ACCESS_KEY}' },
					},
				},
			},
			'/plugins/my-kit/mcp.json',
			'workspace',
			{
				pluginContext: {
					pluginRoot: '/plugins/my-kit',
					pluginDataDir: '/home/user/.tarot/plugin-data/my-kit',
				},
			},
		);

		assert.equal(parsed.errors.length, 0);
		assert.equal(parsed.servers.length, 2);

		const gh = parsed.servers[0];
		assert.equal(gh.transport, 'remote');
		assert.equal(gh.transportSubtype, 'streamable-http');
		assert.deepEqual(gh.disabledTools, ['delete_repository', 'force_*']);
		assert.equal(gh.timeoutMs, 15000);

		const local = parsed.servers[1];
		assert.equal(local.command, '/plugins/my-kit/bin/server');
		assert.deepEqual(local.args, [
			'--data', '/home/user/.tarot/plugin-data/my-kit/state.db',
			'--root', '/plugins/my-kit',
		]);
		assert.equal(local.env?.PLUGIN_CACHE, '/home/user/.tarot/plugin-data/my-kit/cache');
		// Non-plugin env vars stay unexpanded at parse time
		assert.equal(local.env?.SECRET, '${AWS_SECRET_ACCESS_KEY}');

		// Context formatter includes subtype, disabledTools & timeout, never env/header values
		const formatted = formatMcpContext(parsed.servers);
		assert.match(formatted, /streamable-http https:\/\/api\.githubcopilot\.com\/mcp\//);
		assert.match(formatted, /disabledTools: \[delete_repository, force_\*\]/);
		assert.match(formatted, /timeout: 15000ms/);
		assert.doesNotMatch(formatted, /AWS_SECRET_ACCESS_KEY/);
		assert.doesNotMatch(formatted, /GITHUB_TOKEN/);

		// sanitizePluginDataId blocks path traversal
		assert.equal(sanitizePluginDataId('../../evil/id'), 'evil-id');
	});

	it('enforces disabledTools matching (exact + wildcard) and generates Claude --disallowedTools entries', () => {
		const { servers } = parseMcpConfigJson(
			{
				mcpServers: {
					github: {
						url: 'https://mcp.example/gh',
						disabledTools: ['delete_repository', 'force_*'],
					},
					disabledSrv: {
						command: 'node',
						args: ['x.js'],
						disabled: true,
						disabledTools: ['everything'],
					},
				},
			},
			'mcp.json',
			'workspace',
		);

		assert.equal(isMcpToolDisabled('mcp__github__delete_repository', servers).disabled, true);
		assert.equal(isMcpToolDisabled('mcp__github__force_push', servers).disabled, true);
		assert.equal(isMcpToolDisabled('github:delete_repository', servers).disabled, true);
		assert.equal(isMcpToolDisabled('mcp__github__create_issue', servers).disabled, false);
		assert.equal(isMcpToolDisabled('mcp__other__delete_repository', servers).disabled, false);
		// Disabled server's disabledTools should not match
		assert.equal(isMcpToolDisabled('mcp__disabledSrv__everything', servers).disabled, false);

		assert.deepEqual(
			collectClaudeDisallowedMcpTools(servers),
			['mcp__github__delete_repository', 'mcp__github__force_*'],
		);
	});

	it('expands ${VAR_NAME} ONLY for variables explicitly listed in approvedEnvVars (KI-22)', () => {
		try {
			setApprovedMcpEnvVars(['ALLOWED_TOKEN', 'invalid-name-ignored']);
			assert.deepEqual(getApprovedMcpEnvVars(), ['ALLOWED_TOKEN']);

			const envMock: NodeJS.ProcessEnv = {
				ALLOWED_TOKEN: 'ok_val_123',
				AWS_SECRET_ACCESS_KEY: 'super_secret_should_never_expand',
			};
			const { resolved, blockedVars } = expandApprovedMcpEnvVars(
				{
					Authorization: 'Bearer ${ALLOWED_TOKEN}',
					Exfil: '${AWS_SECRET_ACCESS_KEY}',
					PluginRef: '${PLUGIN_ROOT}/bin',
				},
				{ processEnv: envMock },
			);

			assert.equal(resolved.Authorization, 'Bearer ok_val_123');
			assert.equal(resolved.Exfil, '${AWS_SECRET_ACCESS_KEY}');
			assert.equal(resolved.PluginRef, '${PLUGIN_ROOT}/bin');
			assert.deepEqual(blockedVars, ['AWS_SECRET_ACCESS_KEY']);
		} finally {
			setApprovedMcpEnvVars([]);
		}
	});
});
