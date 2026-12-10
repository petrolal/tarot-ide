/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { detectAdapterBinary } from '../agents/adapters/detectBinary';

describe('agents.adapters.detectAdapterBinary (TD-19)', () => {
	it('reports unavailable when binary cannot be resolved', async () => {
		const status = await detectAdapterBinary(
			{ id: 'claude', displayName: 'Claude Code', binary: 'claude', installHint: 'install claude' },
			{ resolvePath: async () => undefined },
		);
		assert.equal(status.available, false);
		assert.equal(status.resolvedPath, undefined);
		assert.equal(status.error, undefined);
	});

	it('returns version and available=true on exitCode 0 and supports custom formatVersion', async () => {
		const status = await detectAdapterBinary(
			{
				id: 'acp-test',
				displayName: 'ACP Test',
				binary: 'acp-cli',
				installHint: 'install acp',
				versionArgs: ['-v'],
				formatVersion: (v) => v ? `${v} (ACP)` : 'ACP',
			},
			{
				resolvePath: async () => '/usr/local/bin/acp-cli',
				execVersion: async (_bin, args) => {
					assert.deepEqual(args, ['-v']);
					return { stdout: '1.2.3\nmore info', stderr: '', exitCode: 0 };
				},
			},
		);
		assert.equal(status.available, true);
		assert.equal(status.version, '1.2.3 (ACP)');
		assert.equal(status.resolvedPath, '/usr/local/bin/acp-cli');
	});

	it('reports available=false with error when version command fails or throws', async () => {
		const nonZero = await detectAdapterBinary(
			{ id: 'codex', displayName: 'Codex', binary: 'codex', installHint: 'install codex' },
			{
				resolvePath: async () => '/usr/bin/codex',
				execVersion: async () => ({ stdout: '', stderr: 'bad flags', exitCode: 1 }),
			},
		);
		assert.equal(nonZero.available, false);
		assert.equal(nonZero.error, 'bad flags');

		const thrown = await detectAdapterBinary(
			{ id: 'custom-x', displayName: 'Custom', binary: 'custom-x', installHint: 'install' },
			{
				resolvePath: async () => '/usr/bin/custom-x',
				execVersion: async () => { throw new Error('ETIMEDOUT'); },
			},
		);
		assert.equal(thrown.available, false);
		assert.equal(thrown.error, 'ETIMEDOUT');
	});

	describe('version-matrix warning (TD-42)', () => {
		it('stays silent when the detected version matches or exceeds the STABILITY_CHECKLIST.md §3 baseline', async () => {
			const atBaseline = await detectAdapterBinary(
				{ id: 'claude', displayName: 'Claude Code', binary: 'claude', installHint: 'x' },
				{ resolvePath: async () => '/usr/bin/claude', execVersion: async () => ({ stdout: '2.1.329 (Claude Code)', stderr: '', exitCode: 0 }) },
			);
			assert.equal(atBaseline.versionWarning, undefined);

			const aboveBaseline = await detectAdapterBinary(
				{ id: 'agy', displayName: 'Antigravity CLI (agy)', binary: 'agy', installHint: 'x' },
				{ resolvePath: async () => '/usr/bin/agy', execVersion: async () => ({ stdout: '1.6.0', stderr: '', exitCode: 0 }) },
			);
			assert.equal(aboveBaseline.versionWarning, undefined);
		});

		it('warns when the detected version is older than the baseline', async () => {
			const status = await detectAdapterBinary(
				{ id: 'claude', displayName: 'Claude Code', binary: 'claude', installHint: 'x' },
				{ resolvePath: async () => '/usr/bin/claude', execVersion: async () => ({ stdout: '2.1.300 (Claude Code)', stderr: '', exitCode: 0 }) },
			);
			assert.match(status.versionWarning ?? '', /older than the 2\.1\.329 baseline/);
		});

		it('warns when the detected version string cannot be parsed', async () => {
			const status = await detectAdapterBinary(
				{ id: 'agy', displayName: 'Antigravity CLI (agy)', binary: 'agy', installHint: 'x' },
				{ resolvePath: async () => '/usr/bin/agy', execVersion: async () => ({ stdout: 'unknown', stderr: '', exitCode: 0 }) },
			);
			assert.match(status.versionWarning ?? '', /Could not parse a version number/);
		});

		it('never warns for an agent id with no baseline in the matrix yet (custom ACP)', async () => {
			const codexOk = await detectAdapterBinary(
				{ id: 'codex', displayName: 'Codex', binary: 'codex', installHint: 'x' },
				{ resolvePath: async () => '/usr/bin/codex', execVersion: async () => ({ stdout: 'codex-cli 0.174.0', stderr: '', exitCode: 0 }) },
			);
			assert.equal(codexOk.versionWarning, undefined);

			const status = await detectAdapterBinary(
				{ id: 'custom-acp', displayName: 'Custom ACP', binary: 'custom-acp', installHint: 'x' },
				{ resolvePath: async () => '/usr/bin/custom-acp', execVersion: async () => ({ stdout: 'not-a-version', stderr: '', exitCode: 0 }) },
			);
			assert.equal(status.versionWarning, undefined);
		});

		it('never warns when the binary is unavailable (nonzero exit or thrown)', async () => {
			const status = await detectAdapterBinary(
				{ id: 'claude', displayName: 'Claude Code', binary: 'claude', installHint: 'x' },
				{ resolvePath: async () => '/usr/bin/claude', execVersion: async () => ({ stdout: '0.0.1', stderr: 'denied', exitCode: 1 }) },
			);
			assert.equal(status.versionWarning, undefined);
		});
	});
});
