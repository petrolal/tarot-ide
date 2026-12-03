/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { Capability, PermissionRule, PermissionScope } from '../permissions/permissionTypes';
import { evaluateCapability, EvaluationOptions, PermissionDecision } from '../permissions/policyEngine';
import { TarotSteeringService } from '../steering/steeringService';

export type BuiltInSubagentKind = 'context-gathering' | 'general-purpose' | 'validation';

export interface SubagentReviewLoop {
	/** ID of the target node to re-run when `trigger` matches the reviewer's output. */
	readonly target: string;
	/** Substring (>= 4 chars) that triggers another iteration when present in output. */
	readonly trigger: string;
	/** Maximum review iterations (1..10). */
	readonly maxIterations: number;
}

export interface SubagentNode {
	readonly id: string;
	readonly kind: BuiltInSubagentKind | (string & {});
	readonly prompt: string;
	readonly dependsOn?: readonly string[];
	readonly permissions?: readonly PermissionRule[];
	readonly reviewLoop?: SubagentReviewLoop;
	/**
	 * Optional profile key used to read/persist Steering memory under
	 * `.tarot/steering/subagents/<profile>.md` (M6.29). Defaults to `kind`.
	 */
	readonly memoryProfile?: string;
	/** Set `false` to opt a specific node out of reading/updating persistent sub-agent memory. */
	readonly persistMemory?: boolean;
}

export interface SubagentDagValidation {
	readonly valid: boolean;
	readonly errors: readonly string[];
	readonly waves: readonly (readonly SubagentNode[])[];
}

export interface SubagentNodeResult {
	readonly id: string;
	readonly status: 'succeeded' | 'failed' | 'skipped';
	readonly output: string;
	readonly iterations: number;
}

export interface SubagentDagRunSummary {
	readonly results: readonly SubagentNodeResult[];
}

export interface SubagentStopHookDecision {
	/** Extra validation context or follow-up instructions appended to the node output before returning to parent/dependents. */
	readonly extraContext?: string;
	/** When true (e.g., a `SubagentStop` hook returned exit code 2), marks the sub-agent node as failed. */
	readonly blocked?: boolean;
	readonly blockReason?: string;
}

export interface SubagentMemoryHooks {
	/** Loads the persistent Steering memory exclusively for `profile`. Must respect Workspace Trust. */
	readonly loadMemory: (profile: string) => Promise<string | undefined> | string | undefined;
	/** Persists newly learned notes exclusively to `profile`'s Steering memory file. */
	readonly saveMemory: (profile: string, notes: readonly string[]) => Promise<void> | void;
}

export interface RunSubagentDagOptions {
	/**
	 * Invoked after each sub-agent finishes (before returning to parent/dependents), enabling
	 * `SubagentStop` hooks (M6.14b) without coupling this pure module to `vscode`.
	 */
	readonly onSubagentStop?: (
		node: SubagentNode,
		result: SubagentNodeResult,
	) => Promise<SubagentStopHookDecision | void> | SubagentStopHookDecision | void;
	/**
	 * Optional per-profile persistent Steering memory hooks (M6.29). Memory is loaded only for
	 * the executing node's own profile (`node.memoryProfile ?? node.kind`) and never shared with
	 * other profiles unless explicitly requested.
	 */
	readonly memory?: SubagentMemoryHooks;
}

/** Resolves the isolated memory profile name for a sub-agent node (M6.29). */
export function resolveSubagentMemoryProfile(node: Pick<SubagentNode, 'kind' | 'memoryProfile'>): string {
	const explicit = typeof node.memoryProfile === 'string' ? node.memoryProfile.trim() : '';
	return explicit || node.kind.trim();
}

/**
 * Formats a PT-BR memory context block & update protocol exclusively for `profile` (M6.29, AGENTS.md §2e).
 */
export function formatSubagentMemoryPromptSection(profile: string, existingMemoryBody?: string): string {
	const parts: string[] = [];
	if (existingMemoryBody?.trim()) {
		parts.push(
			`## Memória Persistente do Sub-Agente (${profile})`,
			existingMemoryBody.trim(),
		);
	}
	parts.push(
		`Se descobrir decisões arquiteturais, convenções ou armadilhas duradouras relevantes para o papel "${profile}", registre cada aprendizado em uma linha dedicada no formato: [SUBAGENT_MEMORY] <aprendizado objetivo>.`,
	);
	return parts.join('\n\n');
}

/**
 * Extracts structured `[SUBAGENT_MEMORY] ...` lines and `<subagent_memory>...</subagent_memory>`
 * notes from a sub-agent's output for persistence in `.tarot/steering/subagents/<profile>.md` (M6.29).
 */
export function extractSubagentMemoryNotes(output: string): string[] {
	if (!output) {
		return [];
	}
	const notes: string[] = [];
	const seen = new Set<string>();
	const addNote = (raw: string) => {
		const cleaned = raw.replace(/\s+/g, ' ').trim();
		const key = cleaned.toLowerCase();
		if (cleaned && !seen.has(key)) {
			seen.add(key);
			notes.push(cleaned);
		}
	};

	const lineRe = /^\s*\[SUBAGENT_MEMORY\]\s*(.+)$/gim;
	for (const m of output.matchAll(lineRe)) {
		if (m[1]) {
			addNote(m[1]);
		}
	}

	const xmlRe = /<subagent_memory>([\s\S]*?)<\/subagent_memory>/gi;
	for (const m of output.matchAll(xmlRe)) {
		const block = m[1] ?? '';
		for (const line of block.split(/\r?\n/)) {
			const stripped = line.replace(/^\s*[-*]\s+/, '').trim();
			if (stripped) {
				addNote(stripped);
			}
		}
	}

	return notes;
}

/**
 * Creates Steering-backed `SubagentMemoryHooks` bound to `.tarot/steering/subagents/<profile>.md`,
 * strictly gated on `trusted === true` (M6.29, AGENTS.md §2d).
 */
export function createSteeringSubagentMemoryHooks(
	steeringService: TarotSteeringService,
	workspaceRoot: string | undefined,
	trusted: boolean,
	onSaved?: (profile: string, filePath: string, noteCount: number) => void,
): SubagentMemoryHooks {
	return {
		loadMemory: async profile => {
			const doc = await steeringService.loadSubagentMemory(workspaceRoot, profile, trusted);
			return doc?.body;
		},
		saveMemory: async (profile, notes) => {
			const filePath = await steeringService.updateSubagentMemory(workspaceRoot, profile, notes, trusted);
			if (filePath) {
				onSaved?.(profile, filePath, notes.length);
			}
		},
	};
}

/**
 * Composes the effective permission policy for a sub-agent: the sub-agent's own `permissions`
 * are added as an `agent` scope alongside all parent scopes. Because `policyEngine` uses
 * deny-overrides with NO scope precedence (`deny > ask > allow`), a sub-agent's `allow` rule
 * can NEVER relax a parent's `deny` or `ask` rule — the stricter decision always wins.
 */
export function evaluateSubagentCapability(
	parentScopes: readonly PermissionScope[],
	subagentRules: readonly PermissionRule[] | undefined,
	capability: Capability,
	value?: string,
	options?: EvaluationOptions,
): PermissionDecision {
	const parentDecision = evaluateCapability(parentScopes, capability, value, options);
	if (!subagentRules || subagentRules.length === 0) {
		return parentDecision;
	}
	const combinedScopes: PermissionScope[] = [
		...parentScopes,
		{ id: 'agent', rules: subagentRules },
	];
	const combined = evaluateCapability(combinedScopes, capability, value, options);

	// Extra guard: if parent defaulted to `ask` (no explicit rule) and sub-agent tried to `allow`,
	// the sub-agent still cannot exceed the parent's effective permission level.
	const rank: Record<string, number> = { deny: 3, ask: 2, allow: 1, evaluate: 0 };
	if (rank[parentDecision.effect] > rank[combined.effect]) {
		return parentDecision;
	}
	return combined;
}

/**
 * Validates an immutable sub-agent DAG before execution:
 * - Unique node IDs, valid `dependsOn` references, acyclic dependency graph (Kahn waves).
 * - Review loop constraints (M3.8b): `trigger.length >= 4`, `maxIterations` in `1..10`, no
 *   self-loop (`target === node.id`), and no mutual loop (`A -> B` and `B -> A`).
 */
export function validateSubagentDag(nodes: readonly SubagentNode[]): SubagentDagValidation {
	const errors: string[] = [];
	const byId = new Map<string, SubagentNode>();

	for (const node of nodes) {
		if (!node.id.trim()) {
			errors.push('Sub-agent node ID cannot be empty.');
			continue;
		}
		if (byId.has(node.id)) {
			errors.push(`Duplicate sub-agent node ID: "${node.id}".`);
		}
		byId.set(node.id, node);
	}

	for (const node of nodes) {
		for (const dep of node.dependsOn ?? []) {
			if (!byId.has(dep)) {
				errors.push(`Sub-agent "${node.id}" depends on unknown node "${dep}".`);
			}
			if (dep === node.id) {
				errors.push(`Sub-agent "${node.id}" cannot depend on itself.`);
			}
		}
		if (node.reviewLoop) {
			const loop = node.reviewLoop;
			if (!byId.has(loop.target)) {
				errors.push(`Sub-agent "${node.id}" reviewLoop targets unknown node "${loop.target}".`);
			}
			if (loop.target === node.id) {
				errors.push(`Sub-agent "${node.id}" reviewLoop cannot target itself.`);
			}
			if (loop.trigger.trim().length < 4) {
				errors.push(`Sub-agent "${node.id}" reviewLoop trigger must be at least 4 characters.`);
			}
			if (!Number.isInteger(loop.maxIterations) || loop.maxIterations < 1 || loop.maxIterations > 10) {
				errors.push(`Sub-agent "${node.id}" reviewLoop maxIterations must be an integer between 1 and 10.`);
			}
			const targetNode = byId.get(loop.target);
			if (targetNode?.reviewLoop?.target === node.id) {
				errors.push(`Mutual reviewLoop between "${node.id}" and "${loop.target}" is not allowed.`);
			}
		}
	}

	// Topological wave grouping (Kahn's algorithm)
	const inDegree = new Map<string, number>();
	const dependents = new Map<string, string[]>();
	for (const node of byId.values()) {
		inDegree.set(node.id, 0);
		dependents.set(node.id, []);
	}
	for (const node of byId.values()) {
		for (const dep of node.dependsOn ?? []) {
			if (byId.has(dep) && dep !== node.id) {
				inDegree.set(node.id, (inDegree.get(node.id) ?? 0) + 1);
				dependents.get(dep)!.push(node.id);
			}
		}
	}

	const waves: SubagentNode[][] = [];
	const visited = new Set<string>();
	let frontier = [...byId.values()].filter(n => (inDegree.get(n.id) ?? 0) === 0);

	while (frontier.length > 0) {
		waves.push(frontier);
		const nextFrontier: SubagentNode[] = [];
		for (const node of frontier) {
			visited.add(node.id);
			for (const depId of dependents.get(node.id) ?? []) {
				const nextDeg = (inDegree.get(depId) ?? 1) - 1;
				inDegree.set(depId, nextDeg);
				if (nextDeg === 0) {
					nextFrontier.push(byId.get(depId)!);
				}
			}
		}
		frontier = nextFrontier;
	}

	if (visited.size < byId.size) {
		errors.push('Sub-agent DAG contains a dependency cycle.');
	} else {
		// TD-09: a reviewLoop.target in the *same* wave as the node referencing it (a sibling,
		// not a dependency) races with that target's own concurrent Promise.all execution when
		// the loop forces a re-run — whichever write to resultsById/outputs lands last clobbers
		// the other. Require the target to be in a strictly earlier (already-completed) wave.
		const waveIndexById = new Map<string, number>();
		waves.forEach((wave, idx) => wave.forEach(n => waveIndexById.set(n.id, idx)));
		for (const node of byId.values()) {
			if (!node.reviewLoop || node.reviewLoop.target === node.id) {
				continue;
			}
			const nodeWave = waveIndexById.get(node.id);
			const targetWave = waveIndexById.get(node.reviewLoop.target);
			if (nodeWave !== undefined && targetWave !== undefined && targetWave >= nodeWave) {
				errors.push(`Sub-agent "${node.id}" reviewLoop target "${node.reviewLoop.target}" must be in an earlier wave (a dependency), not the same or a later wave.`);
			}
		}
	}

	return { valid: errors.length === 0, errors, waves };
}

/**
 * Builds the canonical structured directive instruction for a sub-agent's review loop.
 */
export function formatReviewLoopInstruction(trigger: string): string {
	return `If changes are required, end your response with the exact marker [REVIEW_LOOP:${trigger.trim()}].`;
}

/**
 * Evaluates whether a sub-agent's output explicitly requests a review-loop rerun (TD-22).
 *
 * Prefers unambiguous structured markers (`[REVIEW_LOOP:<trigger>]`, `<review_loop>...</review_loop>`,
 * `<tarot-review-loop>{"trigger":"..."}</tarot-review-loop>`, or trailing JSON verdict objects)
 * instead of naive substring matching that can false-positive on natural prose.
 * Also supports a strict line-anchored verdict (`^<trigger>(?:$|:)`) for backwards compatibility.
 */
export function matchesReviewLoopTrigger(output: string, trigger: string): boolean {
	const normalizedTrigger = trigger.trim().toLowerCase();
	if (!normalizedTrigger || !output) {
		return false;
	}

	// 1. Bracket directive: [REVIEW_LOOP:<trigger>] or [REVIEW_LOOP:trigger=<trigger>]
	const bracketRe = /\[REVIEW_LOOP\s*:\s*(?:trigger\s*=\s*)?([^\]]+)\]/gi;
	for (const match of output.matchAll(bracketRe)) {
		if (match[1]?.trim().toLowerCase() === normalizedTrigger) {
			return true;
		}
	}

	// 2. XML tag: <review_loop>...</review_loop> or <tarot-review-loop>...</tarot-review-loop>
	const xmlTagRe = /<(?:tarot-)?review[_-]loop(?:\s+trigger\s*=\s*["']([^"']+)["']\s*\/?>|\s*>([\s\S]*?)<\/(?:tarot-)?review[_-]loop>)/gi;
	for (const match of output.matchAll(xmlTagRe)) {
		const attrVal = match[1]?.trim().toLowerCase();
		if (attrVal && attrVal === normalizedTrigger) {
			return true;
		}
		const body = match[2]?.trim();
		if (body) {
			if (body.toLowerCase() === normalizedTrigger) {
				return true;
			}
			try {
				const parsed = JSON.parse(body) as Record<string, unknown>;
				const candidate = parsed.trigger ?? parsed.reviewLoop ?? parsed.verdict;
				if (typeof candidate === 'string' && candidate.trim().toLowerCase() === normalizedTrigger) {
					return true;
				}
			} catch {
				// Not JSON; already checked direct text match above.
			}
		}
	}

	// 3. Structured JSON object with trigger/reviewLoop/verdict field (e.g. fenced ```json block)
	const jsonObjRe = /\{[^{}]*"(?:trigger|reviewLoop|verdict)"\s*:\s*"([^"]+)"[^{}]*\}/gi;
	for (const match of output.matchAll(jsonObjRe)) {
		if (match[1]?.trim().toLowerCase() === normalizedTrigger) {
			return true;
		}
	}

	// 4. Strict line-anchored verdict (never mid-sentence prose): e.g. "NEEDS_FIX" or "NEEDS_FIX: ..."
	const escaped = normalizedTrigger.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const lineAnchoredRe = new RegExp(`^\\s*${escaped}(?:\\s*:.*|\\s*)$`, 'im');
	return lineAnchoredRe.test(output);
}

/**
 * Executes a validated, immutable sub-agent DAG wave-by-wave (nodes in the same wave run in
 * parallel via `Promise.all`), each with isolated context (`outputsByNode` passed explicitly)
 * and optional bounded review loops.
 */
export async function runSubagentDag(
	nodes: readonly SubagentNode[],
	executor: (node: SubagentNode, dependencyOutputs: ReadonlyMap<string, string>) => Promise<{ ok: boolean; output: string }>,
	options?: RunSubagentDagOptions,
): Promise<SubagentDagRunSummary> {
	const validation = validateSubagentDag(nodes);
	if (!validation.valid) {
		throw new Error(`Invalid sub-agent DAG: ${validation.errors.join(' ')}`);
	}

	const byId = new Map(nodes.map(n => [n.id, n]));
	const resultsById = new Map<string, SubagentNodeResult>();
	const outputs = new Map<string, string>();
	// Serialize writes per profile so parallel nodes sharing a profile never clobber each other's file.
	const memoryWriteChains = new Map<string, Promise<void>>();

	const prepareNodeWithMemory = async (node: SubagentNode): Promise<SubagentNode> => {
		if (!options?.memory || node.persistMemory === false) {
			return node;
		}
		const profile = resolveSubagentMemoryProfile(node);
		if (!profile) {
			return node;
		}
		const existingBody = await options.memory.loadMemory(profile);
		const section = formatSubagentMemoryPromptSection(profile, existingBody);
		return {
			...node,
			prompt: `${node.prompt}\n\n${section}`,
		};
	};

	const persistNodeMemory = async (node: SubagentNode, output: string): Promise<void> => {
		if (!options?.memory || node.persistMemory === false) {
			return;
		}
		const profile = resolveSubagentMemoryProfile(node);
		if (!profile) {
			return;
		}
		const notes = extractSubagentMemoryNotes(output);
		if (notes.length === 0) {
			return;
		}
		const prev = memoryWriteChains.get(profile) ?? Promise.resolve();
		const next = prev.catch(() => undefined).then(() => Promise.resolve(options.memory!.saveMemory(profile, notes)));
		memoryWriteChains.set(profile, next);
		await next;
	};

	for (const wave of validation.waves) {
		await Promise.all(wave.map(async node => {
			const failedDep = (node.dependsOn ?? []).find(dep => resultsById.get(dep)?.status !== 'succeeded');
			if (failedDep) {
				resultsById.set(node.id, { id: node.id, status: 'skipped', output: `Skipped: dependency "${failedDep}" did not succeed.`, iterations: 0 });
				return;
			}

			let iterations = 0;
			let lastOk = false;
			let lastOutput = '';

			while (true) {
				iterations++;
				const effectiveNode = await prepareNodeWithMemory(node);
				const res = await executor(effectiveNode, outputs);
				lastOk = res.ok;
				lastOutput = res.output;
				outputs.set(node.id, lastOutput);

				const loop = node.reviewLoop;
				if (
					!lastOk
					|| !loop
					|| iterations >= loop.maxIterations
					|| !matchesReviewLoopTrigger(lastOutput, loop.trigger)
				) {
					break;
				}
				const targetNode = byId.get(loop.target);
				if (!targetNode) {
					break;
				}
				const effectiveTarget = await prepareNodeWithMemory(targetNode);
				const rerun = await executor(effectiveTarget, outputs);
				outputs.set(targetNode.id, rerun.output);
				const prevTarget = resultsById.get(targetNode.id);
				resultsById.set(targetNode.id, {
					id: targetNode.id,
					status: rerun.ok ? 'succeeded' : 'failed',
					output: rerun.output,
					iterations: (prevTarget?.iterations ?? 1) + 1,
				});
				if (rerun.ok) {
					await persistNodeMemory(targetNode, rerun.output);
				}
				if (!rerun.ok) {
					break;
				}
			}

			let finalResult: SubagentNodeResult = {
				id: node.id,
				status: lastOk ? 'succeeded' : 'failed',
				output: lastOutput,
				iterations,
			};

			if (options?.onSubagentStop) {
				const decision = await options.onSubagentStop(node, finalResult);
				if (decision?.blocked) {
					const reason = decision.blockReason?.trim();
					finalResult = {
						...finalResult,
						status: 'failed',
						output: reason ? `${finalResult.output}\n\n[SubagentStop blocked] ${reason}`.trim() : finalResult.output,
					};
				} else if (decision?.extraContext?.trim()) {
					finalResult = {
						...finalResult,
						output: `${finalResult.output}\n\n${decision.extraContext.trim()}`.trim(),
					};
				}
				outputs.set(node.id, finalResult.output);
			}

			if (finalResult.status === 'succeeded') {
				await persistNodeMemory(node, finalResult.output);
			}

			resultsById.set(node.id, finalResult);
		}));
	}

	return { results: nodes.map(n => resultsById.get(n.id)!) };
}
