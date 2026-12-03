/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { buildSlashCommandCatalog, resolveSlashInput } from '../commands/slashCommandRegistry';
import {
	BUILT_IN_OUTPUT_STYLES,
	formatOutputStyleContext,
	parseKeepCodingInstructionsFlag,
	TarotSteeringService,
} from '../steering/steeringService';
import { dispatchSlashCommand, SlashCommandHost } from '../views/slashCommandDispatcher';

describe('M6.32 — Output Styles (.tarot/steering/output-styles/*.md & /output-style)', () => {
	it('registers /output-style (and /style alias) in the slash command catalog and dispatches args', async () => {
		const catalog = buildSlashCommandCatalog();
		const direct = resolveSlashInput('/output-style strict-tdd', catalog);
		assert.equal(direct?.canonicalCommand, '/output-style');
		assert.equal(direct?.args, 'strict-tdd');

		const alias = resolveSlashInput('/style concise', catalog);
		assert.equal(alias?.canonicalCommand, '/output-style');
		assert.equal(alias?.args, 'concise');

		const received: Array<string | undefined> = [];
		const host: SlashCommandHost = {
			isTrusted: true,
			workspaceRoot: '/ws',
			executeCommand: async () => undefined,
			generateSpecFromActiveSession: async () => undefined,
			setMode: async () => undefined,
			toggleAgentFocusMode: async () => undefined,
			clearSession: () => undefined,
			resolveContextProvider: async () => undefined,
			addAttachment: () => undefined,
			runPrompt: async () => undefined,
			discoverSkills: async () => [],
			discoverSteering: async () => [],
			selectOutputStyle: async styleArg => { received.push(styleArg); },
		};

		assert.equal(await dispatchSlashCommand('/output-style teaching', host), true);
		assert.equal(await dispatchSlashCommand('/style off', host), true);
		assert.equal(await dispatchSlashCommand('/output-style', host), true);
		assert.deepEqual(received, ['teaching', 'off', undefined]);
	});

	it('discovers workspace output styles with precedence over built-ins and enforces Workspace Trust', async () => {
		const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tarot-output-styles-'));
		const steering = new TarotSteeringService();
		try {
			const stylesDir = path.join(tmp, '.tarot', 'steering', 'output-styles');
			await fs.mkdir(stylesDir, { recursive: true });
			await fs.writeFile(path.join(tmp, 'guide.txt'), 'STYLE_REF_99', 'utf8');

			// Override built-in `concise` and add custom `exec-brief`
			await fs.writeFile(
				path.join(stylesDir, 'concise.md'),
				[
					'---',
					'name: Workspace Concise',
					'description: Custom workspace concise style',
					'keep-coding-instructions: true',
					'---',
					'',
					'Use respostas ultra-curtas seguindo #[[file:guide.txt]].',
				].join('\n'),
				'utf8',
			);
			await fs.writeFile(
				path.join(stylesDir, 'exec-brief.md'),
				[
					'---',
					'name: Executive Brief',
					'description: Bullet summary for stakeholders',
					'keep-coding-instructions: false',
					'---',
					'',
					'Estruture sempre em TL;DR, Riscos e Decisão.',
				].join('\n'),
				'utf8',
			);

			// Untrusted workspace: workspace output styles MUST NOT load (built-ins remain safe)
			const untrusted = await steering.discoverOutputStyles(tmp, false);
			assert.equal(untrusted.some(s => s.id === 'exec-brief'), false);
			const untrustedConcise = untrusted.find(s => s.id === 'concise');
			assert.equal(untrustedConcise?.scope, 'builtIn');

			// Trusted workspace: workspace overrides built-in `concise` and discovers `exec-brief`
			const trusted = await steering.discoverOutputStyles(tmp, true);
			const wsConcise = trusted.find(s => s.id === 'concise');
			assert.equal(wsConcise?.scope, 'workspace');
			assert.equal(wsConcise?.name, 'Workspace Concise');
			assert.equal(wsConcise?.keepCodingInstructions, true);

			const execBrief = trusted.find(s => s.id === 'exec-brief');
			assert.equal(execBrief?.scope, 'workspace');
			assert.equal(execBrief?.keepCodingInstructions, false);

			// Output styles MUST NOT be auto-injected by regular steering discovery
			const regularDocs = await steering.discover(tmp, { trusted: true, includeExternal: false });
			assert.equal(regularDocs.some(d => d.filePath.includes('output-styles')), false);

			// Resolving expands `#[[file:...]]` inside trusted workspace and preserves keep-coding-instructions guard
			const resolved = await steering.resolveOutputStyle('concise', tmp, true);
			assert.ok(resolved);
			assert.match(resolved.body, /STYLE_REF_99/);
			const formatted = formatOutputStyleContext(resolved);
			assert.match(formatted, /Estilo de Saída Ativo: Workspace Concise/);
			assert.match(formatted, /Mantenha integralmente todas as instruções centrais/);

			const resolvedExec = await steering.resolveOutputStyle('Executive Brief', tmp, true);
			assert.ok(resolvedExec);
			assert.equal(resolvedExec.id, 'exec-brief');
			const formattedExec = formatOutputStyleContext(resolvedExec);
			assert.doesNotMatch(formattedExec, /Mantenha integralmente todas as instruções centrais/);
		} finally {
			await fs.rm(tmp, { recursive: true, force: true });
		}
	});

	it('parses keep-coding-instructions frontmatter flag and provides default built-in styles', () => {
		assert.ok(BUILT_IN_OUTPUT_STYLES.some(s => s.id === 'concise'));
		assert.ok(BUILT_IN_OUTPUT_STYLES.some(s => s.id === 'teaching'));
		assert.ok(BUILT_IN_OUTPUT_STYLES.some(s => s.id === 'strict-tdd'));

		assert.equal(parseKeepCodingInstructionsFlag('---\nkeep-coding-instructions: false\n---\nbody'), false);
		assert.equal(parseKeepCodingInstructionsFlag('---\nkeepCodingInstructions: false\n---\nbody'), false);
		assert.equal(parseKeepCodingInstructionsFlag('---\nkeep-coding-instructions: true\n---\nbody'), true);
		assert.equal(parseKeepCodingInstructionsFlag('---\nname: test\n---\nbody'), true);
		assert.equal(parseKeepCodingInstructionsFlag('plain markdown without frontmatter'), true);
	});
});
