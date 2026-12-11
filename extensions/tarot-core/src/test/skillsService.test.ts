/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { formatSkillSourceBadge, parseGitSkillUrl, parseSkillMarkdown, resolveSkillsForPrompt, SkillDefinition, TarotSkillsService } from '../skills/skillsService';

function makeSkill(overrides: Partial<SkillDefinition>): SkillDefinition {
	return {
		id: 'react-perf',
		name: 'React Performance',
		description: 'Optimize React rendering and memoization',
		scope: 'workspace',
		dirPath: '/ws/.tarot/skills/react-perf',
		skillFilePath: '/ws/.tarot/skills/react-perf/SKILL.md',
		body: 'Always profile with React DevTools before memoizing.',
		hasScripts: false,
		hasReferences: false,
		...overrides,
	};
}

describe('skillsService', () => {
	it('parses SKILL.md frontmatter and body', () => {
		const parsed = parseSkillMarkdown('---\nname: SQL Audit\ndescription: Review SQL queries for injection\n---\n\nCheck parameterized queries.', 'sql-audit');
		assert.equal(parsed.name, 'SQL Audit');
		assert.equal(parsed.description, 'Review SQL queries for injection');
		assert.equal(parsed.body, 'Check parameterized queries.');
	});

	it('applies progressive disclosure: catalog only until matched or invoked via /name or $name', () => {
		const skills = [makeSkill({})];

		const unrelated = resolveSkillsForPrompt(skills, 'Fix the Dockerfile entrypoint');
		assert.match(unrelated.catalogContext ?? '', /\/react-perf/);
		assert.equal(unrelated.activeSkills.length, 0);
		assert.equal(unrelated.activeContext, undefined);

		const bySlash = resolveSkillsForPrompt(skills, '/react-perf check App.tsx');
		assert.equal(bySlash.activeSkills.length, 1);
		assert.match(bySlash.activeContext ?? '', /React DevTools/);

		const byDollar = resolveSkillsForPrompt(skills, 'Please use $react-perf here');
		assert.equal(byDollar.activeSkills.length, 1);

		const byTopic = resolveSkillsForPrompt(skills, 'Help me optimize React rendering performance');
		assert.equal(byTopic.activeSkills.length, 1);
	});

	it('parses GitHub and GitLab tree URLs with subpaths and blocks unsafe URLs', () => {
		const parsed = parseGitSkillUrl('https://github.com/acme/skills/tree/main/packages/sql-audit');
		assert.deepEqual(parsed, {
			repoUrl: 'https://github.com/acme/skills.git',
			repoName: 'skills',
			branch: 'main',
			subpath: 'packages/sql-audit',
		});
		assert.equal(parseGitSkillUrl('file:///etc/passwd'), undefined);
		assert.equal(parseGitSkillUrl('https://localhost/acme/skills'), undefined);
		assert.equal(parseGitSkillUrl('https://github.com/acme/skills/tree/--upload-pack=evil/sub'), undefined);
		assert.equal(parseGitSkillUrl('https://github.com/acme/skills/tree/main/../../etc'), undefined);
	});

	it('imports a skill from a local folder and lets workspace override global', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-skills-test-'));
		try {
			const srcSkill = path.join(tmp, 'src-skill');
			await fs.mkdir(srcSkill, { recursive: true });
			await fs.writeFile(path.join(srcSkill, 'SKILL.md'), '---\nname: Local Skill\ndescription: Test skill\n---\nBody content', 'utf8');

			const wsRoot = path.join(tmp, 'ws');
			const service = new TarotSkillsService();
			const imported = await service.importFromLocalFolder(srcSkill, service.getWorkspaceSkillsDir(wsRoot));
			assert.equal(imported.id, 'src-skill');
			assert.equal(imported.name, 'Local Skill');

			const untrusted = await service.discover(wsRoot, false);
			assert.equal(untrusted.some(s => s.id === 'src-skill' && s.scope === 'workspace'), false);

			const discovered = await service.discover(wsRoot, true);
			assert.ok(discovered.some(s => s.id === 'src-skill' && s.scope === 'workspace'));
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('E01-REQ-07: discovers .agents/skills/ and .claude/skills/ in trusted workspaces with .tarot/skills/ precedence', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-ext-skills-'));
		try {
			await fs.mkdir(path.join(tmp, '.agents', 'skills', 'bmad-plan'), { recursive: true });
			await fs.writeFile(path.join(tmp, '.agents', 'skills', 'bmad-plan', 'SKILL.md'), '---\nname: BMad Plan\ndescription: Agent skill\n---\nBody', 'utf8');

			await fs.mkdir(path.join(tmp, '.claude', 'skills', 'claude-lint'), { recursive: true });
			await fs.writeFile(path.join(tmp, '.claude', 'skills', 'claude-lint', 'SKILL.md'), '---\nname: Claude Lint\ndescription: Claude skill\n---\nBody', 'utf8');

			await fs.mkdir(path.join(tmp, '.agents', 'skills', 'shared-skill'), { recursive: true });
			await fs.writeFile(path.join(tmp, '.agents', 'skills', 'shared-skill', 'SKILL.md'), '---\nname: External Shared\n---\nExt', 'utf8');

			await fs.mkdir(path.join(tmp, '.tarot', 'skills', 'shared-skill'), { recursive: true });
			await fs.writeFile(path.join(tmp, '.tarot', 'skills', 'shared-skill', 'SKILL.md'), '---\nname: Tarot Shared\n---\nTarot', 'utf8');

			const service = new TarotSkillsService();
			const untrusted = await service.discover(tmp, false);
			assert.equal(untrusted.some(s => s.id === 'bmad-plan'), false);
			assert.equal(untrusted.some(s => s.id === 'claude-lint'), false);

			const discovered = await service.discover(tmp, true);
			assert.ok(discovered.some(s => s.id === 'bmad-plan' && s.scope === 'workspace'));
			assert.ok(discovered.some(s => s.id === 'claude-lint' && s.scope === 'workspace'));
			const shared = discovered.find(s => s.id === 'shared-skill');
			assert.equal(shared?.name, 'Tarot Shared');
			assert.equal(shared?.source, 'tarot');
			assert.deepEqual(shared?.shadowedSources, ['agents']);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('E01-REQ-08: discovers global/workspace .codex, .claude, .agents, and .tarot with source badges and pathGuard symlink confinement', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-e01-req08-'));
		const homeDir = path.join(tmp, 'home');
		const wsDir = path.join(tmp, 'ws');
		const outsideDir = path.join(tmp, 'outside');
		try {
			await fs.mkdir(path.join(homeDir, '.codex', 'skills', 'global-codex'), { recursive: true });
			await fs.writeFile(path.join(homeDir, '.codex', 'skills', 'global-codex', 'SKILL.md'), '---\nname: Global Codex\n---\nBody', 'utf8');

			await fs.mkdir(path.join(homeDir, '.tarot', 'skills', 'global-codex'), { recursive: true });
			await fs.writeFile(path.join(homeDir, '.tarot', 'skills', 'global-codex', 'SKILL.md'), '---\nname: Global Tarot Override\n---\nBody', 'utf8');

			await fs.mkdir(path.join(wsDir, '.codex', 'skills', 'ws-codex'), { recursive: true });
			await fs.writeFile(path.join(wsDir, '.codex', 'skills', 'ws-codex', 'SKILL.md'), '---\nname: WS Codex\n---\nBody', 'utf8');

			// Escaping symlink inside .agents/skills must be rejected by pathGuard
			await fs.mkdir(path.join(outsideDir, 'evil-skill'), { recursive: true });
			await fs.writeFile(path.join(outsideDir, 'evil-skill', 'SKILL.md'), '---\nname: Evil\n---\nBody', 'utf8');
			await fs.mkdir(path.join(wsDir, '.agents', 'skills'), { recursive: true });
			await fs.symlink(path.join(outsideDir, 'evil-skill'), path.join(wsDir, '.agents', 'skills', 'evil-skill'));

			const service = new TarotSkillsService();
			const discovered = await service.discover(wsDir, true, undefined, { homeDir, includeExternal: true, includeKiro: true });

			const globalWin = discovered.find(s => s.id === 'global-codex');
			assert.equal(globalWin?.name, 'Global Tarot Override');
			assert.equal(globalWin?.source, 'tarot');
			assert.deepEqual(globalWin?.shadowedSources, ['codex']);

			const wsCodex = discovered.find(s => s.id === 'ws-codex');
			assert.equal(wsCodex?.source, 'codex');
			assert.equal(wsCodex?.scope, 'workspace');

			assert.equal(discovered.some(s => s.id === 'evil-skill'), false);

			assert.equal(formatSkillSourceBadge('tarot'), '.tarot');
			assert.equal(formatSkillSourceBadge('codex'), '.codex');
			assert.equal(formatSkillSourceBadge('kiro'), 'external');
			assert.equal(formatSkillSourceBadge('power'), 'power');
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});
});
