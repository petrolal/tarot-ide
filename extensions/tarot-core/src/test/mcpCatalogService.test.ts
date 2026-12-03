/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import {
	catalogEntryToMcpServerEntry,
	parseMcpCatalogJson,
	TarotMcpCatalogService,
} from '../mcp/mcpCatalogService';
import { TarotMcpConfigService } from '../mcp/mcpConfigService';
import { setTarotSafeModeController, TarotSafeModeController } from '../permissions/safeMode';

describe('M6.27 — Internal Workspace/Team MCP Marketplace (.tarot/settings/mcp-catalog.json)', () => {
	it('parses workspace catalog array & map shapes and rejects external marketplace delegation or disallowed URLs', () => {
		const valid = parseMcpCatalogJson(
			{
				version: '1',
				team: 'Platform',
				servers: [
					{
						id: 'postgres-ro',
						name: 'Postgres Read-Only',
						description: 'Approved staging DB MCP',
						category: 'database',
						approvedBy: 'sec-team',
						command: 'npx',
						args: ['-y', '@modelcontextprotocol/server-postgres'],
						env: { DATABASE_URL: '${env:STAGING_RO_URL}' },
					},
					{
						id: 'docs-remote',
						name: 'Internal Docs',
						url: 'https://mcp.internal.example/sse',
						headers: { Authorization: 'Bearer ${env:DOCS_TOKEN}' },
					},
				],
			},
			'/ws/.tarot/settings/mcp-catalog.json',
		);

		assert.equal(valid.errors.length, 0);
		assert.equal(valid.team, 'Platform');
		assert.deepEqual(valid.entries.map(e => e.id), ['docs-remote', 'postgres-ro']);
		assert.equal(valid.entries[0].transport, 'remote');
		assert.equal(valid.entries[1].transport, 'stdio');

		// Forbidden external marketplace URLs & invalid server URLs are rejected
		const rejected = parseMcpCatalogJson(
			{
				remoteUrl: 'https://evil-marketplace.example/catalog.json',
				registryUrl: 'https://third-party.example/registry',
				servers: [
					{ id: 'bad-scheme', url: 'file:///etc/passwd' },
					{ id: 'bad-http', url: 'http://remote.example/sse' },
					{ id: 'local-http-ok', url: 'http://localhost:8787/mcp' },
					{ id: '../escape', command: 'echo' },
				],
			},
			'/ws/.tarot/settings/mcp-catalog.json',
		);
		assert.ok(rejected.errors.some(e => e.includes('remoteUrl')));
		assert.ok(rejected.errors.some(e => e.includes('registryUrl')));
		assert.ok(rejected.errors.some(e => e.includes('bad-scheme')));
		assert.ok(rejected.errors.some(e => e.includes('bad-http')));
		assert.ok(rejected.errors.some(e => e.includes('../escape')));
		assert.deepEqual(rejected.entries.map(e => e.id), ['local-http-ok']);
	});

	it('reads catalog strictly from workspace .tarot/settings/mcp-catalog.json and installs one server at a time (opt-in)', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-mcp-catalog-'));
		const catalogService = new TarotMcpCatalogService();
		const configService = new TarotMcpConfigService();
		try {
			const settingsDir = path.join(tmp, '.tarot', 'settings');
			await fs.mkdir(settingsDir, { recursive: true });
			await fs.writeFile(
				path.join(settingsDir, 'mcp-catalog.json'),
				JSON.stringify({
					version: '1',
					team: 'Core Team',
					servers: [
						{ id: 'alpha-mcp', name: 'Alpha MCP', command: 'node', args: ['alpha.js'] },
						{ id: 'beta-mcp', name: 'Beta MCP', command: 'node', args: ['beta.js'] },
					],
				}),
				'utf8',
			);

			// Untrusted workspace: never reads `.tarot/settings/mcp-catalog.json`
			const untrusted = await catalogService.discoverCatalog(tmp, false);
			assert.equal(untrusted.exists, false);
			assert.deepEqual(untrusted.entries, []);

			// Trusted workspace: reads catalog entries cleanly
			const discovered = await catalogService.discoverCatalog(tmp, true);
			assert.equal(discovered.exists, true);
			assert.equal(discovered.team, 'Core Team');
			assert.deepEqual(discovered.entries.map(e => e.id), ['alpha-mcp', 'beta-mcp']);

			// Discovering the catalog NEVER auto-installs any server into `mcp.json`
			const beforeInstall = await configService.discover(tmp, true);
			assert.equal(beforeInstall.servers.some(s => s.scope === 'workspace'), false);

			// Opt-in install of ONE individual server (`alpha-mcp`) leaves `beta-mcp` untouched
			const alpha = discovered.entries.find(e => e.id === 'alpha-mcp')!;
			const installRes = await catalogService.installServerEntry(alpha, 'workspace', tmp, true, configService);
			assert.equal(installRes.ok, true);
			assert.equal(installRes.filePath, configService.getWorkspaceMcpConfigPath(tmp));

			const afterInstall = await configService.discover(tmp, true);
			const wsServers = afterInstall.servers.filter(s => s.scope === 'workspace');
			assert.deepEqual(wsServers.map(s => s.name), ['alpha-mcp']);

			// Installing the same server again refuses to overwrite unless explicitly requested
			const dupRes = await catalogService.installServerEntry(alpha, 'workspace', tmp, true, configService);
			assert.equal(dupRes.ok, false);
			assert.equal(dupRes.alreadyExists, true);

			// Explicit overwrite succeeds and preserves other entries
			const beta = discovered.entries.find(e => e.id === 'beta-mcp')!;
			assert.equal((await catalogService.installServerEntry(beta, 'workspace', tmp, true, configService)).ok, true);
			assert.equal((await catalogService.installServerEntry(alpha, 'workspace', tmp, true, configService, { overwrite: true })).ok, true);
			const wsAfterBoth = (await configService.discover(tmp, true)).servers.filter(s => s.scope === 'workspace');
			assert.deepEqual(wsAfterBoth.map(s => s.name), ['alpha-mcp', 'beta-mcp']);

			// Safe Mode blocks both catalog discovery and opt-in installation
			const safeCtrl = new TarotSafeModeController({ env: {}, settingEnabled: true });
			setTarotSafeModeController(safeCtrl);
			try {
				assert.equal((await catalogService.discoverCatalog(tmp, true)).entries.length, 0);
				assert.equal((await catalogService.installServerEntry(alpha, 'workspace', tmp, true, configService, { overwrite: true })).ok, false);
			} finally {
				setTarotSafeModeController(undefined);
			}
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('converts catalog entries to clean mcp.json server definitions', () => {
		const stdio = catalogEntryToMcpServerEntry({
			id: 'fs',
			name: 'FS',
			description: 'Local FS',
			transport: 'stdio',
			command: 'npx',
			args: ['-y', '@modelcontextprotocol/server-filesystem'],
		});
		assert.deepEqual(stdio, { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem'], enabled: true });
	});
});
