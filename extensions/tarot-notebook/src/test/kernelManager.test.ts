/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, it } from 'node:test';
import { KernelSessionManager } from '../kernelManager';

describe('tarot-notebook.kernelManager', () => {
	it('spawns with shell: false and streams execute/complete/inspect/variables over stdio', async () => {
		const calls: Array<{ bin: string; args: readonly string[]; shell: unknown }> = [];
		const fakeSpawn = ((bin: string, args: readonly string[], opts: { shell?: boolean }) => {
			calls.push({ bin, args, shell: opts.shell });
			const child = new EventEmitter() as EventEmitter & {
				pid: number;
				killed: boolean;
				stdin: PassThrough;
				stdout: PassThrough;
				stderr: PassThrough;
				kill: () => boolean;
			};
			child.pid = 999999;
			child.killed = false;
			child.stdin = new PassThrough();
			child.stdout = new PassThrough();
			child.stderr = new PassThrough();
			child.kill = () => {
				child.killed = true;
				return true;
			};

			let buf = '';
			child.stdin.on('data', chunk => {
				buf += chunk.toString('utf8');
				let nl = buf.indexOf('\n');
				while (nl >= 0) {
					const req = JSON.parse(buf.slice(0, nl)) as { op: string; id?: string };
					buf = buf.slice(nl + 1);
					if (req.op === 'start') {
						child.stdout.write(`${JSON.stringify({ type: 'status', id: req.id, state: 'idle' })}\n`);
					} else if (req.op === 'execute') {
						child.stdout.write(`${JSON.stringify({ type: 'output', id: req.id, output: { output_type: 'stream', name: 'stdout', text: 'hello\n' } })}\n`);
						child.stdout.write(`${JSON.stringify({ type: 'execute_reply', id: req.id, status: 'ok', execution_count: 1 })}\n`);
					} else if (req.op === 'complete') {
						child.stdout.write(`${JSON.stringify({ type: 'complete_reply', id: req.id, matches: ['print'], cursor_start: 0, cursor_end: 2 })}\n`);
					} else if (req.op === 'inspect') {
						child.stdout.write(`${JSON.stringify({ type: 'inspect_reply', id: req.id, found: true, data: { 'text/plain': 'print(*args)' } })}\n`);
					} else if (req.op === 'variables') {
						child.stdout.write(`${JSON.stringify({ type: 'variables_reply', id: req.id, variables: [{ name: 'x', type: 'int', value: '42' }] })}\n`);
					}
					nl = buf.indexOf('\n');
				}
			});
			return child as unknown as ReturnType<typeof import('node:child_process').spawn>;
		}) as unknown as typeof import('node:child_process').spawn;

		const mgr = new KernelSessionManager('/fake/bin/tarot_kernel_bridge.py', fakeSpawn);
		await mgr.startLocal({
			id: 'venv:py',
			label: 'Python (.venv)',
			pythonPath: '/ws/.venv/bin/python',
			source: 'workspace-venv',
			detail: '/ws/.venv/bin/python',
		});
		assert.equal(calls.length, 1);
		assert.equal(calls[0].shell, false);

		const streamed: unknown[] = [];
		const res = await mgr.execute('print("hello")', out => streamed.push(out));
		assert.equal(res.status, 'ok');
		assert.equal(res.executionCount, 1);
		assert.equal(streamed.length, 1);

		const comp = await mgr.complete('pr', 2);
		assert.deepEqual(comp.matches, ['print']);

		const insp = await mgr.inspect('print', 5);
		assert.equal(insp.found, true);

		const vars = await mgr.listVariables();
		assert.deepEqual(vars, [{ name: 'x', type: 'int', value: '42' }]);

		mgr.dispose();
	});
});
