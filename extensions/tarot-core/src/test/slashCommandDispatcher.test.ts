/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { AttachedContext } from '../agents/types';
import { dispatchSlashCommand, parseSlashCommand, SlashCommandHost } from '../views/slashCommandDispatcher';

function createMockHost(overrides: Partial<SlashCommandHost> = {}): {
	host: SlashCommandHost;
	commands: string[];
	attachments: AttachedContext[];
	prompts: Array<{ prompt: string; displayPrompt?: string; explicitSkillIds?: string[] }>;
	cleared: boolean;
	focused: boolean;
	modes: string[];
} {
	const state = {
		commands: [] as string[],
		attachments: [] as AttachedContext[],
		prompts: [] as Array<{ prompt: string; displayPrompt?: string; explicitSkillIds?: string[] }>,
		cleared: false,
		focused: false,
		modes: [] as string[],
	};
	const host: SlashCommandHost = {
		isTrusted: true,
		workspaceRoot: '/workspace',
		executeCommand: async (id) => { state.commands.push(id); },
		generateSpecFromActiveSession: async () => { state.commands.push('generateSpecFromActiveSession'); },
		setMode: async (mode) => { state.modes.push(mode); },
		toggleAgentFocusMode: async () => { state.focused = true; },
		clearSession: () => { state.cleared = true; },
		resolveContextProvider: async (kind) => ({ kind, label: kind, content: `${kind}-content` }),
		addAttachment: (att) => { state.attachments.push(att); },
		runPrompt: async (prompt, opts) => { state.prompts.push({ prompt, ...opts }); },
		discoverSkills: async () => [],
		discoverSteering: async () => [],
		...overrides,
	};
	return { host, ...state };
}

describe('views.slashCommandDispatcher (TD-17)', () => {
	it('parses command token and arguments cleanly', () => {
		assert.deepEqual(parseSlashCommand('  /Review  focus on auth  '), {
			command: '/review',
			args: 'focus on auth',
		});
		assert.deepEqual(parseSlashCommand('/clear'), { command: '/clear', args: '' });
		assert.equal(parseSlashCommand('not a slash command'), undefined);
	});

	it('dispatches built-in commands including /review with gitDiff and problems attachments', async () => {
		const ctx = createMockHost();
		assert.equal(await dispatchSlashCommand('/spec', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/plan', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/review', ctx.host), true);

		assert.deepEqual(ctx.commands, ['tarot.specs.create']);
		assert.deepEqual(ctx.modes, ['plan']);
		assert.equal(ctx.attachments.length, 2);
		assert.equal(ctx.prompts.length, 1);
		assert.match(ctx.prompts[0].prompt, /#Git Diff/);
	});

	it('dispatches dynamic skill and manual steering commands only when workspace is trusted', async () => {
		const untrusted = createMockHost({
			isTrusted: false,
			discoverSkills: async () => [{ id: 'deploy', name: 'Deploy' }],
		});
		assert.equal(await dispatchSlashCommand('/deploy now', untrusted.host), false);
		assert.equal(untrusted.prompts.length, 0);

		const trusted = createMockHost({
			isTrusted: true,
			discoverSkills: async () => [{ id: 'deploy', name: 'Deploy' }],
			discoverSteering: async () => [
				{ id: 'rules', inclusion: 'manual', fileName: 'rules.md', filePath: '/workspace/.tarot/steering/rules.md', body: 'Follow rules' },
				{ id: 'always-doc', inclusion: 'always', fileName: 'always.md', filePath: '/workspace/.tarot/steering/always.md', body: 'Always' },
			],
		});

		assert.equal(await dispatchSlashCommand('/deploy prod', trusted.host), true);
		assert.equal(trusted.prompts[0].prompt, 'prod');
		assert.deepEqual(trusted.prompts[0].explicitSkillIds, ['deploy']);

		assert.equal(await dispatchSlashCommand('/rules', trusted.host), true);
		assert.equal(trusted.attachments.length, 1);
		assert.equal(trusted.attachments[0].kind, 'steering');
		assert.equal(trusted.prompts[1].displayPrompt, '/rules');

		// `always` steering docs are not manually invocable via slash command
		assert.equal(await dispatchSlashCommand('/always-doc', trusted.host), false);
	});

	it('dispatches all M6.2 built-in commands (/diff, /permissions, /model, /recap, /compact, /hook, /schedule, /mcp, /help, /vibe, /workflow, /<agent>)', async () => {
		const events: string[] = [];
		const ctx = createMockHost({
			agentProfiles: [
				{ id: 'default', name: 'Default', origin: 'builtIn' },
				{ id: 'sec-auditor', name: 'Security Auditor', origin: 'workspace' },
			],
			openDiff: async () => { events.push('openDiff'); },
			rewindSession: async () => { events.push('rewind'); },
			undoLastCheckpoint: async () => { events.push('undo'); },
			compactSession: async (guidance) => { events.push(`compact:${guidance ?? ''}`); },
			recapSession: async () => { events.push('recap'); },
			openContextPicker: async () => { events.push('context'); },
			exportSession: async () => { events.push('export'); },
			showHelp: async (md) => { events.push(`help:${md.includes('/permissions')}`); },
			pickModel: async (arg) => { events.push(`model:${arg ?? ''}`); },
			selectAgentProfile: async (id) => { events.push(`profile:${id}`); },
		});

		assert.equal(await dispatchSlashCommand('/diff', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/permissions', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/model sonnet', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/recap', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/compact keep tests', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/hook', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/schedule', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/mcp', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/help', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/vibe', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/workflow', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/rewind', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/undo', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/context', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/export', ctx.host), true);
		assert.equal(await dispatchSlashCommand('/sec-auditor check auth', ctx.host), true);

		assert.deepEqual(ctx.commands, [
			'tarot.permissions.openWorkspacePermissions',
			'tarot.hooks.openEditor',
			'tarot.schedule.openEditor',
			'tarot.mcp.openConfig',
			'tarot.workflows.run',
		]);
		assert.deepEqual(ctx.modes, ['vibe']);
		assert.deepEqual(events, [
			'openDiff',
			'model:sonnet',
			'recap',
			'compact:keep tests',
			'help:true',
			'rewind',
			'undo',
			'context',
			'export',
			'profile:sec-auditor',
		]);
		assert.equal(ctx.prompts.length, 1);
		assert.equal(ctx.prompts[0].prompt, 'check auth');
	});
});
