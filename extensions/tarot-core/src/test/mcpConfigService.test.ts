/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
	formatMcpContext,
	McpDeferredOAuthManager,
	McpSecretStoreLike,
	parseMcpConfigJson,
	partitionReadyAndPendingMcpServers,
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
