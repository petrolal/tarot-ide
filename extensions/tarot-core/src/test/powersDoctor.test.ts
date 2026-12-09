/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { formatPowersSkillsDoctorReport, validatePowersAndSkills } from '../powers/powersDoctor';
import { CURATED_POWERS_CATALOG, TarotPowersService } from '../powers/powersService';
import { TarotSkillsService } from '../skills/skillsService';

class IsolatedSkillsService extends TarotSkillsService {
	constructor(private readonly fakeGlobalDir: string) {
		super();
	}
	override getGlobalSkillsDir(): string {
		return this.fakeGlobalDir;
	}
}

class IsolatedPowersService extends TarotPowersService {
	constructor(skillsService: TarotSkillsService, private readonly fakeGlobalDir: string) {
		super(skillsService);
	}
	override getGlobalPowersDir(): string {
		return this.fakeGlobalDir;
	}
}

describe('powersDoctor (M7.4)', () => {
	it('CURATED_POWERS_CATALOG has at least 20 valid offline entries with zero doctor issues', async () => {
		assert.ok(CURATED_POWERS_CATALOG.length >= 20, `expected >= 20 curated powers, got ${CURATED_POWERS_CATALOG.length}`);
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-powers-catalog-'));
		try {
			const skillsSvc = new IsolatedSkillsService(path.join(tmp, 'global-skills'));
			const powersSvc = new IsolatedPowersService(skillsSvc, path.join(tmp, 'global-powers'));

			// Install every curated power into a workspace and ensure the doctor sees them all as ok.
			const wsRoot = path.join(tmp, 'ws');
			const wsPowers = powersSvc.getWorkspacePowersDir(wsRoot);
			for (const entry of CURATED_POWERS_CATALOG) {
				await powersSvc.installCuratedPower(entry.id, wsPowers);
			}

			const report = await validatePowersAndSkills(powersSvc, skillsSvc, wsRoot, true);
			assert.deepEqual(report.curatedCatalogIssues, []);
			const powerEntries = report.entries.filter(e => e.kind === 'power');
			assert.equal(powerEntries.length, CURATED_POWERS_CATALOG.length);
			for (const p of powerEntries) {
				assert.equal(p.status, 'ok', `curated power "${p.id}" failed doctor: ${p.detail}`);
			}
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('classifies valid, missing, malformed, and bad-mcp.json powers and skills accurately', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-powers-doctor-'));
		try {
			const globalSkillsDir = path.join(tmp, 'global-skills');
			const globalPowersDir = path.join(tmp, 'global-powers');
			const wsRoot = path.join(tmp, 'ws');
			const skillsSvc = new IsolatedSkillsService(globalSkillsDir);
			const powersSvc = new IsolatedPowersService(skillsSvc, globalPowersDir);
			const wsPowersDir = powersSvc.getWorkspacePowersDir(wsRoot);
			const wsSkillsDir = skillsSvc.getWorkspaceSkillsDir(wsRoot);

			// 1. Valid global Power (plugin.json + valid mcp.json)
			await fs.mkdir(path.join(globalPowersDir, 'good-global'), { recursive: true });
			await fs.writeFile(
				path.join(globalPowersDir, 'good-global', 'plugin.json'),
				JSON.stringify({ name: 'Good Global', description: 'All good', keywords: ['good'] }),
				'utf8',
			);
			await fs.writeFile(
				path.join(globalPowersDir, 'good-global', 'mcp.json'),
				JSON.stringify({ mcpServers: { fs: { command: 'node', args: ['-v'] } } }),
				'utf8',
			);

			// 2. Workspace Power with missing manifest -> error
			await fs.mkdir(path.join(wsPowersDir, 'empty-dir'), { recursive: true });

			// 3. Workspace Power with malformed POWER.md (missing description) -> warning
			await fs.mkdir(path.join(wsPowersDir, 'bad-frontmatter'), { recursive: true });
			await fs.writeFile(
				path.join(wsPowersDir, 'bad-frontmatter', 'POWER.md'),
				'Just raw text with no frontmatter description.',
				'utf8',
			);

			// 4. Workspace Power with invalid mcp.json -> warning
			await fs.mkdir(path.join(wsPowersDir, 'bad-mcp'), { recursive: true });
			await fs.writeFile(
				path.join(wsPowersDir, 'bad-mcp', 'plugin.json'),
				JSON.stringify({ name: 'Bad MCP', description: 'Has broken mcp.json', keywords: ['mcp'] }),
				'utf8',
			);
			await fs.writeFile(path.join(wsPowersDir, 'bad-mcp', 'mcp.json'), '{not-valid-json', 'utf8');

			// 5. Valid global Skill
			await fs.mkdir(path.join(globalSkillsDir, 'valid-skill'), { recursive: true });
			await fs.writeFile(
				path.join(globalSkillsDir, 'valid-skill', 'SKILL.md'),
				'---\nname: valid-skill\ndescription: Helps with tests.\n---\n\nBody.',
				'utf8',
			);

			// 6. Workspace Skill missing SKILL.md -> error
			await fs.mkdir(path.join(wsSkillsDir, 'missing-skill-md'), { recursive: true });

			// 7. Workspace Skill with empty description -> warning
			await fs.mkdir(path.join(wsSkillsDir, 'no-desc-skill'), { recursive: true });
			await fs.writeFile(
				path.join(wsSkillsDir, 'no-desc-skill', 'SKILL.md'),
				'# Missing YAML frontmatter\n',
				'utf8',
			);

			const report = await validatePowersAndSkills(powersSvc, skillsSvc, wsRoot, true);
			const byKey = new Map(report.entries.map(e => [`${e.kind}:${e.scope}:${e.id}`, e]));

			assert.equal(byKey.get('power:global:good-global')?.status, 'ok');
			assert.equal(byKey.get('power:workspace:empty-dir')?.status, 'error');
			assert.equal(byKey.get('power:workspace:bad-frontmatter')?.status, 'warning');
			assert.equal(byKey.get('power:workspace:bad-mcp')?.status, 'warning');

			assert.equal(byKey.get('skill:global:valid-skill')?.status, 'ok');
			assert.equal(byKey.get('skill:workspace:missing-skill-md')?.status, 'error');
			assert.equal(byKey.get('skill:workspace:no-desc-skill')?.status, 'warning');
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('skips workspace Powers and Skills when trusted is false', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-powers-trust-'));
		try {
			const globalSkillsDir = path.join(tmp, 'global-skills');
			const globalPowersDir = path.join(tmp, 'global-powers');
			const wsRoot = path.join(tmp, 'ws');
			const skillsSvc = new IsolatedSkillsService(globalSkillsDir);
			const powersSvc = new IsolatedPowersService(skillsSvc, globalPowersDir);

			await fs.mkdir(path.join(powersSvc.getWorkspacePowersDir(wsRoot), 'ws-power'), { recursive: true });
			await fs.mkdir(path.join(skillsSvc.getWorkspaceSkillsDir(wsRoot), 'ws-skill'), { recursive: true });

			const untrustedReport = await validatePowersAndSkills(powersSvc, skillsSvc, wsRoot, false);
			assert.equal(untrustedReport.entries.some(e => e.scope === 'workspace'), false);

			const trustedReport = await validatePowersAndSkills(powersSvc, skillsSvc, wsRoot, true);
			assert.equal(trustedReport.entries.filter(e => e.scope === 'workspace').length, 2);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('formats Markdown summary with accurate error and warning totals', () => {
		const md = formatPowersSkillsDoctorReport({
			curatedCatalogIssues: ['id duplicado no catálogo curado: "foo".'],
			entries: [
				{ kind: 'power', scope: 'global', id: 'p-ok', status: 'ok', detail: '1 skill(s), 0 servidor(es) MCP.' },
				{ kind: 'power', scope: 'workspace', id: 'p-warn', status: 'warning', detail: 'mcp.json inválido' },
				{ kind: 'skill', scope: 'workspace', id: 's-err', status: 'error', detail: 'SKILL.md não encontrado' },
			],
		}, 20);

		assert.match(md, /Catálogo curado offline: \*\*20\*\* Powers\./);
		assert.match(md, /id duplicado no catálogo curado/);
		assert.match(md, /✅ \*\*p-ok\*\* \(global\)/);
		assert.match(md, /⚠️ \*\*p-warn\*\* \(workspace\)/);
		assert.match(md, /❌ \*\*s-err\*\* \(workspace\)/);
		assert.match(md, /\*\*Resumo\*\*: 2 erro\(s\), 1 aviso\(s\)\./);
	});
});
