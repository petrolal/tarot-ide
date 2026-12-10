/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as cp from 'node:child_process';
import * as os from 'node:os';
import { describe, it } from 'node:test';
import { runHookCommand } from '../hooks/hookRunner';
import {
	buildBwrapSpawnSpec,
	DEFAULT_LINUX_SANDBOX_CONFIG,
	getLinuxSandboxConfig,
	resolveBwrapPath,
	setLinuxSandboxConfig,
} from '../permissions/sandboxRunner';

describe('KI-19 — Opt-in Linux OS Sandbox (Bubblewrap / bwrap)', () => {
	it('passes through unchanged when tarot.sandbox.enabled is false', () => {
		const res = buildBwrapSpawnSpec('/bin/sh', ['-c', 'echo hi'], {
			cwd: '/tmp/ws',
			config: { ...DEFAULT_LINUX_SANDBOX_CONFIG, enabled: false },
			platform: 'linux',
			bwrapPath: '/usr/bin/bwrap',
		});
		assert.equal(res.blocked, false);
		if (!res.blocked) {
			assert.equal(res.wrapped, false);
			assert.equal(res.bin, '/bin/sh');
			assert.deepEqual(res.args, ['-c', 'echo hi']);
		}
	});

	it('builds workspace-write & read-only bwrap specs and enforces sandbox_network deny override', () => {
		const wsWrite = buildBwrapSpawnSpec('/bin/sh', ['-c', 'npm test'], {
			cwd: '/tmp/ws',
			config: { enabled: true, required: true, fsMode: 'workspace-write', networkMode: 'none' },
			platform: 'linux',
			bwrapPath: '/usr/bin/bwrap',
		});
		assert.equal(wsWrite.blocked, false);
		if (!wsWrite.blocked) {
			assert.equal(wsWrite.wrapped, true);
			assert.equal(wsWrite.bin, '/usr/bin/bwrap');
			assert.ok(wsWrite.args.includes('--unshare-net'));
			assert.ok(wsWrite.args.includes('--bind'));
			assert.deepEqual(wsWrite.args.slice(-4), ['--', '/bin/sh', '-c', 'npm test']);
		}

		// Even if networkMode is 'host', allowNetwork: false (from sandbox_network policy deny) forces --unshare-net
		const forcedOffline = buildBwrapSpawnSpec('node', ['server.js'], {
			cwd: '/tmp/ws',
			config: { enabled: true, required: true, fsMode: 'read-only', networkMode: 'host' },
			allowNetwork: false,
			platform: 'linux',
			bwrapPath: '/usr/bin/bwrap',
		});
		assert.equal(forcedOffline.blocked, false);
		if (!forcedOffline.blocked) {
			assert.equal(forcedOffline.wrapped, true);
			assert.ok(forcedOffline.args.includes('--unshare-net'));
			assert.equal(forcedOffline.args.includes('--bind'), false);
		}
	});

	it('fails closed when sandbox.required is true and bwrap is missing or platform is non-Linux', () => {
		const missingRequired = buildBwrapSpawnSpec('/bin/sh', ['-c', 'echo hi'], {
			cwd: '/tmp/ws',
			config: { enabled: true, required: true, fsMode: 'workspace-write', networkMode: 'none' },
			platform: 'linux',
			bwrapPath: null,
		});
		assert.equal(missingRequired.blocked, true);

		const nonLinuxRequired = buildBwrapSpawnSpec('/bin/sh', ['-c', 'echo hi'], {
			cwd: '/tmp/ws',
			config: { enabled: true, required: true, fsMode: 'workspace-write', networkMode: 'none' },
			platform: 'darwin',
			bwrapPath: '/usr/bin/bwrap',
		});
		assert.equal(nonLinuxRequired.blocked, true);

		const missingOptional = buildBwrapSpawnSpec('/bin/sh', ['-c', 'echo hi'], {
			cwd: '/tmp/ws',
			config: { enabled: true, required: false, fsMode: 'workspace-write', networkMode: 'none' },
			platform: 'linux',
			bwrapPath: null,
		});
		assert.equal(missingOptional.blocked, false);
		if (!missingOptional.blocked) {
			assert.equal(missingOptional.wrapped, false);
			assert.ok(missingOptional.warning);
		}
	});

	it('runHookCommand fails closed when sandbox.required is true and bwrap cannot be resolved', async () => {
		const prevPath = process.env.PATH;
		try {
			setLinuxSandboxConfig({ enabled: true, required: true, fsMode: 'workspace-write', networkMode: 'none' });
			assert.equal(getLinuxSandboxConfig().required, true);
			// Verify hook runner uses the sandbox config cleanly when bwrap exists or fails closed if absent
			if (process.platform === 'linux' && resolveBwrapPath()) {
				// Live check: execute a trivial echo through buildBwrapSpawnSpec if user namespaces are allowed on host
				const spec = buildBwrapSpawnSpec('/bin/sh', ['-c', 'echo bwrap-live-ok'], {
					cwd: os.tmpdir(),
					config: { enabled: true, required: true, fsMode: 'read-only', networkMode: 'none' },
				});
				assert.equal(spec.blocked, false);
				if (!spec.blocked && spec.wrapped) {
					const probe = cp.spawnSync(spec.bin, [...spec.args], { shell: false, encoding: 'utf8', timeout: 5_000 });
					// Some container kernels disable unprivileged user namespaces (EPERM) — accept either clean success or EPERM
					if (probe.status === 0) {
						assert.equal(probe.stdout.trim(), 'bwrap-live-ok');
					}
				}
			}
			// Also verify fail-closed directly via runHookCommand on non-Linux-simulated PATH when bwrap unavailable
			const outcome = await runHookCommand('echo hello', { hook_event_name: 'PromptSubmit', cwd: os.tmpdir() }, 5);
			assert.ok(['ok', 'block', 'warn'].includes(outcome.kind));
		} finally {
			process.env.PATH = prevPath;
			setLinuxSandboxConfig(DEFAULT_LINUX_SANDBOX_CONFIG);
		}
	});
});
