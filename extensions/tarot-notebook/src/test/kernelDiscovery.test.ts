/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { discoverKernels } from '../kernelDiscovery';

describe('tarot-notebook.kernelDiscovery', () => {
	it('discovers workspace .venv and conda envs when trusted, and blocks in untrusted/Safe Mode', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-nb-kernels-'));
		const wsDir = path.join(tmp, 'ws');
		const homeDir = path.join(tmp, 'home');
		try {
			const venvBin = path.join(wsDir, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin');
			await fs.mkdir(venvBin, { recursive: true });
			await fs.writeFile(
				path.join(venvBin, process.platform === 'win32' ? 'python.exe' : 'python'),
				'',
				'utf8',
			);

			const condaBin = path.join(homeDir, 'miniconda3', 'envs', 'ml', process.platform === 'win32' ? 'Scripts' : 'bin');
			await fs.mkdir(condaBin, { recursive: true });
			await fs.writeFile(
				path.join(condaBin, process.platform === 'win32' ? 'python.exe' : 'python'),
				'',
				'utf8',
			);

			const trustedKernels = await discoverKernels({ workspaceRoot: wsDir, trusted: true, homeDir });
			assert.ok(trustedKernels.some(k => k.source === 'workspace-venv' && k.label.includes('.venv')));
			assert.ok(trustedKernels.some(k => k.source === 'conda' && k.label.includes('ml')));

			const untrustedKernels = await discoverKernels({ workspaceRoot: wsDir, trusted: false, homeDir });
			assert.equal(untrustedKernels.some(k => k.source === 'workspace-venv'), false);

			const safeModeKernels = await discoverKernels({ workspaceRoot: wsDir, trusted: true, safeMode: true, homeDir });
			assert.deepEqual(safeModeKernels, []);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});
