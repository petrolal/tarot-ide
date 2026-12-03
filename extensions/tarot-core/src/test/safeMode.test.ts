/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { TarotCustomAgentService } from '../agents/customAgentService';
import { runGitEventHooks, runHooksForTrigger, TarotHookEngine } from '../hooks/hookEngine';
import { HookDefinition } from '../hooks/hookTypes';
import { TarotMcpConfigService } from '../mcp/mcpConfigService';
import {
	isTarotSafeModeActive,
	parseSafeModeEnvFlag,
	SAFE_MODE_ENV_VAR,
	setTarotSafeModeController,
	TarotSafeModeController,
} from '../permissions/safeMode';
import { TarotPowersService } from '../powers/powersService';
import { TarotSkillsService } from '../skills/skillsService';
import { TarotSteeringService } from '../steering/steeringService';

describe('M6.33 — Safe Mode (Emergency Boot without AGENTS.md/Hooks/MCP/Skills)', () => {
	it('activates from TAROT_SAFE_MODE env var or tarot.safeMode setting and requires explicit confirmation to exit', () => {
		assert.equal(parseSafeModeEnvFlag({}), false);
		assert.equal(parseSafeModeEnvFlag({ [SAFE_MODE_ENV_VAR]: '0' }), false);
		assert.equal(parseSafeModeEnvFlag({ [SAFE_MODE_ENV_VAR]: 'false' }), false);
		assert.equal(parseSafeModeEnvFlag({ [SAFE_MODE_ENV_VAR]: '1' }), true);
		assert.equal(parseSafeModeEnvFlag({ [SAFE_MODE_ENV_VAR]: 'TRUE' }), true);

		const envCtrl = new TarotSafeModeController({ env: { [SAFE_MODE_ENV_VAR]: '1' } });
		assert.equal(envCtrl.isActive(), true);
		assert.equal(envCtrl.getState().source, 'env');
		assert.equal(envCtrl.getState().envActivated, true);

		// Cannot exit without explicit user confirmation
		assert.deepEqual(envCtrl.disable({ confirmed: false }), { ok: false, reason: 'confirmation-required' });
		assert.equal(envCtrl.isActive(), true);

		// Setting sync to `false` never silently disables Safe Mode
		assert.equal(envCtrl.syncFromSetting(false), 'needs-confirmation');
		assert.equal(envCtrl.isActive(), true);

		// Explicit confirmation exits Safe Mode and notifies listeners
		const transitions: boolean[] = [];
		const unsub = envCtrl.onDidChange(st => transitions.push(st.active));
		assert.deepEqual(envCtrl.disable({ confirmed: true }), { ok: true });
		assert.equal(envCtrl.isActive(), false);
		assert.deepEqual(transitions, [false]);

		// Enabling via setting takes effect immediately
		assert.equal(envCtrl.syncFromSetting(true), 'enabled');
		assert.equal(envCtrl.isActive(), true);
		assert.deepEqual(transitions, [false, true]);
		unsub();
	});

	it('blocks reading/executing AGENTS.md, Steering, Hooks, MCP, Skills, Powers, and Custom Agents when active', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-safe-mode-'));
		try {
			// Populate real `.tarot/` artifacts + root AGENTS.md in a trusted workspace
			await fs.writeFile(path.join(tmp, 'AGENTS.md'), '# Root instructions\nAlways do X.\n', 'utf8');
			await fs.mkdir(path.join(tmp, '.tarot', 'steering', 'subagents'), { recursive: true });
			await fs.mkdir(path.join(tmp, '.tarot', 'steering', 'output-styles'), { recursive: true });
			await fs.writeFile(path.join(tmp, '.tarot', 'steering', 'rules.md'), '---\ninclusion: always\n---\nRule body\n', 'utf8');
			await fs.writeFile(path.join(tmp, '.tarot', 'steering', 'subagents', 'validation.md'), '---\ninclusion: manual\n---\nSubagent note\n', 'utf8');
			await fs.writeFile(path.join(tmp, '.tarot', 'steering', 'output-styles', 'custom-style.md'), '---\nname: Custom\n---\nCustom persona\n', 'utf8');

			await fs.mkdir(path.join(tmp, '.tarot', 'hooks'), { recursive: true });
			await fs.writeFile(
				path.join(tmp, '.tarot', 'hooks', 'lint.json'),
				JSON.stringify({
					version: 'v1',
					hooks: [{ name: 'save-lint', enabled: true, trigger: 'PostFileSave', action: { type: 'command', command: 'echo ran' } }],
				}),
				'utf8',
			);

			await fs.mkdir(path.join(tmp, '.tarot', 'settings'), { recursive: true });
			await fs.writeFile(
				path.join(tmp, '.tarot', 'settings', 'mcp.json'),
				JSON.stringify({ mcpServers: { localTool: { command: 'node', args: ['-v'] } } }),
				'utf8',
			);

			await fs.mkdir(path.join(tmp, '.tarot', 'skills', 'demo-skill'), { recursive: true });
			await fs.writeFile(path.join(tmp, '.tarot', 'skills', 'demo-skill', 'SKILL.md'), '---\nname: Demo\ndescription: Demo skill\n---\nInstructions\n', 'utf8');

			await fs.mkdir(path.join(tmp, '.tarot', 'powers', 'demo-power'), { recursive: true });
			await fs.writeFile(
				path.join(tmp, '.tarot', 'powers', 'demo-power', 'plugin.json'),
				JSON.stringify({ name: 'Demo Power', keywords: ['demo'] }),
				'utf8',
			);

			await fs.mkdir(path.join(tmp, '.tarot', 'agents'), { recursive: true });
			await fs.writeFile(
				path.join(tmp, '.tarot', 'agents', 'reviewer.json'),
				JSON.stringify({ name: 'Reviewer', prompt: 'Review code.' }),
				'utf8',
			);

			const steering = new TarotSteeringService();
			const hooks = new TarotHookEngine();
			const mcp = new TarotMcpConfigService();
			const skills = new TarotSkillsService();
			const powers = new TarotPowersService(skills);
			const customAgents = new TarotCustomAgentService();

			const ctrl = new TarotSafeModeController({ env: {}, settingEnabled: true });
			setTarotSafeModeController(ctrl);
			try {
				assert.equal(isTarotSafeModeActive(), true);

				// 1. Steering & AGENTS.md: nothing read
				assert.deepEqual(await steering.discover(tmp, { trusted: true }), []);
				assert.equal(await steering.loadSubagentMemory(tmp, 'validation', true), undefined);
				assert.equal(await steering.updateSubagentMemory(tmp, 'validation', ['should not write'], true), undefined);
				const styles = await steering.discoverOutputStyles(tmp, true);
				assert.equal(styles.some(s => s.scope === 'workspace' || s.id === 'custom-style'), false);

				// 2. Hooks: nothing discovered and nothing executed (neither standard nor Git/PR triggers)
				assert.deepEqual(await hooks.discover(tmp, true), []);
				let commandCalls = 0;
				const fakeHook: HookDefinition = {
					id: 'file#h',
					name: 'h',
					enabled: true,
					trigger: 'PostFileSave',
					timeout: 30,
					action: { type: 'command', command: 'echo hi' },
					scope: 'workspace',
					sourceFile: 'file',
				};
				await runHooksForTrigger([fakeHook], 'PostFileSave', { cwd: tmp }, {
					runCommand: async () => { commandCalls++; return { kind: 'ok', stdout: 'ran' }; },
				});
				await runGitEventHooks(
					[{ ...fakeHook, trigger: 'on:push' }],
					'on:push',
					tmp,
					{ branch: 'main', headSha: 'abc', changedFiles: [], stagedFiles: [] },
					{ trusted: true, isGitRepo: true, runCommand: async () => { commandCalls++; return { kind: 'ok', stdout: 'ran' }; } },
				);
				assert.equal(commandCalls, 0);

				// 3. MCP, Skills, Powers, Custom Agents: zero workspace `.tarot/` files loaded
				assert.deepEqual((await mcp.discover(tmp, true)).servers, []);
				assert.deepEqual(await skills.discover(tmp, true), []);
				assert.deepEqual(await powers.discover(tmp, true), []);
				const agents = await customAgents.discover(tmp, true);
				assert.equal(agents.some(a => a.origin === 'workspace' || a.origin === 'user'), false);

				// 4. After explicit confirmed exit, normal discovery resumes cleanly
				assert.equal(ctrl.disable({ confirmed: true }).ok, true);
				assert.equal(isTarotSafeModeActive(), false);
				assert.ok((await steering.discover(tmp, { trusted: true })).some(d => d.fileName === 'AGENTS.md'));
				assert.ok((await hooks.discover(tmp, true)).some(h => h.name === 'save-lint'));
				assert.ok((await mcp.discover(tmp, true)).servers.some(s => s.name === 'localTool'));
				assert.ok((await skills.discover(tmp, true)).some(s => s.id === 'demo-skill'));
			} finally {
				setTarotSafeModeController(undefined);
			}
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});
