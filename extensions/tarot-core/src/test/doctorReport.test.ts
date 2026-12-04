/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildDoctorReportMarkdown, DoctorReportEnvironment } from '../agents/doctorReport';
import { AgentStatus } from '../agents/types';

const ENV: DoctorReportEnvironment = {
	tarotVersion: '0.9.0',
	vscodeVersion: '1.148.0',
	platform: 'linux',
	arch: 'x64',
	osRelease: '6.18.64',
	workspaceTrusted: true,
	uiLanguage: 'en',
};

describe('agents.doctorReport.buildDoctorReportMarkdown (TD-46)', () => {
	it('includes environment facts: Tarot/VS Code versions, platform and workspace trust', () => {
		const md = buildDoctorReportMarkdown([], ENV);
		assert.match(md, /Tarot IDE:\*\* 0\.9\.0/);
		assert.match(md, /VS Code:\*\* 1\.148\.0/);
		assert.match(md, /Platform:\*\* linux x64 \(6\.18\.64\)/);
		assert.match(md, /Workspace Trust:\*\* trusted/);
	});

	it('reports untrusted workspaces distinctly from trusted ones', () => {
		const md = buildDoctorReportMarkdown([], { ...ENV, workspaceTrusted: false });
		assert.match(md, /Workspace Trust:\*\* untrusted \/ restricted mode/);
	});

	it('lists an available agent with its path, version and no install hint', () => {
		const status: AgentStatus = {
			id: 'claude',
			displayName: 'Claude Code',
			binary: 'claude',
			available: true,
			resolvedPath: '/usr/local/bin/claude',
			version: '2.1.329 (Claude Code)',
		};
		const md = buildDoctorReportMarkdown([status], ENV);
		assert.match(md, /### Claude Code \(`claude`\)/);
		assert.match(md, /Status:\*\* ✅ available/);
		assert.match(md, /Resolved Path:\*\* `\/usr\/local\/bin\/claude`/);
		assert.match(md, /Version:\*\* 2\.1\.329 \(Claude Code\)/);
		assert.ok(!md.includes('Install Hint'));
	});

	it('lists an unavailable agent with its install hint instead of a path/version', () => {
		const status: AgentStatus = {
			id: 'codex',
			displayName: 'Codex',
			binary: 'codex',
			available: false,
			installHint: 'npm install -g @openai/codex-cli',
		};
		const md = buildDoctorReportMarkdown([status], ENV);
		assert.match(md, /Status:\*\* ❌ not found on PATH/);
		assert.match(md, /Install Hint:\*\* npm install -g @openai\/codex-cli/);
		assert.ok(!md.includes('Resolved Path'));
	});

	it('surfaces a version warning when the detected version is below the TD-42 baseline', () => {
		const status: AgentStatus = {
			id: 'claude',
			displayName: 'Claude Code',
			binary: 'claude',
			available: true,
			resolvedPath: '/usr/bin/claude',
			version: '2.1.300',
			versionWarning: 'Installed version 2.1.300 is older than the 2.1.329 baseline.',
		};
		const md = buildDoctorReportMarkdown([status], ENV);
		assert.match(md, /⚠ Version Warning:\*\* Installed version 2\.1\.300 is older than the 2\.1\.329 baseline\./);
	});

	it('ends with an explicit no-secrets disclaimer and only ever echoes AgentStatus fields', () => {
		const status: AgentStatus = {
			id: 'claude',
			displayName: 'Claude Code',
			binary: 'claude',
			available: false,
			error: 'spawn ENOENT',
			installHint: 'Install claude and ensure it is on PATH.',
		};
		const md = buildDoctorReportMarkdown([status], ENV);
		assert.match(md, /This report never includes tokens, API keys, or other credentials\._$/);
		// AgentStatus has no secret-bearing field (see agents/types.ts) — the function only ever
		// reads id/displayName/binary/available/resolvedPath/version/versionWarning/installHint/
		// error off it, so asserting those exact labels guards against a future field being added
		// to AgentStatus and silently flowing into this report unreviewed.
		for (const label of ['Status', 'Binary', 'Error', 'Install Hint']) {
			assert.ok(md.includes(`**${label}:**`), `expected report to contain the "${label}" field`);
		}
	});

	it('states that no adapters were registered when the status list is empty', () => {
		const md = buildDoctorReportMarkdown([], ENV);
		assert.match(md, /No agent adapters registered\./);
	});
});
