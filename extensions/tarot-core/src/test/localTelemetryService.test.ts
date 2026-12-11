/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { isMcpServerTelemetryOptedIn, parseMcpConfigJson } from '../mcp/mcpConfigService';
import {
	DEFAULT_TELEMETRY_MAX_BYTES,
	DEFAULT_TELEMETRY_RETENTION_DAYS,
	getDefaultTelemetryDir,
	LocalTelemetryService,
	sanitizeTelemetryText,
} from '../telemetry/localTelemetryService';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-telemetry-test-'));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		await fs.rm(dir, { recursive: true, force: true });
	}
});

describe('LocalTelemetryService', () => {
	it('defaults to ~/.tarot-ide/telemetry with 14-day retention and 75 MiB cap', () => {
		const svc = new LocalTelemetryService();
		assert.equal(svc.baseDir, getDefaultTelemetryDir());
		assert.equal(svc.baseDir, path.join(os.homedir(), '.tarot-ide', 'telemetry'));
		assert.equal(svc.retentionDays, DEFAULT_TELEMETRY_RETENTION_DAYS);
		assert.equal(svc.maxBytes, DEFAULT_TELEMETRY_MAX_BYTES);
	});

	it('E02-REQ-01: captures CLI runs for local agents and lazily creates baseDir', async () => {
		const root = await makeTempDir();
		const baseDir = path.join(root, 'nested', 'telemetry');
		const fixedNow = Date.UTC(2026, 11, 11, 15, 30, 0);
		const svc = new LocalTelemetryService({ baseDir, now: () => fixedNow });

		for (const agentId of ['claude', 'codex', 'agy', 'hermes', 'opencode']) {
			const recorded = await svc.recordCliRun({
				agentId,
				model: 'sonnet',
				mode: 'vibe',
				autonomy: 'acceptFileChanges',
				durationMs: 1250,
				outcome: 'success',
				totalTokens: 420,
				toolCount: 2,
			});
			assert.ok(recorded);
			assert.equal(recorded.kind, 'cli_run');
			assert.equal(recorded.agentId, agentId);
		}

		const dailyPath = path.join(baseDir, 'events-2026-12-11.jsonl');
		const raw = await fs.readFile(dailyPath, 'utf8');
		const lines = raw.trim().split('\n').map(l => JSON.parse(l) as Record<string, unknown>);
		assert.equal(lines.length, 5);
		assert.deepEqual(lines.map(l => l.agentId), ['claude', 'codex', 'agy', 'hermes', 'opencode']);
		assert.equal(lines[0].schemaVersion, 1);
		assert.equal(lines[0].durationMs, 1250);
		assert.equal(lines[0].totalTokens, 420);
	});

	it('E02-REQ-01: records opted-in MCP calls and skips non-opted-in MCP calls', async () => {
		const baseDir = await makeTempDir();
		const fixedNow = Date.UTC(2026, 11, 11, 16, 0, 0);
		const svc = new LocalTelemetryService({ baseDir, now: () => fixedNow });

		const skipped = await svc.recordMcpCall({
			serverName: 'github',
			toolName: 'create_issue',
			optedIn: false,
			durationMs: 300,
			outcome: 'success',
		});
		assert.equal(skipped, undefined);

		const recorded = await svc.recordMcpCall({
			serverName: 'context7',
			toolName: 'query-docs',
			optedIn: true,
			durationMs: 180,
			outcome: 'success',
			agentId: 'claude',
		});
		assert.ok(recorded);
		assert.equal(recorded.kind, 'mcp_call');
		assert.equal(recorded.serverName, 'context7');

		const summary = await svc.summarize();
		assert.equal(summary.totalEvents, 1);
		assert.equal(summary.mcpCalls, 1);
		assert.equal(summary.cliRuns, 0);
		assert.equal(summary.byMcpServer.context7?.calls, 1);
		assert.equal(summary.byMcpServer.github, undefined);
	});

	it('E02-REQ-01: redacts secrets in errorSummary and logs warning without crashing on write failure', async () => {
		const root = await makeTempDir();
		const blockingFile = path.join(root, 'not-a-dir');
		await fs.writeFile(blockingFile, 'occupied', 'utf8');

		const warnings: string[] = [];
		const svc = new LocalTelemetryService({
			baseDir: blockingFile,
			onWarn: msg => warnings.push(msg),
		});

		const result = await svc.recordCliRun({
			agentId: 'claude',
			durationMs: 100,
			outcome: 'error',
			errorSummary: 'Auth failed with Bearer abcdef123456 and sk-secretkey123456789',
		});
		assert.equal(result, undefined);
		assert.equal(warnings.length, 1);
		assert.match(warnings[0], /Failed to write telemetry event/);

		const redacted = sanitizeTelemetryText('Bearer mytoken123 api_key=supersecret sk-1234567890abcdef');
		assert.ok(redacted);
		assert.ok(!redacted.includes('mytoken123'));
		assert.ok(!redacted.includes('supersecret'));
		assert.ok(!redacted.includes('sk-1234567890abcdef'));
	});

	it('E02-REQ-03: purges expired .jsonl/.log files first, then oldest files until total size <= maxBytes', async () => {
		const baseDir = await makeTempDir();
		const nowMs = Date.UTC(2026, 11, 20, 12, 0, 0);

		const expiredJsonl = path.join(baseDir, 'events-2026-12-01.jsonl'); // 19 days old > 14
		const expiredLog = path.join(baseDir, 'legacy.log');
		const oldSurviving = path.join(baseDir, 'events-2026-12-10.jsonl'); // 10 days old
		const midSurviving = path.join(baseDir, 'events-2026-12-15.jsonl'); // 5 days old
		const newestSurviving = path.join(baseDir, 'events-2026-12-20.jsonl'); // today

		await fs.writeFile(expiredJsonl, 'x'.repeat(200), 'utf8');
		await fs.writeFile(expiredLog, 'y'.repeat(200), 'utf8');
		const oldMtime = new Date(nowMs - 16 * 86_400_000);
		await fs.utimes(expiredLog, oldMtime, oldMtime);

		await fs.writeFile(oldSurviving, 'a'.repeat(300), 'utf8');
		await fs.writeFile(midSurviving, 'b'.repeat(300), 'utf8');
		await fs.writeFile(newestSurviving, 'c'.repeat(300), 'utf8');

		const svc = new LocalTelemetryService({
			baseDir,
			retentionDays: 14,
			maxBytes: 650,
			now: () => nowMs,
		});

		const res = await svc.enforceRetention();
		assert.deepEqual([...res.deletedExpired].sort(), ['events-2026-12-01.jsonl', 'legacy.log']);
		assert.deepEqual(res.deletedForCap, ['events-2026-12-10.jsonl']);
		assert.equal(res.remainingFiles, 2);
		assert.equal(res.totalBytes, 600);

		const remainingNames = (await fs.readdir(baseDir)).sort();
		assert.deepEqual(remainingNames, ['events-2026-12-15.jsonl', 'events-2026-12-20.jsonl']);
	});

	it('aggregates CLI and MCP summary stats and skips malformed JSONL lines', async () => {
		const baseDir = await makeTempDir();
		const day1 = Date.UTC(2026, 11, 10, 10, 0, 0);
		const day2 = Date.UTC(2026, 11, 11, 10, 0, 0);
		const svc = new LocalTelemetryService({ baseDir, now: () => day2 });

		await svc.recordCliRun({ agentId: 'claude', durationMs: 1000, outcome: 'success', totalTokens: 100, timestampMs: day1 });
		await svc.recordCliRun({ agentId: 'claude', durationMs: 500, outcome: 'error', totalTokens: 50, timestampMs: day2 });
		await svc.recordCliRun({ agentId: 'codex', durationMs: 300, outcome: 'cancelled', timestampMs: day2 });
		await svc.recordMcpCall({ serverName: 'context7', toolName: 'query', optedIn: true, durationMs: 200, outcome: 'success', timestampMs: day2 });

		// Inject a malformed line to verify resilience
		await fs.appendFile(path.join(baseDir, 'events-2026-12-11.jsonl'), '{not valid json\n', 'utf8');

		const all = await svc.summarize();
		assert.equal(all.totalEvents, 4);
		assert.equal(all.cliRuns, 3);
		assert.equal(all.mcpCalls, 1);
		assert.equal(all.totalDurationMs, 2000);
		assert.equal(all.totalTokens, 150);
		assert.deepEqual(all.byOutcome, { success: 2, error: 1, cancelled: 1 });
		assert.equal(all.byAgent.claude.runs, 2);
		assert.equal(all.byAgent.claude.errors, 1);
		assert.equal(all.byAgent.codex.cancelled, 1);
		assert.equal(all.byMcpServer.context7.calls, 1);

		const sinceDay2 = await svc.summarize({ sinceMs: day2 });
		assert.equal(sinceDay2.totalEvents, 3);
		assert.equal(sinceDay2.totalTokens, 50);
	});

	it('INV-4: localTelemetryService has zero vscode imports and zero external network calls', async () => {
		const source = await fs.readFile(
			path.resolve(__dirname, '../../src/telemetry/localTelemetryService.ts'),
			'utf8',
		);
		assert.equal(/\bfrom\s+['"]vscode['"]/.test(source), false);
		assert.equal(/\bfetch\s*\(|node:https?|axios|XMLHttpRequest/.test(source), false);
	});
});

describe('isMcpServerTelemetryOptedIn', () => {
	it('respects telemetryOptIn / telemetry.enabled, server enabled state, and disabledTools wildcards', () => {
		const parsed = parseMcpConfigJson(
			{
				mcpServers: {
					optedIn: {
						command: 'npx',
						args: ['server-a'],
						telemetryOptIn: true,
						disabledTools: ['delete_*'],
					},
					optedInNested: {
						command: 'npx',
						args: ['server-b'],
						telemetry: { enabled: true },
					},
					defaultOff: {
						command: 'npx',
						args: ['server-c'],
					},
					disabledServer: {
						command: 'npx',
						args: ['server-d'],
						enabled: false,
						telemetryOptIn: true,
					},
				},
			},
			'.tarot/settings/mcp.json',
			'workspace',
		);

		assert.equal(parsed.errors.length, 0);
		const byName = new Map(parsed.servers.map(s => [s.name, s]));

		assert.equal(isMcpServerTelemetryOptedIn(byName.get('optedIn')!), true);
		assert.equal(isMcpServerTelemetryOptedIn(byName.get('optedIn')!, 'read_docs'), true);
		assert.equal(isMcpServerTelemetryOptedIn(byName.get('optedIn')!, 'mcp__optedIn__delete_repo'), false);
		assert.equal(isMcpServerTelemetryOptedIn(byName.get('optedInNested')!), true);
		assert.equal(isMcpServerTelemetryOptedIn(byName.get('defaultOff')!), false);
		assert.equal(isMcpServerTelemetryOptedIn(byName.get('disabledServer')!), false);
	});
});
