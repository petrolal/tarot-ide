/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import './vscodeViewTestShim';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import * as vscode from 'vscode';
import { buildHermesArgs, HermesAdapter, parseHermesStreamLine } from '../agents/adapters/hermesAdapter';
import { AgentEvent } from '../agents/types';

describe('agents.adapters.HermesAdapter', () => {
	it('builds --safe-mode in plan mode and --yolo in approveForMe mode with model/reasoning', () => {
		const planArgs = buildHermesArgs(
			{ mode: 'plan', autonomy: 'supervised', model: 'anthropic/claude-sonnet-4', effort: 'high' },
			'Analyze repo',
		);
		assert.deepEqual(planArgs, [
			'chat', '--oneshot', '-Q', '--format', 'stream-json',
			'-m', 'anthropic/claude-sonnet-4',
			'--reasoning', 'high',
			'--safe-mode',
			'-q', 'Analyze repo',
		]);

		const yoloArgs = buildHermesArgs(
			{ mode: 'vibe', autonomy: 'approveForMe', model: 'auto', effort: 'auto' },
			'Fix bug',
		);
		assert.deepEqual(yoloArgs, [
			'chat', '--oneshot', '-Q', '--format', 'stream-json',
			'--yolo',
			'-q', 'Fix bug',
		]);
	});

	it('parses stream-json events and falls back to plain text lines', () => {
		assert.deepEqual(parseHermesStreamLine('{"type":"text","delta":"Hello"}'), [{ type: 'text', content: 'Hello' }]);
		assert.deepEqual(parseHermesStreamLine('{"type":"tool_call","name":"bash","input":"ls"}'), [
			{ type: 'tool_start', toolName: 'bash', content: 'ls' },
		]);
		assert.deepEqual(parseHermesStreamLine('{"type":"error","message":"boom"}'), [{ type: 'error', content: 'boom' }]);
		assert.deepEqual(parseHermesStreamLine('Plain output'), [{ type: 'text', content: 'Plain output' }]);
	});

	it('detects a configured hermes binary and reports missing binary on run()', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-hermes-'));
		try {
			const fakeBin = path.join(tmp, 'hermes');
			await fs.writeFile(fakeBin, '#!/bin/sh\necho "Hermes Agent v0.23.5 (2026.9.24)"\n', { mode: 0o755 });

			const adapter = new HermesAdapter(() => fakeBin);
			const status = await adapter.detect();
			assert.equal(status.id, 'hermes');
			assert.equal(status.displayName, 'Hermes Agent');
			assert.equal(status.available, true);
			assert.match(status.version ?? '', /0\.23\.5/);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}

		const missing = new HermesAdapter(() => '/nonexistent/path/to/hermes');
		const events: AgentEvent[] = [];
		const cts = new vscode.CancellationTokenSource();
		await missing.run(
			{ cwd: '/tmp', prompt: 'hi', mode: 'vibe', autonomy: 'supervised', timeoutMs: 10_000 },
			ev => events.push(ev),
			cts.token,
		);
		cts.dispose();
		assert.ok(events.some(e => e.type === 'error'));
		assert.equal(events[events.length - 1]?.type, 'done');
	});
});
