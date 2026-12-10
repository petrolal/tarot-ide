/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import './vscodeTestShim';

import * as assert from 'node:assert/strict';
import * as cp from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { AcpCatalogEntry } from '../agents/agentCatalog';
import { AcpAdapterDependencies, AcpAgentAdapter } from '../agents/adapters/acpAdapter';
import { parseAcpCapabilities } from '../agents/adapters/acpParser';
import { resolveBinaryPath } from '../agents/processRunner';
import { AgentEvent, AgentRunRequest } from '../agents/types';
import { FAKE_ACP_CLI_PATH, makeTestCancellationToken } from './fakeCliHelper';

function baseRequest(overrides: Partial<AgentRunRequest> = {}): AgentRunRequest {
	return {
		prompt: 'say hi',
		mode: 'vibe',
		autonomy: 'acceptFileChanges',
		cwd: os.tmpdir(),
		timeoutMs: 5_000,
		...overrides,
	};
}

function fakeEntry(): AcpCatalogEntry {
	return {
		id: 'fake-acp',
		displayName: 'Fake ACP Agent',
		binary: FAKE_ACP_CLI_PATH,
		acpArgs: [],
		versionArgs: ['--version'],
		installHint: 'n/a',
	};
}

interface AcpSession {
	readonly logFile: string;
	readLogEntries(): Array<Record<string, unknown>>;
	cleanup(): void;
}

function setupAcpSession(options: {
	requestPermission?: boolean;
	loadSession?: boolean;
	failLoadSession?: boolean;
	imageCap?: boolean;
	extensions?: boolean;
} = {}): AcpSession {
	const logFile = path.join(os.tmpdir(), `tarot-fake-acp-log-${process.pid}-${crypto.randomUUID()}.ndjson`);
	const previous = {
		TAROT_FAKE_ACP_LOG_FILE: process.env.TAROT_FAKE_ACP_LOG_FILE,
		TAROT_FAKE_ACP_REQUEST_PERMISSION: process.env.TAROT_FAKE_ACP_REQUEST_PERMISSION,
		TAROT_FAKE_ACP_LOAD_SESSION: process.env.TAROT_FAKE_ACP_LOAD_SESSION,
		TAROT_FAKE_ACP_LOAD_SESSION_FAIL: process.env.TAROT_FAKE_ACP_LOAD_SESSION_FAIL,
		TAROT_FAKE_ACP_IMAGE_CAP: process.env.TAROT_FAKE_ACP_IMAGE_CAP,
		TAROT_FAKE_ACP_EXTENSIONS: process.env.TAROT_FAKE_ACP_EXTENSIONS,
	};
	process.env.TAROT_FAKE_ACP_LOG_FILE = logFile;
	const setFlag = (key: keyof typeof previous, enabled?: boolean) => {
		if (enabled) {
			process.env[key] = '1';
		} else {
			delete process.env[key];
		}
	};
	setFlag('TAROT_FAKE_ACP_REQUEST_PERMISSION', options.requestPermission);
	setFlag('TAROT_FAKE_ACP_LOAD_SESSION', options.loadSession);
	setFlag('TAROT_FAKE_ACP_LOAD_SESSION_FAIL', options.failLoadSession);
	setFlag('TAROT_FAKE_ACP_IMAGE_CAP', options.imageCap);
	setFlag('TAROT_FAKE_ACP_EXTENSIONS', options.extensions);
	return {
		logFile,
		readLogEntries: () => fs.existsSync(logFile)
			? fs.readFileSync(logFile, 'utf8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l) as Record<string, unknown>)
			: [],
		cleanup: () => {
			for (const [key, value] of Object.entries(previous)) {
				if (value === undefined) {
					delete process.env[key];
				} else {
					process.env[key] = value;
				}
			}
			try {
				fs.unlinkSync(logFile);
			} catch {
				// Best-effort: nothing to assert on temp-file cleanup.
			}
		},
	};
}

describe('agents.adapters.AcpAgentAdapter (TD-42 contract tests)', () => {
	it('runs initialize -> session/new -> session/prompt and streams the agent_message_chunk as text', async () => {
		const session = setupAcpSession();
		try {
			const mcpServers = [{ name: 'fake-mcp', command: 'fake' }];
			const deps: AcpAdapterDependencies = { getMcpServers: async () => mcpServers };
			const adapter = new AcpAgentAdapter(fakeEntry(), deps);
			const events: AgentEvent[] = [];
			await adapter.run(baseRequest({ model: 'opus', effort: 'high' }), e => events.push(e), makeTestCancellationToken().token);

			assert.ok(events.some(e => e.type === 'status'));
			assert.ok(events.some(e => e.type === 'text' && e.content === 'Hello from fake ACP'));
			assert.ok(!events.some(e => e.type === 'error'));
			assert.equal(events[events.length - 1].type, 'done');

			const entries = session.readLogEntries();
			const sessionNew = entries.find(e => e.method === 'session/new');
			assert.ok(sessionNew, 'expected a logged session/new call');
			const newParams = sessionNew!.params as Record<string, unknown>;
			assert.deepEqual(newParams.mcpServers, mcpServers);
			assert.deepEqual(newParams._meta, { model: 'opus', effort: 'high' });

			const sessionPrompt = entries.find(e => e.method === 'session/prompt');
			assert.ok(sessionPrompt, 'expected a logged session/prompt call');
			const promptParams = sessionPrompt!.params as Record<string, unknown>;
			assert.deepEqual(promptParams.prompt, [{ type: 'text', text: 'say hi' }]);
		} finally {
			session.cleanup();
		}
	});

	it('resolves session/request_permission via the composer mode/autonomy fallback (plan/supervised reject, otherwise allow)', async () => {
		const sessionAllow = setupAcpSession({ requestPermission: true });
		try {
			const adapter = new AcpAgentAdapter(fakeEntry(), {});
			await adapter.run(baseRequest({ mode: 'vibe', autonomy: 'acceptFileChanges' }), () => { }, makeTestCancellationToken().token);
			const resultEntry = sessionAllow.readLogEntries().find(e => e.method === 'session/request_permission.result');
			assert.ok(resultEntry);
			const result = resultEntry!.result as { outcome?: { optionId?: string } };
			assert.equal(result.outcome?.optionId, 'allow-1');
		} finally {
			sessionAllow.cleanup();
		}

		const sessionDeny = setupAcpSession({ requestPermission: true });
		try {
			const adapter = new AcpAgentAdapter(fakeEntry(), {});
			await adapter.run(baseRequest({ mode: 'vibe', autonomy: 'supervised' }), () => { }, makeTestCancellationToken().token);
			const resultEntry = sessionDeny.readLogEntries().find(e => e.method === 'session/request_permission.result');
			assert.ok(resultEntry);
			const result = resultEntry!.result as { outcome?: { optionId?: string } };
			assert.equal(result.outcome?.optionId, 'reject-1');
		} finally {
			sessionDeny.cleanup();
		}
	});

	it('emits an error and never spawns when the binary cannot be resolved', async () => {
		const adapter = new AcpAgentAdapter({ ...fakeEntry(), binary: '/nonexistent/path/to/acp-cli' }, {});
		const events: AgentEvent[] = [];
		await adapter.run(baseRequest(), e => events.push(e), makeTestCancellationToken().token);

		assert.equal(events.length, 2);
		assert.equal(events[0].type, 'error');
		assert.equal(events[1].type, 'done');
	});

	it('KI-10: reuses session via session/load when loadSession capability is advertised and emits acpSessionId', async () => {
		const session = setupAcpSession({ loadSession: true });
		try {
			const adapter = new AcpAgentAdapter(fakeEntry(), {});
			const events: AgentEvent[] = [];
			await adapter.run(
				baseRequest({ acpSessionId: 'prev-session-42' }),
				e => events.push(e),
				makeTestCancellationToken().token,
			);

			const entries = session.readLogEntries();
			assert.ok(entries.some(e => e.method === 'session/load'), 'expected session/load to be called');
			assert.equal(entries.some(e => e.method === 'session/new'), false, 'session/new should be skipped on load success');
			const promptEntry = entries.find(e => e.method === 'session/prompt');
			assert.equal((promptEntry?.params as Record<string, unknown>)?.sessionId, 'prev-session-42');
			const sessionStatus = events.find(e => e.type === 'status' && e.metadata?.acpSessionId === 'prev-session-42');
			assert.ok(sessionStatus, 'expected status event carrying acpSessionId');
		} finally {
			session.cleanup();
		}
	});

	it('KI-10: falls back cleanly to session/new when session/load returns an error', async () => {
		const session = setupAcpSession({ loadSession: true, failLoadSession: true });
		try {
			const adapter = new AcpAgentAdapter(fakeEntry(), {});
			const events: AgentEvent[] = [];
			await adapter.run(
				baseRequest({ acpSessionId: 'expired-session-99' }),
				e => events.push(e),
				makeTestCancellationToken().token,
			);

			const entries = session.readLogEntries();
			assert.ok(entries.some(e => e.method === 'session/load'));
			assert.ok(entries.some(e => e.method === 'session/new'), 'expected fallback to session/new');
			assert.ok(!events.some(e => e.type === 'error'));
			assert.ok(events.some(e => e.type === 'text' && e.content === 'Hello from fake ACP'));
		} finally {
			session.cleanup();
		}
	});

	it('KI-10: sends native ACP image content blocks in session/prompt when promptCapabilities.image is true', async () => {
		const session = setupAcpSession({ imageCap: true });
		try {
			const adapter = new AcpAgentAdapter(fakeEntry(), {});
			await adapter.run(
				baseRequest({
					attachments: [
						{
							kind: 'image',
							label: 'ui-bug.png',
							mimeType: 'image/png',
							previewDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
						},
					],
				}),
				() => { },
				makeTestCancellationToken().token,
			);

			const promptEntry = session.readLogEntries().find(e => e.method === 'session/prompt');
			assert.ok(promptEntry);
			const promptBlocks = (promptEntry!.params as Record<string, unknown>).prompt as Array<Record<string, unknown>>;
			assert.equal(promptBlocks.length, 2);
			assert.equal(promptBlocks[0].type, 'text');
			assert.deepEqual(promptBlocks[1], { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' });
		} finally {
			session.cleanup();
		}
	});

	it('KI-11: surfaces extended ACP metadata telemetry and available commands notifications', async () => {
		const session = setupAcpSession({ extensions: true });
		try {
			const adapter = new AcpAgentAdapter(fakeEntry(), {});
			const events: AgentEvent[] = [];
			await adapter.run(baseRequest(), e => events.push(e), makeTestCancellationToken().token);

			const metaEvent = events.find(e => e.type === 'status' && typeof e.metadata?.contextUsagePercent === 'number');
			assert.ok(metaEvent, 'expected metadata status event');
			assert.equal(metaEvent?.metadata?.contextUsagePercent, 42.5);
			assert.deepEqual(metaEvent?.metadata?.turnUsage, { inputTokens: 120, outputTokens: 80, totalTokens: 200 });

			const cmdEvent = events.find(e => e.type === 'status' && Array.isArray(e.metadata?.acpCommands));
			assert.ok(cmdEvent, 'expected dynamic acpCommands status event');
			assert.deepEqual(cmdEvent?.metadata?.acpCommands, [{ name: 'compact', description: 'Compact context' }]);
		} finally {
			session.cleanup();
		}
	});

	it('TD-42 / KI-14 (TAROT_REAL_CLI=1): completes live JSON-RPC initialize handshake with installed ACP CLI (opencode)', async t => {
		if (process.env.TAROT_REAL_CLI !== '1') {
			t.skip('set TAROT_REAL_CLI=1 to run live ACP initialize smoke check');
			return;
		}
		const resolved = await resolveBinaryPath('opencode');
		if (!resolved) {
			t.skip("'opencode' not found on PATH");
			return;
		}
		const initResult = await new Promise<Record<string, unknown>>((resolve, reject) => {
			const child = cp.spawn(resolved, ['acp'], { shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
			let buf = '';
			const timer = setTimeout(() => {
				try { child.kill('SIGKILL'); } catch { /* ignore */ }
				reject(new Error('opencode acp initialize timed out'));
			}, 10_000);
			child.stdout.on('data', (chunk: Buffer) => {
				buf += chunk.toString('utf8');
				for (const line of buf.split('\n')) {
					const trimmed = line.trim();
					if (!trimmed.startsWith('{')) {
						continue;
					}
					try {
						const msg = JSON.parse(trimmed) as { id?: number; result?: Record<string, unknown> };
						if (msg.id === 1 && msg.result) {
							clearTimeout(timer);
							try { child.kill('SIGTERM'); } catch { /* ignore */ }
							resolve(msg.result);
							return;
						}
					} catch {
						// wait for complete line
					}
				}
			});
			child.on('error', err => {
				clearTimeout(timer);
				reject(err);
			});
			child.stdin.write(
				JSON.stringify({
					jsonrpc: '2.0',
					id: 1,
					method: 'initialize',
					params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'tarot-ide', version: '0.2.0' } },
				}) + '\n',
			);
		});
		assert.equal(initResult.protocolVersion, 1);
		const caps = parseAcpCapabilities(initResult);
		assert.equal(typeof caps.loadSession, 'boolean');
		assert.equal(typeof caps.supportsImagePrompt, 'boolean');
	});
});
