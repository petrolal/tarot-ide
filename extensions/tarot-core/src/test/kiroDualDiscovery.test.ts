/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import {
	normalizeLegacyAgentFields,
	parseCustomAgentFile,
	resolveAgentKnowledgeResources,
	resolveAgentSkillResources,
	resolveConfinedAgentFileResources,
	TarotCustomAgentService,
	upgradeLegacyAgentJson,
} from '../agents/customAgentService';
import { TarotCrewService } from '../crew/crewService';
import { TarotMcpConfigService, isMcpToolDisabled } from '../mcp/mcpConfigService';
import { loadTarotIgnoreMatcher } from '../context/ignoreService';
import { TarotHookEngine } from '../hooks/hookEngine';
import { buildAgentScopeRules, evaluateCapability } from '../permissions/policyEngine';
import { matchPowersForPrompt, parsePowerManifest, TarotPowersService } from '../powers/powersService';
import { TarotSkillsService } from '../skills/skillsService';
import { TarotSpecService } from '../specs/specService';
import { TarotSteeringService } from '../steering/steeringService';
import { TarotRecipeLoader } from '../workflows/recipeLoader';

describe('KI-05 & KI-08 — Custom Agents dual discovery (.kiro/agents/), Kiro permissions schema & file://.kiro/ confinement', () => {
	it('discovers ~/.kiro/agents and .kiro/agents with .tarot/ precedence, accepts nested permissions.rules, and strips workspace allow (M7.10)', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ki05-agents-'));
		try {
			const ws = path.join(tmp, 'ws');
			const userTarot = path.join(tmp, 'home', '.tarot', 'agents');
			const userKiro = path.join(tmp, 'home', '.kiro', 'agents');
			await fs.mkdir(path.join(ws, '.tarot', 'agents'), { recursive: true });
			await fs.mkdir(path.join(ws, '.kiro', 'agents'), { recursive: true });
			await fs.mkdir(userTarot, { recursive: true });
			await fs.mkdir(userKiro, { recursive: true });

			// User Kiro agent with nested permissions: { rules: [...] } (no version field)
			await fs.writeFile(
				path.join(userKiro, 'auditor.json'),
				JSON.stringify({
					name: 'Kiro Auditor',
					description: 'From ~/.kiro/agents',
					prompt: 'Audit everything carefully.',
					resources: ['file://.kiro/steering/security.md'],
					permissions: {
						rules: [
							{ capability: 'shell', effect: 'deny', pattern: 'rm -rf *' },
							{ capability: 'fs_read', effect: 'allow', pattern: 'src/**' },
						],
					},
				}),
				'utf8',
			);

			// Workspace Kiro agent attempting to escalate with an `allow` rule + a valid `deny` rule
			await fs.writeFile(
				path.join(ws, '.kiro', 'agents', 'reviewer.json'),
				JSON.stringify({
					name: 'Kiro Reviewer',
					description: 'Workspace Kiro agent',
					permissions: {
						rules: [
							{ capability: 'shell', effect: 'allow', pattern: '*' },
							{ capability: 'fs_write', effect: 'deny', pattern: '**/.env*' },
						],
					},
				}),
				'utf8',
			);

			// Conflict: same ID in .tarot/agents/ wins over .kiro/agents/
			await fs.writeFile(
				path.join(ws, '.kiro', 'agents', 'shared.json'),
				JSON.stringify({ name: 'From Kiro', description: 'kiro' }),
				'utf8',
			);
			await fs.writeFile(
				path.join(ws, '.tarot', 'agents', 'shared.json'),
				JSON.stringify({ name: 'From Tarot', description: 'tarot' }),
				'utf8',
			);

			class TestCustomAgentService extends TarotCustomAgentService {
				override getUserAgentsDir(): string { return userTarot; }
				override getUserKiroAgentsDir(): string { return userKiro; }
			}
			const svc = new TestCustomAgentService();

			const trustedProfiles = await svc.discover(ws, true, { includeKiro: true });
			const auditor = trustedProfiles.find(p => p.id === 'auditor');
			assert.ok(auditor, 'expected ~/.kiro/agents/auditor.json to be discovered');
			assert.equal(auditor.origin, 'user');
			assert.equal(auditor.permissions?.length, 2);

			const reviewer = trustedProfiles.find(p => p.id === 'reviewer');
			assert.ok(reviewer, 'expected .kiro/agents/reviewer.json to be discovered');
			assert.equal(reviewer.origin, 'workspace');
			// M7.10 security invariant: workspace agent `allow` rule is stripped; `deny` rule is kept
			const enforcedScope = buildAgentScopeRules(reviewer, { trusted: true });
			assert.equal(enforcedScope.length, 1);
			assert.equal(enforcedScope[0].effect, 'deny');
			const shellVerdict = evaluateCapability([{ id: 'agent', rules: enforcedScope }], 'shell', 'ls');
			assert.notEqual(shellVerdict.effect, 'allow');

			// Precedence: .tarot/agents/shared.json beats .kiro/agents/shared.json
			const shared = trustedProfiles.find(p => p.id === 'shared');
			assert.equal(shared?.name, 'From Tarot');

			// Untrusted workspace skips .kiro/agents/ and .tarot/agents/
			const untrustedProfiles = await svc.discover(ws, false, { includeKiro: true });
			assert.equal(untrustedProfiles.some(p => p.id === 'reviewer'), false);
			assert.equal(untrustedProfiles.some(p => p.id === 'auditor'), true);

			// Disabling Kiro interop skips ~/.kiro/agents/ and .kiro/agents/
			const tarotOnly = await svc.discover(ws, true, { includeKiro: false });
			assert.equal(tarotOnly.some(p => p.id === 'auditor'), false);
			assert.equal(tarotOnly.some(p => p.id === 'reviewer'), false);
			assert.equal(tarotOnly.some(p => p.id === 'shared'), true);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('resolves confined file://.kiro/... resources and blocks path traversal, ignored files, and disabled interop (KI-08)', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ki08-res-'));
		try {
			const ws = path.join(tmp, 'ws');
			await fs.mkdir(path.join(ws, '.kiro', 'steering'), { recursive: true });
			await fs.writeFile(path.join(ws, '.kiro', 'steering', 'arch.md'), '# Architecture\nUse hexagonal layers.\n', 'utf8');
			await fs.writeFile(path.join(ws, '.kiro', 'steering', 'secret.md'), 'TOP SECRET', 'utf8');
			await fs.writeFile(path.join(tmp, 'outside.txt'), 'ESCAPED', 'utf8');

			const resolved = await resolveConfinedAgentFileResources(
				[
					'file://.kiro/steering/arch.md',
					'file://.kiro/steering/secret.md',
					'file://../outside.txt',
					'skill://some-skill',
				],
				ws,
				{
					includeKiro: true,
					isIgnored: rel => rel.endsWith('secret.md'),
				},
			);
			assert.equal(resolved.length, 1);
			assert.equal(resolved[0].relativePath, '.kiro/steering/arch.md');
			assert.match(resolved[0].content, /hexagonal layers/);

			// When includeKiro === false, file://.kiro/... is skipped
			const disabled = await resolveConfinedAgentFileResources(
				['file://.kiro/steering/arch.md'],
				ws,
				{ includeKiro: false },
			);
			assert.equal(disabled.length, 0);

			// Sanity check parseCustomAgentFile directly with nested permissions.rules
			const parsed = parseCustomAgentFile(
				JSON.stringify({ name: 'X', permissions: { rules: [{ capability: 'web_fetch', effect: 'deny' }] } }),
				'.json',
				'x',
				'workspace',
				'x.json',
			);
			assert.equal(parsed?.permissions?.length, 1);
			assert.equal(parsed?.permissions?.[0].capability, 'web_fetch');
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});

describe('KI-05 & KI-06 — Skills, Powers (Agent Plugins 1.0/1.1), Workflows & MCP dual discovery', () => {
	it('discovers Skills from ~/.kiro/skills and .kiro/skills with .tarot/ precedence and trust gating', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ki05-skills-'));
		try {
			const ws = path.join(tmp, 'ws');
			const userTarot = path.join(tmp, 'home', '.tarot', 'skills');
			const userKiro = path.join(tmp, 'home', '.kiro', 'skills');
			await fs.mkdir(path.join(userKiro, 'kiro-global'), { recursive: true });
			await fs.mkdir(path.join(ws, '.kiro', 'skills', 'deploy'), { recursive: true });
			await fs.mkdir(path.join(ws, '.tarot', 'skills', 'deploy'), { recursive: true });
			await fs.mkdir(path.join(ws, '.kiro', 'skills', 'kiro-only'), { recursive: true });

			await fs.writeFile(path.join(userKiro, 'kiro-global', 'SKILL.md'), '---\nname: Kiro Global\ndescription: Global skill\n---\nRun checks.', 'utf8');
			await fs.writeFile(path.join(ws, '.kiro', 'skills', 'deploy', 'SKILL.md'), '---\nname: Deploy Kiro\ndescription: kiro\n---\nKiro deploy.', 'utf8');
			await fs.writeFile(path.join(ws, '.tarot', 'skills', 'deploy', 'SKILL.md'), '---\nname: Deploy Tarot\ndescription: tarot\n---\nTarot deploy.', 'utf8');
			await fs.writeFile(path.join(ws, '.kiro', 'skills', 'kiro-only', 'SKILL.md'), '---\nname: Kiro Only\ndescription: ws\n---\nBody.', 'utf8');

			class TestSkillsService extends TarotSkillsService {
				override getGlobalSkillsDir(): string { return userTarot; }
				override getGlobalKiroSkillsDir(): string { return userKiro; }
			}
			const svc = new TestSkillsService();

			const trusted = await svc.discover(ws, true, undefined, { includeKiro: true });
			assert.equal(trusted.find(s => s.id === 'kiro-global')?.scope, 'global');
			assert.equal(trusted.find(s => s.id === 'kiro-only')?.scope, 'workspace');
			assert.equal(trusted.find(s => s.id === 'deploy')?.name, 'Deploy Tarot');

			const untrusted = await svc.discover(ws, false, undefined, { includeKiro: true });
			assert.equal(untrusted.some(s => s.id === 'kiro-only'), false);
			assert.equal(untrusted.some(s => s.id === 'kiro-global'), true);

			const tarotOnly = await svc.discover(ws, true, undefined, { includeKiro: false });
			assert.deepEqual(tarotOnly.map(s => s.id), ['deploy']);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('discovers Powers from .kiro/powers/ supporting Agent Plugins 1.0/1.1 author object, dev.kiro/*.md steering & hooks.json (KI-06)', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ki06-powers-'));
		try {
			const ws = path.join(tmp, 'ws');
			const userTarot = path.join(tmp, 'home', '.tarot', 'powers');
			const userKiro = path.join(tmp, 'home', '.kiro', 'powers');
			const powerDir = path.join(ws, '.kiro', 'powers', 'stripe-kit');
			await fs.mkdir(path.join(powerDir, 'dev.kiro'), { recursive: true });
			await fs.mkdir(path.join(powerDir, 'skills', 'webhooks'), { recursive: true });

			await fs.writeFile(
				path.join(powerDir, 'plugin.json'),
				JSON.stringify({
					name: 'Stripe Kit',
					version: '1.1.0',
					description: 'Stripe payments and webhooks power',
					author: { name: 'Stripe Inc.', email: 'dev@stripe.com' },
					keywords: ['stripe', 'webhook'],
				}),
				'utf8',
			);
			await fs.writeFile(
				path.join(powerDir, 'dev.kiro', 'payments.md'),
				'Always verify Stripe webhook signatures with the raw request body.',
				'utf8',
			);
			await fs.writeFile(
				path.join(powerDir, 'skills', 'webhooks', 'SKILL.md'),
				'---\nname: Stripe Webhooks\ndescription: Handle webhook events\n---\nVerify signatures.',
				'utf8',
			);
			await fs.writeFile(
				path.join(powerDir, 'hooks.json'),
				JSON.stringify([
					{
						name: 'stripe-lint',
						version: '1',
						when: { type: 'PostToolUse' },
						then: { type: 'askAgent', prompt: 'Verify idempotency keys.' },
					},
				]),
				'utf8',
			);

			const manifestCheck = parsePowerManifest(
				{ name: 'ObjAuthor', author: { name: 'Acme Corp' } },
				'obj',
			);
			assert.equal(manifestCheck?.author, 'Acme Corp');

			class TestPowersService extends TarotPowersService {
				override getGlobalPowersDir(): string { return userTarot; }
				override getGlobalKiroPowersDir(): string { return userKiro; }
			}
			const svc = new TestPowersService(new TarotSkillsService());

			const discovered = await svc.discover(ws, true, { includeKiro: true });
			assert.equal(discovered.length, 1);
			const p = discovered[0];
			assert.equal(p.id, 'stripe-kit');
			assert.equal(p.manifest.author, 'Stripe Inc.');
			assert.match(p.steeringContext ?? '', /verify Stripe webhook signatures/);
			assert.equal(p.hooks?.length, 1);
			assert.equal(p.hooks?.[0].name, 'stripe-lint');

			const activated = matchPowersForPrompt(discovered, 'Help me debug a stripe webhook handler');
			assert.equal(activated.activePowers.length, 1);
			assert.match(activated.summaryContext ?? '', /verify Stripe webhook signatures/);
			assert.equal(activated.hooks?.length, 1);

			// Disabling Kiro interop skips .kiro/powers/
			const disabled = await svc.discover(ws, true, { includeKiro: false });
			assert.equal(disabled.length, 0);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('discovers Workflows from .kiro/workflows/ and ~/.kiro/workflows/ with .tarot/ precedence', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ki05-wf-'));
		try {
			const ws = path.join(tmp, 'ws');
			const userTarot = path.join(tmp, 'home', '.tarot', 'workflows');
			const userKiro = path.join(tmp, 'home', '.kiro', 'workflows');
			await fs.mkdir(userKiro, { recursive: true });
			await fs.mkdir(path.join(ws, '.kiro', 'workflows'), { recursive: true });
			await fs.mkdir(path.join(ws, '.tarot', 'workflows'), { recursive: true });

			const makeRecipe = (name: string, desc: string) => JSON.stringify({
				name,
				description: desc,
				steps: [{ id: 's1', type: 'step', agent: 'reviewer', prompt: 'Hello' }],
			});
			await fs.writeFile(path.join(userKiro, 'global-kiro.workflow.json'), makeRecipe('global-kiro', 'From ~/.kiro'), 'utf8');
			await fs.writeFile(path.join(ws, '.kiro', 'workflows', 'release.workflow.json'), makeRecipe('release', 'From .kiro'), 'utf8');
			await fs.writeFile(path.join(ws, '.tarot', 'workflows', 'release.workflow.json'), makeRecipe('release', 'From .tarot'), 'utf8');

			class TestRecipeLoader extends TarotRecipeLoader {
				override getUserWorkflowsDir(): string { return userTarot; }
				override getUserKiroWorkflowsDir(): string { return userKiro; }
			}
			const loader = new TestRecipeLoader(undefined);

			const res = await loader.discover(ws, true, { includeKiro: true });
			assert.equal(res.recipes.find(r => r.name === 'global-kiro')?.recipe.description, 'From ~/.kiro');
			assert.equal(res.recipes.find(r => r.name === 'release')?.recipe.description, 'From .tarot');

			const untrusted = await loader.discover(ws, false, { includeKiro: true });
			assert.equal(untrusted.recipes.some(r => r.name === 'release'), false);
			assert.equal(untrusted.recipes.some(r => r.name === 'global-kiro'), true);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('discovers MCP servers from ~/.kiro/settings/mcp.json (including legacy Powers section) and .kiro/settings/mcp.json with .tarot/ precedence', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ki05-mcp-'));
		try {
			const ws = path.join(tmp, 'ws');
			const userTarot = path.join(tmp, 'home', '.tarot', 'settings', 'mcp.json');
			const userKiro = path.join(tmp, 'home', '.kiro', 'settings', 'mcp.json');
			await fs.mkdir(path.dirname(userKiro), { recursive: true });
			await fs.mkdir(path.join(ws, '.kiro', 'settings'), { recursive: true });
			await fs.mkdir(path.join(ws, '.tarot', 'settings'), { recursive: true });

			await fs.writeFile(
				userKiro,
				JSON.stringify({
					mcpServers: {
						github: { command: 'npx', args: ['-y', '@kiro/github-mcp'] },
					},
					Powers: {
						supabase: {
							mcpServers: {
								'supabase-db': { url: 'https://mcp.supabase.example/sse' },
							},
						},
					},
				}),
				'utf8',
			);
			await fs.writeFile(
				path.join(ws, '.kiro', 'settings', 'mcp.json'),
				JSON.stringify({
					mcpServers: {
						docs: { command: 'node', args: ['kiro-docs.js'] },
						shared: { command: 'node', args: ['from-kiro.js'] },
					},
				}),
				'utf8',
			);
			await fs.writeFile(
				path.join(ws, '.tarot', 'settings', 'mcp.json'),
				JSON.stringify({
					mcpServers: {
						shared: { command: 'node', args: ['from-tarot.js'] },
					},
				}),
				'utf8',
			);

			class TestMcpService extends TarotMcpConfigService {
				override getGlobalMcpConfigPath(): string { return userTarot; }
				override getGlobalKiroMcpConfigPath(): string { return userKiro; }
			}
			const svc = new TestMcpService();

			const discovered = await svc.discover(ws, true, undefined, { includeKiro: true });
			const byName = new Map(discovered.servers.map(s => [s.name, s]));
			assert.equal(byName.get('github')?.scope, 'global');
			assert.equal(byName.get('supabase-db')?.scope, 'global');
			assert.equal(byName.get('supabase-db')?.transport, 'remote');
			assert.equal(byName.get('docs')?.scope, 'workspace');
			assert.deepEqual(byName.get('shared')?.args, ['from-tarot.js']);

			const untrusted = await svc.discover(ws, false, undefined, { includeKiro: true });
			assert.equal(untrusted.servers.some(s => s.name === 'docs'), false);
			assert.equal(untrusted.servers.some(s => s.name === 'supabase-db'), true);

			const tarotOnly = await svc.discover(ws, true, undefined, { includeKiro: false });
			assert.deepEqual(tarotOnly.servers.map(s => s.name), ['shared']);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});

describe('KI-14 — End-to-end drop-in .kiro/ workspace interoperability suite (100% BYOA, zero kiro-cli required)', () => {
	it('loads a complete Kiro workspace across all layers (specs + .config.kiro, steering, hooks, agents, skills, powers, workflows, mcp, .kiroignore)', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ki14-e2e-'));
		try {
			const ws = path.join(tmp, 'repo');
			const emptyHome = path.join(tmp, 'empty-home');
			await fs.mkdir(path.join(ws, '.kiro', 'specs', 'payments'), { recursive: true });
			await fs.mkdir(path.join(ws, '.kiro', 'steering'), { recursive: true });
			await fs.mkdir(path.join(ws, '.kiro', 'hooks'), { recursive: true });
			await fs.mkdir(path.join(ws, '.kiro', 'agents'), { recursive: true });
			await fs.mkdir(path.join(ws, '.kiro', 'skills', 'audit'), { recursive: true });
			await fs.mkdir(path.join(ws, '.kiro', 'powers', 'billing', 'dev.kiro'), { recursive: true });
			await fs.mkdir(path.join(ws, '.kiro', 'workflows'), { recursive: true });
			await fs.mkdir(path.join(ws, '.kiro', 'settings'), { recursive: true });

			// 1. .kiroignore
			await fs.writeFile(path.join(ws, '.kiroignore'), '.env\nsecrets/**\n', 'utf8');
			// 2. Spec + .config.kiro (design-first)
			await fs.writeFile(
				path.join(ws, '.kiro', 'specs', 'payments', '.config.kiro'),
				JSON.stringify({ specId: 'spec-pay-1', specType: 'feature', workflowType: 'design-first' }),
				'utf8',
			);
			await fs.writeFile(path.join(ws, '.kiro', 'specs', 'payments', 'design.md'), '# Payments Design\n', 'utf8');
			await fs.writeFile(path.join(ws, '.kiro', 'specs', 'payments', 'tasks.md'), '- [ ] 1. Implement ledger\n', 'utf8');
			// 3. Steering
			await fs.writeFile(path.join(ws, '.kiro', 'steering', 'standards.md'), '---\ninclusion: always\n---\nUse strict TypeScript.', 'utf8');
			// 4. Legacy .kiro.hook with PreTaskExec alias
			await fs.writeFile(
				path.join(ws, '.kiro', 'hooks', 'pre-task.kiro.hook'),
				JSON.stringify({
					name: 'pre-task-check',
					when: { type: 'PreTaskExec' },
					then: { type: 'askAgent', prompt: 'Check invariants before task.' },
				}),
				'utf8',
			);
			// 5. Custom Agent with Kiro permissions.rules + file://.kiro/ resource
			await fs.writeFile(
				path.join(ws, '.kiro', 'agents', 'finops.json'),
				JSON.stringify({
					name: 'FinOps',
					description: 'Billing specialist',
					resources: ['file://.kiro/steering/standards.md'],
					permissions: { rules: [{ capability: 'shell', effect: 'deny', match: ['rm *'] }] },
				}),
				'utf8',
			);
			// 6. Skill
			await fs.writeFile(path.join(ws, '.kiro', 'skills', 'audit', 'SKILL.md'), '---\nname: Audit\ndescription: Ledger audit\n---\nVerify totals.', 'utf8');
			// 7. Power (Agent Plugins 1.1 with object author, dev.kiro/*.md, ${PLUGIN_ROOT} mcp.json)
			await fs.writeFile(
				path.join(ws, '.kiro', 'powers', 'billing', 'plugin.json'),
				JSON.stringify({ name: 'Billing Power', author: { name: 'FinTeam' }, keywords: ['invoice'] }),
				'utf8',
			);
			await fs.writeFile(path.join(ws, '.kiro', 'powers', 'billing', 'dev.kiro', 'rules.md'), 'Round cents with banker rounding.', 'utf8');
			await fs.writeFile(
				path.join(ws, '.kiro', 'powers', 'billing', 'mcp.json'),
				JSON.stringify({ mcpServers: { ledger: { command: '${PLUGIN_ROOT}/bin/ledger', disabledTools: ['drop_db'] } } }),
				'utf8',
			);
			// 8. Workflow
			await fs.writeFile(
				path.join(ws, '.kiro', 'workflows', 'ship.workflow.json'),
				JSON.stringify({ name: 'ship', description: 'Ship checks', steps: [{ id: 's1', type: 'step', agent: 'reviewer', prompt: 'Review' }] }),
				'utf8',
			);
			// 9. Workspace MCP with streamable-http + disabledTools + timeout
			await fs.writeFile(
				path.join(ws, '.kiro', 'settings', 'mcp.json'),
				JSON.stringify({
					mcpServers: {
						stripe: {
							type: 'streamable-http',
							url: 'https://mcp.stripe.example/v1',
							disabledTools: ['refund_all'],
							timeout: 20000,
						},
					},
				}),
				'utf8',
			);

			// Verify every layer end-to-end
			const ignore = await loadTarotIgnoreMatcher(ws, { homeDir: emptyHome, includeKiro: true });
			assert.equal(ignore.isIgnored('secrets/api.key'), true);

			const specs = await new TarotSpecService().listSpecs(ws);
			assert.equal(specs.length, 1);
			assert.equal(specs[0].workflowType, 'design-first');
			assert.equal(specs[0].specId, 'spec-pay-1');

			class IsolatedSteering extends TarotSteeringService {
				override getGlobalSteeringDir(): string { return path.join(emptyHome, '.tarot', 'steering'); }
				override getGlobalKiroSteeringDir(): string { return path.join(emptyHome, '.kiro', 'steering'); }
			}
			const steering = await new IsolatedSteering().resolveForTurn({
				workspaceRoot: ws,
				prompt: 'implement invoice',
				activeFiles: [],
				attachments: [],
				trusted: true,
			});
			assert.match(steering.formattedContext ?? '', /strict TypeScript/);

			class IsolatedHooks extends TarotHookEngine {
				override getGlobalHooksDir(): string { return path.join(emptyHome, '.tarot', 'hooks'); }
				override getGlobalKiroHooksDir(): string { return path.join(emptyHome, '.kiro', 'hooks'); }
			}
			const hooks = await new IsolatedHooks().discover(ws, true, { includeKiro: true });
			assert.equal(hooks.some(h => h.name === 'pre-task-check' && h.trigger === 'PreTaskExecution'), true);

			class IsolatedAgents extends TarotCustomAgentService {
				override getUserAgentsDir(): string { return path.join(emptyHome, '.tarot', 'agents'); }
				override getUserKiroAgentsDir(): string { return path.join(emptyHome, '.kiro', 'agents'); }
			}
			const agents = await new IsolatedAgents().discover(ws, true, { includeKiro: true });
			const finops = agents.find(a => a.id === 'finops');
			assert.ok(finops);
			const resBlocks = await resolveConfinedAgentFileResources(finops.resources, ws, { includeKiro: true });
			assert.equal(resBlocks.length, 1);

			class IsolatedSkills extends TarotSkillsService {
				override getGlobalSkillsDir(): string { return path.join(emptyHome, '.tarot', 'skills'); }
				override getGlobalKiroSkillsDir(): string { return path.join(emptyHome, '.kiro', 'skills'); }
			}
			const skillsSvc = new IsolatedSkills();
			const skills = await skillsSvc.discover(ws, true, undefined, { includeKiro: true });
			assert.equal(skills.some(s => s.id === 'audit'), true);

			class IsolatedPowers extends TarotPowersService {
				override getGlobalPowersDir(): string { return path.join(emptyHome, '.tarot', 'powers'); }
				override getGlobalKiroPowersDir(): string { return path.join(emptyHome, '.kiro', 'powers'); }
			}
			const powers = await new IsolatedPowers(skillsSvc).discover(ws, true, { includeKiro: true });
			const activated = matchPowersForPrompt(powers, 'generate invoice');
			assert.equal(activated.activePowers.length, 1);
			assert.match(activated.summaryContext ?? '', /banker rounding/);
			assert.equal(activated.mcpServers[0].command, path.join(ws, '.kiro', 'powers', 'billing', 'bin', 'ledger'));

			class IsolatedRecipes extends TarotRecipeLoader {
				override getUserWorkflowsDir(): string { return path.join(emptyHome, '.tarot', 'workflows'); }
				override getUserKiroWorkflowsDir(): string { return path.join(emptyHome, '.kiro', 'workflows'); }
			}
			const wf = await new IsolatedRecipes(undefined).discover(ws, true, { includeKiro: true });
			assert.equal(wf.recipes.some(r => r.name === 'ship'), true);

			class IsolatedMcp extends TarotMcpConfigService {
				override getGlobalMcpConfigPath(): string { return path.join(emptyHome, '.tarot', 'settings', 'mcp.json'); }
				override getGlobalKiroMcpConfigPath(): string { return path.join(emptyHome, '.kiro', 'settings', 'mcp.json'); }
			}
			const mcp = await new IsolatedMcp().discover(ws, true, activated.mcpServers, { includeKiro: true });
			assert.equal(isMcpToolDisabled('mcp__stripe__refund_all', mcp.servers).disabled, true);
			assert.equal(isMcpToolDisabled('mcp__ledger__drop_db', mcp.servers).disabled, true);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});

describe('KI-18 — Confined resource globs (file://, skill://) & knowledge:// Crew bridge', () => {
	it('expands workspace-confined file:// and skill:// globs while blocking traversal and ignored files', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ki18-globs-'));
		try {
			const ws = path.join(tmp, 'ws');
			await fs.mkdir(path.join(ws, 'docs', 'api'), { recursive: true });
			await fs.mkdir(path.join(ws, '.tarot', 'skills', 'sec-audit'), { recursive: true });
			await fs.mkdir(path.join(ws, '.kiro', 'skills', 'perf-check'), { recursive: true });
			await fs.writeFile(path.join(ws, 'docs', 'overview.md'), '# Overview\nCore system.', 'utf8');
			await fs.writeFile(path.join(ws, 'docs', 'api', 'auth.md'), '# Auth API\nJWT flow.', 'utf8');
			await fs.writeFile(path.join(ws, 'docs', 'api', 'secret.md'), 'DO NOT INCLUDE', 'utf8');
			await fs.writeFile(path.join(tmp, 'escape.md'), 'OUTSIDE', 'utf8');

			const blocks = await resolveConfinedAgentFileResources(
				['file://docs/**/*.md', 'file://../*.md'],
				ws,
				{
					includeKiro: true,
					isIgnored: rel => rel.endsWith('secret.md'),
				},
			);
			assert.deepEqual(
				blocks.map(b => b.relativePath).sort(),
				['docs/api/auth.md', 'docs/overview.md'],
			);

			const skills = [
				{ id: 'sec-audit', skillFilePath: path.join(ws, '.tarot', 'skills', 'sec-audit', 'SKILL.md') },
				{ id: 'perf-check', skillFilePath: path.join(ws, '.kiro', 'skills', 'perf-check', 'SKILL.md') },
				{ id: 'other', skillFilePath: path.join(ws, '.tarot', 'skills', 'other', 'SKILL.md') },
			];
			const matched = resolveAgentSkillResources(
				['skill://.tarot/skills/**/SKILL.md', 'skill://.kiro/skills/**/SKILL.md'],
				skills,
				ws,
				{ includeKiro: true },
			);
			assert.deepEqual(matched.sort(), ['other', 'perf-check', 'sec-audit']);

			const tarotOnlyMatched = resolveAgentSkillResources(
				['skill://sec-*', 'skill://.kiro/skills/**/SKILL.md'],
				skills,
				ws,
				{ includeKiro: false },
			);
			assert.deepEqual(tarotOnlyMatched, ['sec-audit']);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('bridges knowledge:// URIs to TarotCrewService local Knowledge Library and respects ignore filters', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ki18-know-'));
		try {
			const ws = path.join(tmp, 'ws');
			await fs.mkdir(path.join(ws, 'docs'), { recursive: true });
			const guidePath = path.join(ws, 'docs', 'billing.md');
			const secretPath = path.join(ws, 'docs', 'billing-secret.md');
			await fs.writeFile(guidePath, 'Billing uses idempotency keys and exponential backoff for retries.', 'utf8');
			await fs.writeFile(secretPath, 'Billing secret key sk_live_1234567890.', 'utf8');

			const crew = new TarotCrewService();
			const src = await crew.addKnowledgeSource(ws, path.join(ws, 'docs'));
			await crew.scanKnowledgeSource(ws, src.id);

			const blocks = await resolveAgentKnowledgeResources(
				['knowledge://idempotency backoff'],
				ws,
				crew,
				{ isIgnored: rel => rel.endsWith('billing-secret.md') },
			);
			assert.equal(blocks.length, 1);
			assert.equal(blocks[0].relativePath, 'knowledge/docs/billing.md');
			assert.match(blocks[0].content, /idempotency keys/);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});

describe('KI-17 — Legacy custom agent normalizer (toolsSettings / allowedTools) & deterministic upgrade', () => {
	it('normalizes toolsSettings.deniedPaths into deny rules and NEVER grants workspace allow rules (M7.10)', () => {
		const legacyWorkspaceJson = JSON.stringify({
			name: 'Legacy Security Bot',
			description: 'Legacy 2.x agent',
			allowedTools: ['fs_read', 'grep'],
			toolAliases: { read: 'fs_read' },
			toolsSettings: {
				fs_read: { deniedPaths: ['**/.env*', 'secrets/**'], allowedPaths: ['src/**'] },
				execute_bash: { deniedCommands: ['rm -rf *'], allowedCommands: ['*'] },
			},
			prompt: 'Review security.',
		});

		const parsedWs = parseCustomAgentFile(legacyWorkspaceJson, '.json', 'legacy-sec', 'workspace', 'legacy-sec.json');
		assert.ok(parsedWs);
		assert.deepEqual(parsedWs.tools, ['fs_read', 'grep']);
		// Workspace origin MUST have only `deny` rules (never `allow` from allowedPaths/allowedCommands)
		assert.equal(parsedWs.permissions?.length, 2);
		assert.equal(parsedWs.permissions?.every(r => r.effect === 'deny'), true);

		// Deterministic upgrade produces clean Tarot v1 JSON without legacy keys and logs security warnings
		const upgradedWs = upgradeLegacyAgentJson(legacyWorkspaceJson, 'workspace', 'legacy-sec.json');
		assert.ok(upgradedWs);
		assert.equal(upgradedWs.changed, true);
		assert.ok(upgradedWs.warnings.some(w => w.includes('cannot grant allow')));
		const upgradedObj = JSON.parse(upgradedWs.upgradedJson) as Record<string, unknown>;
		assert.equal(upgradedObj.toolsSettings, undefined);
		assert.equal(upgradedObj.allowedTools, undefined);
		assert.equal(upgradedObj.toolAliases, undefined);
		assert.deepEqual(upgradedObj.tools, ['fs_read', 'grep']);
		const perms = upgradedObj.permissions as { version: number; rules: Array<{ effect: string }> };
		assert.equal(perms.version, 1);
		assert.equal(perms.rules.every(r => r.effect === 'deny'), true);

		// User-scoped legacy agent MAY keep its own allow rules
		const userNorm = normalizeLegacyAgentFields(JSON.parse(legacyWorkspaceJson) as Record<string, unknown>, 'user');
		assert.equal(userNorm.rules.some(r => r.effect === 'allow' && r.capability === 'fs_read'), true);
	});
});
