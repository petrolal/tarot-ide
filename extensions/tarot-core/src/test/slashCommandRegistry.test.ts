/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import {
	buildSlashCommandCatalog,
	BUILT_IN_SLASH_COMMANDS,
	filterSlashCommands,
	formatSlashHelpMarkdown,
	resolveSlashInput,
} from '../commands/slashCommandRegistry';

describe('commands.slashCommandRegistry (M6.2)', () => {
	it('includes all required M6.2 built-in commands across all 4 static categories', () => {
		const names = new Set(BUILT_IN_SLASH_COMMANDS.map(c => c.command));
		const required = [
			'/spec', '/quick-spec', '/bugfix', '/plan', '/vibe', '/workflow', '/focus',
			'/review', '/diff', '/rewind', '/undo',
			'/compact', '/recap', '/context', '/clear', '/export', '/help',
			'/model', '/permissions', '/hook', '/schedule', '/mcp', '/steering',
		];
		for (const cmd of required) {
			assert.ok(names.has(cmd), `Expected built-in command ${cmd}`);
		}
	});

	it('merges dynamic custom agents, skills, and manual/auto steering without duplicating built-ins', () => {
		const catalog = buildSlashCommandCatalog({
			agentProfiles: [
				{ id: 'default', name: 'Default', origin: 'builtIn' },
				{ id: 'security-auditor', name: 'Security Auditor', description: 'Audits code', origin: 'workspace' },
				{ id: 'plan', name: 'Shadow Builtin', origin: 'workspace' },
			],
			skills: [
				{ id: 'deploy', name: 'Deploy', description: 'Deploy service' },
				{ id: 'security-auditor', name: 'Collision', description: 'Ignored because agent took ID' },
			],
			steeringDocs: [
				{ id: 'release-checklist', inclusion: 'manual', fileName: 'release.md', description: 'Release steps' },
				{ id: 'always-on', inclusion: 'always', fileName: 'always.md' },
			],
		});

		const dynamic = catalog.filter(c => c.category === 'dynamic');
		assert.deepEqual(
			dynamic.map(d => ({ command: d.command, kind: d.dynamicKind })),
			[
				{ command: '/security-auditor', kind: 'agent' },
				{ command: '/deploy', kind: 'skill' },
				{ command: '/release-checklist', kind: 'steering' },
			],
		);
	});

	it('filters commands with prefix, alias, fuzzy subsequence, and description ranking', () => {
		const catalog = buildSlashCommandCatalog();

		// Prefix match ranks exact/prefix first
		const rev = filterSlashCommands(catalog, '/rev');
		assert.equal(rev[0].command, '/review');

		// Fuzzy subsequence ("qsp" -> /quick-spec)
		const qsp = filterSlashCommands(catalog, 'qsp');
		assert.ok(qsp.some(c => c.command === '/quick-spec'));

		// Alias match ("/workflow-run" -> /workflow)
		const wf = filterSlashCommands(catalog, '/workflow-run');
		assert.equal(wf[0].command, '/workflow');

		// Description match ("cron" -> /schedule)
		const cron = filterSlashCommands(catalog, 'cron');
		assert.ok(cron.some(c => c.command === '/schedule'));
	});

	it('resolves aliases and arguments cleanly and formats /help markdown', () => {
		const catalog = buildSlashCommandCatalog();
		const resolved = resolveSlashInput('/workflow-run feature-pipeline', catalog);
		assert.equal(resolved?.canonicalCommand, '/workflow');
		assert.equal(resolved?.args, 'feature-pipeline');
		assert.equal(resolved?.matchedItem?.command, '/workflow');

		const compact = resolveSlashInput('/compact keep migration notes', catalog);
		assert.equal(compact?.canonicalCommand, '/compact');
		assert.equal(compact?.args, 'keep migration notes');

		const help = formatSlashHelpMarkdown(catalog);
		assert.match(help, /Workflow & Modes/);
		assert.match(help, /`\/permissions`/);
		assert.match(help, /`\/help`/);
	});
});
