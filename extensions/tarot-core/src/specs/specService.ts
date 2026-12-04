/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { getWorkspaceKiroDir, isKiroInteropEnabled } from '../config/kiroInterop';
import {
	detectSddFrameworkFromPath,
	getSddFrameworkDescriptor,
	getSddFrameworkLabel,
	SddFrameworkId,
	SddPrecedenceNote,
	SddWorkspaceAdapter,
} from '../interop/sddAdapter';
import { parseTasksMarkdown, SpecTask, SpecTaskSummary } from './taskParser';

export type SpecCreationKind = 'feature-requirements-first' | 'feature-design-first' | 'bugfix' | 'quick-spec';
export type SpecKind = 'feature' | 'bugfix';
export type SpecPhase = 'requirements' | 'bugfix' | 'design' | 'tasks';
export type SpecSource = SddFrameworkId;
export type SpecWorkflowType = 'requirements-first' | 'design-first';

/**
 * KI-21 — Metadata stored in Kiro IDE v0.10+ `.kiro/specs/<slug>/.config.kiro`.
 */
export interface KiroSpecConfig {
	readonly specId?: string;
	readonly specType?: SpecKind;
	readonly workflowType?: SpecWorkflowType;
}

/** Parses `.config.kiro` JSON payload safely. Pure — unit-testable. */
export function parseKiroSpecConfig(raw: string): KiroSpecConfig | undefined {
	try {
		const parsed = JSON.parse(raw) as Record<string, unknown>;
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			return undefined;
		}
		const specId = typeof parsed.specId === 'string' && parsed.specId.trim() ? parsed.specId.trim() : undefined;
		const specType: SpecKind | undefined = parsed.specType === 'bugfix' || parsed.specType === 'feature'
			? parsed.specType
			: undefined;
		const workflowType: SpecWorkflowType | undefined = parsed.workflowType === 'design-first' || parsed.workflowType === 'requirements-first'
			? parsed.workflowType
			: undefined;
		if (!specId && !specType && !workflowType) {
			return undefined;
		}
		return { specId, specType, workflowType };
	} catch {
		return undefined;
	}
}

export async function readKiroSpecConfig(specDir: string): Promise<KiroSpecConfig | undefined> {
	const raw = await fs.readFile(path.join(specDir, '.config.kiro'), 'utf8').catch(() => undefined);
	return raw ? parseKiroSpecConfig(raw) : undefined;
}

export function detectSpecSourceFromPath(specDir: string): SpecSource {
	return detectSddFrameworkFromPath(specDir) ?? 'tarot';
}

export interface SpecStepperStep {
	readonly index: number;
	readonly phase: SpecPhase;
	readonly fileName: string;
	readonly label: string;
	readonly active: boolean;
}

/**
 * M7.1: the exact `**Property N:**`/`**Validates:**` tagging convention `taskParser.ts` parses
 * (`PROPERTY_REGEX`/`VALIDATES_REGEX`) — reused by every prompt that generates `tasks.md`.
 * Explicitly opt-in/per-task ("opcional — não force para toda tarefa"): most tasks should have
 * neither tag.
 */
const PBT_TASK_TAGGING_GUIDANCE =
	'Quando (e só quando) uma tarefa cobrir diretamente uma propriedade de corretude extraída dos critérios EARS ' +
	'(Property-Based Testing — opcional, não force para toda tarefa), marque-a nas linhas de detalhe abaixo do checkbox, ' +
	'além de `_Requirements:_`:\n' +
	'**Property N: <descrição objetiva da propriedade a validar>**\n' +
	'**Validates: Requirements x.y**';

export interface PbtCounterExampleInfo {
	readonly counterExample: string;
	readonly error?: string;
}

/**
 * Computes the ordered Kiro-style stepper phases for a Spec document.
 * Pure helper (no `vscode` dependency) for unit testing.
 */
export function computeSpecStepperSteps(
	activeFileName: string,
	kind: SpecKind,
	designFirst = false,
): readonly SpecStepperStep[] {
	const base: ReadonlyArray<{ phase: SpecPhase; fileName: string; label: string }> = kind === 'bugfix'
		? [
			{ phase: 'bugfix', fileName: 'bugfix.md', label: 'Bugfix' },
			{ phase: 'design', fileName: 'design.md', label: 'Design' },
			{ phase: 'tasks', fileName: 'tasks.md', label: 'Task list' },
		]
		: designFirst
			? [
				{ phase: 'design', fileName: 'design.md', label: 'Design' },
				{ phase: 'requirements', fileName: 'requirements.md', label: 'Requirements' },
				{ phase: 'tasks', fileName: 'tasks.md', label: 'Task list' },
			]
			: [
				{ phase: 'requirements', fileName: 'requirements.md', label: 'Requirements' },
				{ phase: 'design', fileName: 'design.md', label: 'Design' },
				{ phase: 'tasks', fileName: 'tasks.md', label: 'Task list' },
			];

	return base.map((step, idx) => ({
		...step,
		index: idx + 1,
		active: step.fileName === activeFileName,
	}));
}

/**
 * Extracts a Property-Based Testing (PBT) `Counter-example:` + optional `Error:` block
 * from an agent transcript message. Pure helper for unit testing and UI rendering.
 */
export function parsePbtCounterExample(text: string): PbtCounterExampleInfo | undefined {
	const ceMatch = text.match(/Counter-?example:\s*([^\n]+(?:\n(?!Error:|#|---|\n)[^\n]+)*)/i);
	if (!ceMatch) {
		return undefined;
	}
	const errMatch = text.match(/Error:\s*([^\n]+)/i);
	return {
		counterExample: ceMatch[1].trim(),
		error: errMatch?.[1]?.trim(),
	};
}

export interface SpecInfo {
	readonly slug: string;
	readonly dirPath: string;
	readonly kind: SpecKind;
	readonly files: readonly string[];
	readonly taskSummary: SpecTaskSummary;
	readonly source?: SpecSource;
	readonly framework?: SddFrameworkId;
	readonly frameworkLabel?: string;
	readonly specId?: string;
	readonly workflowType?: SpecWorkflowType;
}

export interface LoadedSpecContext {
	readonly slug: string;
	readonly dirPath: string;
	readonly kind: SpecKind;
	readonly contextText: string;
	readonly taskSummary: SpecTaskSummary;
	readonly source?: SpecSource;
	readonly framework?: SddFrameworkId;
	readonly frameworkLabel?: string;
	readonly specId?: string;
	readonly workflowType?: SpecWorkflowType;
}

function getSpecRelDir(spec: Pick<LoadedSpecContext, 'slug' | 'source' | 'dirPath'>): string {
	if (spec.source === 'kiro') {
		return `.kiro/specs/${spec.slug}`;
	}
	if (!spec.source || spec.source === 'tarot') {
		return `.tarot/specs/${spec.slug}`;
	}
	const normalized = spec.dirPath.replace(/\\/g, '/');
	const desc = getSddFrameworkDescriptor(spec.source);
	let bestPos = -1;
	for (const candidate of desc.rootCandidates) {
		if (normalized === candidate || normalized.startsWith(`${candidate}/`)) {
			return normalized;
		}
		const midIdx = normalized.lastIndexOf(`/${candidate}/`);
		if (midIdx !== -1 && midIdx + 1 > bestPos) {
			bestPos = midIdx + 1;
		}
		if (normalized.endsWith(`/${candidate}`)) {
			const endPos = normalized.length - candidate.length;
			if (endPos > bestPos) {
				bestPos = endPos;
			}
		}
	}
	if (bestPos !== -1) {
		return normalized.slice(bestPos);
	}
	return spec.slug;
}

export class TarotSpecService {
	private readonly sddAdapter = new SddWorkspaceAdapter();

	getSpecsRoot(workspaceRoot: string): string {
		return path.join(workspaceRoot, '.tarot', 'specs');
	}

	getKiroSpecsRoot(workspaceRoot: string): string {
		return path.join(getWorkspaceKiroDir(workspaceRoot), 'specs');
	}

	async listSpecsWithPrecedence(
		workspaceRoot: string,
		options?: { readonly includeKiro?: boolean; readonly includeExternal?: boolean; readonly trusted?: boolean },
	): Promise<{ readonly specs: SpecInfo[]; readonly precedenceNotes: readonly SddPrecedenceNote[] }> {
		const includeKiro = options?.includeKiro ?? isKiroInteropEnabled();
		const includeExternal = options?.includeExternal ?? true;
		const discovery = await this.sddAdapter.discover(workspaceRoot, {
			includeKiro,
			includeExternal,
			trusted: options?.trusted,
		});
		const specs: SpecInfo[] = discovery.entries.map(entry => ({
			slug: entry.slug,
			dirPath: entry.dirPath,
			kind: entry.kind,
			files: entry.files,
			taskSummary: entry.taskSummary,
			source: entry.framework,
			framework: entry.framework,
			frameworkLabel: entry.frameworkLabel,
			specId: entry.specId,
			workflowType: entry.workflowType,
		}));
		return { specs, precedenceNotes: discovery.precedenceNotes };
	}

	async listSpecs(
		workspaceRoot: string,
		options?: { readonly includeKiro?: boolean; readonly includeExternal?: boolean; readonly trusted?: boolean },
	): Promise<SpecInfo[]> {
		const { specs } = await this.listSpecsWithPrecedence(workspaceRoot, options);
		return specs;
	}

	async createSpec(
		workspaceRoot: string,
		slug: string,
		creationKind: SpecCreationKind,
	): Promise<{ dirPath: string; entryFilePath: string }> {
		const dirPath = path.join(this.getSpecsRoot(workspaceRoot), slug);
		await fs.mkdir(dirPath, { recursive: true });

		const designPath = path.join(dirPath, 'design.md');
		const tasksPath = path.join(dirPath, 'tasks.md');

		if (creationKind === 'bugfix') {
			const bugfixPath = path.join(dirPath, 'bugfix.md');
			await fs.writeFile(
				bugfixPath,
				`# Bugfix Spec — ${slug}\n\n` +
				`## Current Behavior (Defect)\n` +
				`- WHEN [condição que dispara o bug] THEN the system [descreva o comportamento incorreto atual].\n\n` +
				`## Expected Behavior (Correct)\n` +
				`- WHEN [condição que dispara o bug] THEN the system SHALL [descreva o comportamento esperado].\n\n` +
				`## Unchanged Behavior (Regression Prevention)\n` +
				`- WHEN [fluxo existente relacionado] THEN the system SHALL CONTINUE TO [comportamento que não pode regredir].\n`,
				'utf8',
			);
			await fs.writeFile(
				designPath,
				`# Root Cause & Fix Design — ${slug}\n\n` +
				`## Root Cause Analysis\n- Módulo/arquivo afetado:\n- Causa raiz:\n\n` +
				`## Fix Strategy\n- Alterações mínimas propostas:\n\n` +
				`## Correctness & Property-Based Testing (PBT — 3 Bugfix Properties)\n` +
				`- **Property 1 (Bug Reproduction)**: Para entradas na condição defeituosa descrita em bugfix.md, o defeito é reproduzível antes do fix.\n` +
				`- **Property 2 (Fix Correctness)**: Para qualquer entrada válida na condição corrigida, o sistema satisfaz o Expected Behavior.\n` +
				`- **Property 3 (Regression Prevention)**: Para qualquer entrada nos fluxos relacionados, o sistema preserva o Unchanged Behavior sem regressão.\n`,
				'utf8',
			);
			await fs.writeFile(
				tasksPath,
				`# Tasks — ${slug}\n\n` +
				`- [ ] 1. Escrever teste que reproduz o defeito descrito em bugfix.md\n` +
				`  **Property 1: Bug reproduction under defect condition**\n` +
				`  **Validates: Requirements 1.1**\n` +
				`- [ ] 2. Implementar a correção conforme design.md\n` +
				`  _Depends: 1_\n` +
				`- [ ] 3. Validar correção e prevenção de regressão via PBT/testes de fronteira\n` +
				`  _Depends: 2_\n` +
				`  **Property 2: Fix correctness and unchanged behavior preservation**\n` +
				`  **Validates: Requirements 1.2, 1.3**\n`,
				'utf8',
			);
			return { dirPath, entryFilePath: bugfixPath };
		}

		const reqPath = path.join(dirPath, 'requirements.md');
		await fs.writeFile(
			reqPath,
			`# Requirements — ${slug}\n\n` +
			`## User Stories\n` +
			`- Como usuário, eu quero ..., para que ...\n\n` +
			`## Acceptance Criteria (EARS Notation)\n` +
			`- WHEN [evento / condição] THE SYSTEM SHALL [comportamento esperado mensurável].\n` +
			`- IF [condição de erro / borda] THEN THE SYSTEM SHALL [tratamento seguro esperado].\n`,
			'utf8',
		);
		await fs.writeFile(
			designPath,
			`# Technical Design — ${slug}\n\n` +
			`## Architecture & Data Flow\n- ...\n\n` +
			`## Components & Interfaces\n- ...\n\n` +
			`## Boundary & Contract Tests (PBT / Integration — preserved across rewrites)\n` +
			`- **Property 1**: ...\n` +
			`- **Integration / Edge Cases**: ...\n\n` +
			`## Implementation Unit Tests (disposable with implementation)\n` +
			`- ...\n`,
			'utf8',
		);
		await fs.writeFile(
			tasksPath,
			`# Tasks — ${slug}\n\n` +
			`- [ ] 1. Definir contratos, tipos e estrutura base\n` +
			`- [ ] 2. Implementar lógica principal e integração na UI/API\n` +
			`- [ ] 3. Adicionar testes de contrato/fronteira (PBT e integração) validando os critérios EARS\n` +
			`- [ ] 4. *Adicionar testes unitários de detalhe e documentação complementar\n`,
			'utf8',
		);

		return {
			dirPath,
			entryFilePath: creationKind === 'feature-design-first' ? designPath : reqPath,
		};
	}

	async loadSpecContext(specDir: string): Promise<LoadedSpecContext> {
		const slug = path.basename(specDir);
		const primaryFiles = ['requirements.md', 'bugfix.md', 'design.md', 'tasks.md'];
		const seen = new Set<string>();
		const orderedFiles: string[] = [...primaryFiles];
		for (const f of primaryFiles) {
			seen.add(f);
		}
		try {
			const dirEntries = await fs.readdir(specDir, { withFileTypes: true });
			for (const entry of dirEntries.sort((a, b) => a.name.localeCompare(b.name))) {
				if (entry.isFile() && /\.(md|markdown|ya?ml)$/i.test(entry.name) && !seen.has(entry.name)) {
					seen.add(entry.name);
					orderedFiles.push(entry.name);
				}
			}
		} catch {
			// Directory may not exist yet
		}

		const sections: string[] = [];
		let kind: SpecKind = 'feature';
		let taskSummary: SpecTaskSummary = { total: 0, done: 0, tasks: [] };

		for (const fileName of orderedFiles) {
			const fullPath = path.join(specDir, fileName);
			try {
				const content = await fs.readFile(fullPath, 'utf8');
				if (fileName === 'bugfix.md') {
					kind = 'bugfix';
				}
				if (fileName === 'tasks.md') {
					taskSummary = parseTasksMarkdown(content);
				}
				sections.push(`## ${fileName}\n${content.trim()}`);
			} catch {
				// Optional or unreadable
			}
		}

		const kiroConfig = await readKiroSpecConfig(specDir);
		if (kiroConfig?.specType) {
			kind = kiroConfig.specType;
		}

		const source = detectSpecSourceFromPath(specDir);
		return {
			slug,
			dirPath: specDir,
			kind,
			contextText: sections.join('\n\n'),
			taskSummary,
			source,
			framework: source,
			frameworkLabel: getSddFrameworkLabel(source),
			specId: kiroConfig?.specId,
			workflowType: kiroConfig?.workflowType,
		};
	}

	buildTaskExecutionPrompt(spec: LoadedSpecContext, task: SpecTask): string {
		return (
			`[Tarot Spec Execution — ${spec.slug} (${spec.kind})]\n` +
			`Execute APENAS a Tarefa #${task.index}: "${task.title}"\n\n` +
			`Siga estritamente os documentos da Spec abaixo, mantenha as alterações focadas nesta tarefa e valide com build/testes quando aplicável.\n\n` +
			`${spec.contextText}`
		);
	}

	buildPhaseAdvancePrompt(spec: LoadedSpecContext, targetPhase: SpecPhase): string {
		const relDir = getSpecRelDir(spec);
		if (targetPhase === 'design') {
			return (
				`[Tarot Spec Phase — Design]\n` +
				`Com base no \`${spec.kind === 'bugfix' ? 'bugfix.md' : 'requirements.md'}\` aprovado em \`${relDir}/\`, ` +
				`atualize \`${relDir}/design.md\` com uma arquitetura concreta, interfaces de componentes e invariantes de Corretude / Property-Based Testing (PBT).\n\n` +
				`${spec.contextText}`
			);
		}
		if (targetPhase === 'tasks') {
			return (
				`[Tarot Spec Phase — Tasks]\n` +
				`Com base no design aprovado em \`${relDir}/design.md\`, ` +
				`atualize \`${relDir}/tasks.md\` com uma checklist Markdown discreta, ordenada por dependência (\`- [ ] 1. ...\`), pronta para executar tarefa a tarefa.\n` +
				`${PBT_TASK_TAGGING_GUIDANCE}\n\n` +
				`${spec.contextText}`
			);
		}
		if (targetPhase === 'requirements') {
			return (
				`[Tarot Spec Phase — Requirements (EARS)]\n` +
				`Refine \`${relDir}/requirements.md\` usando notação EARS estrita (WHEN ... THE SYSTEM SHALL ...) alinhada com \`${relDir}/design.md\`.\n\n` +
				`${spec.contextText}`
			);
		}
		return (
			`[Tarot Spec Phase — Bugfix (EARS)]\n` +
			`Refine \`${relDir}/bugfix.md\` com as 3 seções EARS (Current Behavior, Expected Behavior, Unchanged Behavior).\n\n` +
			`${spec.contextText}`
		);
	}

	buildAnalyzeRequirementsPrompt(spec: LoadedSpecContext): string {
		const targetFile = spec.kind === 'bugfix' ? 'bugfix.md' : 'requirements.md';
		const relDir = getSpecRelDir(spec);
		return (
			`[Tarot Spec — Analyze Requirements (${spec.slug})]\n` +
			`Analise criticamente \`${targetFile}\` em \`${relDir}/\` ANTES de avançar para o Design.\n` +
			`Identifique e liste de forma objetiva:\n` +
			`1. Inconsistências lógicas ou restrições conflitantes;\n` +
			`2. Ambiguidades nos critérios EARS (WHEN ... THE SYSTEM SHALL ...);\n` +
			`3. Lacunas de borda, segurança, tratamento de erro ou regressão;\n` +
			`4. Sugestões concretas de reescrita para cada ponto encontrado.\n\n` +
			`${spec.contextText}`
		);
	}

	buildQuickSpecPrompt(spec: LoadedSpecContext, description: string): string {
		const relDir = getSpecRelDir(spec);
		return (
			`[Tarot Quick Spec — ${spec.slug}]\n` +
			`Gere diretamente os 3 artefatos da Spec em \`${relDir}/\` sem aguardar portões de aprovação intermediários:\n` +
			`1. \`${relDir}/requirements.md\` (User Stories + critérios de aceite em notação EARS);\n` +
			`2. \`${relDir}/design.md\` (arquitetura, interfaces e seção separada de testes de contrato/fronteira PBT vs. testes unitários);\n` +
			`3. \`${relDir}/tasks.md\` (checklist ordenada \`- [ ] 1. ...\` pronta para execução, marcando tarefas opcionais com \`*\`). ${PBT_TASK_TAGGING_GUIDANCE}\n\n` +
			`Pedido do usuário:\n${description}\n\n` +
			`${spec.contextText}`
		);
	}

	buildSyncFilesPrompt(spec: LoadedSpecContext): string {
		const relDir = getSpecRelDir(spec);
		return (
			`[Tarot Spec — Sync Files (${spec.slug})]\n` +
			`\`requirements.md\`/\`design.md\` evoluíram desde a última geração de \`${relDir}/tasks.md\`. ` +
			`Atualize \`${relDir}/tasks.md\` para refletir o estado atual:\n` +
			`1. Preserve EXATAMENTE o texto das tarefas já concluídas (\`- [x] ...\`) que ainda fazem sentido, na mesma ordem relativa;\n` +
			`2. Adicione tarefas novas para requisitos/design ainda não cobertos, marcando opcionais com \`*\` (ex.: \`- [ ] 5. *Tarefa opcional\`);\n` +
			`3. Mantenha \`_Requirements: x.y_\` em cada tarefa e, quando houver dependência explícita entre tarefas independentes, anote \`_Depends: <número>_\`;\n` +
			`4. Não remova tarefas concluídas mesmo que o escopo tenha mudado — se não fizerem mais sentido, apenas deixe-as no final sob um comentário.\n\n` +
			`${spec.contextText}`
		);
	}

	buildGenerateSpecFromChatPrompt(slug: string, transcript: string): string {
		const relDir = `.tarot/specs/${slug}`;
		return (
			`[Tarot Generate Spec from Session — ${slug}]\n` +
			`Transforme o contexto da conversa abaixo em uma Spec formal em \`${relDir}/\`:\n` +
			`- Preencha \`${relDir}/requirements.md\` em notação EARS (WHEN ... THE SYSTEM SHALL ...);\n` +
			`- Preencha \`${relDir}/design.md\` separando testes de contrato/fronteira (PBT/integração) de testes unitários;\n` +
			`- Preencha \`${relDir}/tasks.md\` com checklist executável. ${PBT_TASK_TAGGING_GUIDANCE}\n\n` +
			`Contexto da sessão:\n${transcript}`
		);
	}
}
