/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { SpecTask } from './taskParser';

/**
 * M7.1 — Spec Correctness / Property-Based Testing (docs/KIRO_ARCHITECTURE_REFERENCE.md:
 * "propriedades extraídas dos requisitos; geração de centenas de entradas; shrinking para o
 * menor contra-exemplo; PBT opcional por padrão; não é prova formal"). Opt-in **per task**, by
 * construction: only a task `taskParser.ts` already parsed a `**Property N: ...**` tag from gets
 * the extra instructions below — an ordinary task is never touched. That tag is something the
 * CLI itself chooses to write while generating `design.md`/`tasks.md` (see the updated prompts in
 * `specService.ts`'s `buildPhaseAdvancePrompt('design'/'tasks')`), for an EARS criterion it judges
 * worth a property test — never forced for every criterion.
 */

export type PbtStack = 'typescript-fast-check' | 'python-hypothesis' | 'unknown';

export interface PbtStackInfo {
	readonly stack: PbtStack;
	readonly libraryName: string;
	readonly alreadyInstalled: boolean;
	readonly installHint: string;
}

/**
 * Pure: picks a PBT library from which marker files exist at the workspace root and (for a
 * Node project) whether `fast-check` is already a declared dependency. Unit-testable without fs.
 */
export function detectPbtStackFromFiles(rootEntries: readonly string[], packageJsonDeps?: Readonly<Record<string, string>>): PbtStackInfo {
	if (rootEntries.includes('package.json')) {
		const alreadyInstalled = Boolean(packageJsonDeps?.['fast-check']);
		return {
			stack: 'typescript-fast-check',
			libraryName: 'fast-check',
			alreadyInstalled,
			installHint: 'pnpm add -D fast-check (ou o equivalente do gerenciador de pacotes do projeto)',
		};
	}
	if (rootEntries.some(f => ['pyproject.toml', 'setup.py', 'requirements.txt', 'Pipfile'].includes(f))) {
		return {
			stack: 'python-hypothesis',
			libraryName: 'Hypothesis',
			alreadyInstalled: false,
			installHint: 'pip install hypothesis',
		};
	}
	return {
		stack: 'unknown',
		libraryName: 'uma biblioteca de property-based testing adequada a este projeto',
		alreadyInstalled: false,
		installHint: '',
	};
}

/** Reads the workspace root (best-effort) and calls the pure detector above. */
export async function detectPbtStack(workspaceRoot: string): Promise<PbtStackInfo> {
	let rootEntries: string[] = [];
	try {
		rootEntries = await fs.readdir(workspaceRoot);
	} catch {
		// Best-effort: an unreadable root just means 'unknown'.
	}
	let deps: Record<string, string> | undefined;
	if (rootEntries.includes('package.json')) {
		try {
			const raw = JSON.parse(await fs.readFile(path.join(workspaceRoot, 'package.json'), 'utf8')) as {
				dependencies?: Record<string, string>;
				devDependencies?: Record<string, string>;
			};
			deps = { ...raw.dependencies, ...raw.devDependencies };
		} catch {
			// Best-effort: an unparsable package.json just means "not already installed".
		}
	}
	return detectPbtStackFromFiles(rootEntries, deps);
}

/**
 * Wraps a task's normal execution prompt with PBT-specific instructions when (and only when)
 * the task carries `**Property N:**` metadata. Asks the CLI to write AND RUN a property-based
 * test for that one property with the detected stack's library, generating 100+ cases, and to
 * report a failure in the exact `Counter-example: ...` / `Error: ...` shape
 * `specService.ts::parsePbtCounterExample` already parses into a UI card — the same transcript
 * convention Kiro's own Correctness/PBT feature uses.
 */
export function wrapPromptWithPbtInstructions(basePrompt: string, task: SpecTask, stackInfo: PbtStackInfo): string {
	if (!task.property) {
		return basePrompt;
	}
	const validatesLine = task.validates.length > 0
		? `Valida: Requirements ${task.validates.join(', ')}.\n`
		: '';
	const libraryNote = stackInfo.stack === 'unknown'
		? ' (ou a biblioteca de PBT mais adequada a este projeto)'
		: stackInfo.alreadyInstalled
			? ' (já é uma dependência deste projeto)'
			: ` (instale com: ${stackInfo.installHint})`;

	return (
		`${basePrompt}\n\n` +
		`[Property-Based Testing — Property ${task.property.number}]\n` +
		`Esta tarefa cobre a propriedade: "${task.property.description}".\n` +
		validatesLine +
		`Escreva e EXECUTE um teste de property-based testing para essa propriedade usando ${stackInfo.libraryName}${libraryNote}, ` +
		`gerando pelo menos 100 entradas por execução. Isto é um teste de corretude (PBT), não uma prova formal — não é necessário cobrir o domínio inteiro.\n` +
		`Se o teste passar, confirme isso explicitamente no resumo final.\n` +
		`Se falhar, reporte o contra-exemplo reduzido (*shrunk*) e o erro, cada um em sua própria linha e EXATAMENTE neste formato:\n` +
		`Counter-example: <entrada mínima que falha>\n` +
		`Error: <mensagem de erro>\n`
	);
}
