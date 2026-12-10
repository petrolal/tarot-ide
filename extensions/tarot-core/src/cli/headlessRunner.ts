/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as cp from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { resolveBinaryPath } from '../agents/processRunner';
import { ReasoningEffort } from '../agents/types';
import { CAPABILITIES, Capability, parsePermissionsDocument, PermissionRule, PermissionScope } from '../permissions/permissionTypes';
import {
	evaluateCapability,
	evaluateShellCommand,
	PermissionDecision,
	ShellEvaluationResult,
	TAROT_INVARIANT_RULES,
} from '../permissions/policyEngine';
import { getPreset } from '../permissions/presets';
import { parseYamlLite, YamlLiteError } from '../permissions/yamlLite';
import { detectPbtStack, wrapPromptWithPbtInstructions } from '../specs/pbtService';
import { TarotSpecService } from '../specs/specService';
import { computeTaskWaves } from '../specs/taskGraph';
import { markTaskCompletedInFile } from '../specs/taskParser';
import { TarotRecipeLoader } from '../workflows/recipeLoader';
import { validateWorkflow } from '../workflows/recipeValidator';
import { TarotWorkflowRunStore } from '../workflows/runStore';
import { runWatchPoll } from '../workflows/watchHandlers';
import {
	parseSendMessageFromOutput,
	TarotWorkflowEngine,
	WorkflowStepExecutionRequest,
	WorkflowStepExecutionResult,
} from '../workflows/workflowEngine';
import { WorkflowRecipe, WorkflowRunState } from '../workflows/workflowTypes';

/**
 * Documented process exit codes for the M7.6 headless/CI `tarot` CLI.
 * CI pipelines can branch directly on these values without scraping stderr.
 */
export const TAROT_CLI_EXIT_CODES = {
	/** Command, workflow, spec, or policy check succeeded. */
	OK: 0,
	/** Runtime/execution failure (step failed, adapter failed, or unhandled error). */
	RUNTIME_ERROR: 1,
	/** Invalid CLI arguments, unknown command, missing target, or invalid recipe/spec. */
	USAGE_ERROR: 2,
	/** Blocked by Tarot permissions policy (in headless mode every `ask` verdict becomes `deny`). */
	PERMISSION_DENIED: 3,
	/** Workflow paused waiting for interactive human input (cannot be answered in headless/CI). */
	PAUSED_NEEDS_INPUT: 4,
	/** Workspace `.tarot/` artifact requested without `--trust`. */
	UNTRUSTED_WORKSPACE: 5,
} as const;

export type TarotCliExitCode = typeof TAROT_CLI_EXIT_CODES[keyof typeof TAROT_CLI_EXIT_CODES];

export interface ParsedTarotCliArgs {
	readonly positionals: readonly string[];
	readonly workspace?: string;
	readonly trust: boolean;
	readonly agent: 'claude' | 'codex' | 'agy';
	readonly agentBin?: string;
	readonly model?: string;
	readonly effort?: ReasoningEffort;
	readonly timeoutMs: number;
	readonly task?: string;
	readonly inputs: Readonly<Record<string, string>>;
	readonly json: boolean;
	readonly dryRun: boolean;
	readonly includeOptional: boolean;
	readonly help: boolean;
	readonly parseError?: string;
}

export interface HeadlessCliDependencies {
	readonly cwd?: string;
	readonly homeDir?: string;
	readonly bundledRecipesDir?: string;
	readonly stdout?: (line: string) => void;
	readonly stderr?: (line: string) => void;
	/** Optional step executor override for deterministic unit tests without spawning a real AI CLI. */
	readonly executeStep?: (req: WorkflowStepExecutionRequest, ctx: HeadlessStepRuntimeContext) => Promise<WorkflowStepExecutionResult>;
	/** Optional override for delay between `watch` idle polls (ms). */
	readonly watchPollDelayMs?: number;
}

export interface HeadlessStepRuntimeContext {
	readonly scopes: readonly PermissionScope[];
	readonly allowFsWrite: boolean;
	readonly agent: 'claude' | 'codex' | 'agy';
	readonly agentBin?: string;
	readonly timeoutMs: number;
}

export interface LoadedHeadlessPermissions {
	readonly scopes: readonly PermissionScope[];
	readonly errors: readonly string[];
}

export function getHeadlessUserPermissionsPath(homeDir = os.homedir()): string {
	return path.join(homeDir, '.tarot', 'settings', 'permissions.yaml');
}

export function getHeadlessWorkspacePermissionsPath(workspaceRoot: string, homeDir = os.homedir()): string {
	const hash = crypto.createHash('sha256').update(path.resolve(workspaceRoot)).digest('hex').slice(0, 16);
	return path.join(homeDir, '.tarot-ide', 'workspace-roots', hash, 'permissions.yaml');
}

function expandPresets(raw: unknown, sourceFile: string): unknown {
	if (!raw || typeof raw !== 'object') {
		return raw;
	}
	const doc = raw as { rules?: unknown };
	if (!Array.isArray(doc.rules)) {
		return raw;
	}
	const expanded: unknown[] = [];
	for (const entry of doc.rules) {
		if (entry && typeof entry === 'object' && typeof (entry as Record<string, unknown>).preset === 'string') {
			const presetName = (entry as Record<string, unknown>).preset as string;
			const preset = getPreset(presetName);
			if (preset) {
				expanded.push(...preset);
				continue;
			}
			throw new YamlLiteError(`${sourceFile}: unknown preset "${presetName}".`);
		}
		expanded.push(entry);
	}
	return { ...doc, rules: expanded };
}

async function loadPermissionsFile(filePath: string): Promise<{ readonly rules: readonly PermissionRule[]; readonly errors: readonly string[] }> {
	try {
		const text = await fs.readFile(filePath, 'utf8');
		const raw = parseYamlLite(text);
		const expanded = expandPresets(raw, filePath);
		return parsePermissionsDocument(expanded, filePath);
	} catch (err) {
		if (err instanceof YamlLiteError) {
			return { rules: [], errors: [`${filePath}: ${err.message}`] };
		}
		return { rules: [], errors: [] };
	}
}

/**
 * Loads the exact same out-of-repo permission scopes used by Tarot IDE:
 * `tarot` invariants + `~/.tarot/settings/permissions.yaml` + (when `trusted`)
 * `~/.tarot-ide/workspace-roots/<hash>/permissions.yaml`. Never reads permissions from `.tarot/`.
 */
export async function loadHeadlessPermissionScopes(
	workspaceRoot: string,
	trusted: boolean,
	homeDir = os.homedir(),
): Promise<LoadedHeadlessPermissions> {
	const errors: string[] = [];
	const scopes: PermissionScope[] = [
		{ id: 'tarot', rules: TAROT_INVARIANT_RULES },
	];

	const userPath = getHeadlessUserPermissionsPath(homeDir);
	const userLoaded = await loadPermissionsFile(userPath);
	errors.push(...userLoaded.errors);
	if (userLoaded.rules.length > 0) {
		scopes.push({ id: 'user', sourceFile: userPath, rules: userLoaded.rules });
	}

	if (trusted) {
		const wsPath = getHeadlessWorkspacePermissionsPath(workspaceRoot, homeDir);
		const wsLoaded = await loadPermissionsFile(wsPath);
		errors.push(...wsLoaded.errors);
		if (wsLoaded.rules.length > 0) {
			scopes.push({ id: 'workspace', sourceFile: wsPath, rules: wsLoaded.rules });
		}
	}

	return { scopes, errors };
}

/** Evaluates a capability strictly in headless mode (`ask` is unconditionally converted to `deny`). */
export function evaluateHeadlessCapability(
	scopes: readonly PermissionScope[],
	capability: Capability,
	value?: string,
): PermissionDecision {
	return evaluateCapability(scopes, capability, value, { headless: true });
}

/** Evaluates a shell command strictly in headless mode (`ask` is unconditionally converted to `deny`). */
export function evaluateHeadlessShell(
	scopes: readonly PermissionScope[],
	command: string,
): ShellEvaluationResult {
	return evaluateShellCommand(scopes, command, { headless: true });
}

const VALID_AGENTS = new Set(['claude', 'codex', 'agy']);
const VALID_EFFORTS = new Set(['auto', 'low', 'medium', 'high', 'xhigh', 'max']);

export function parseTarotCliArgs(argv: readonly string[]): ParsedTarotCliArgs {
	const positionals: string[] = [];
	let workspace: string | undefined;
	let trust = false;
	let agent: 'claude' | 'codex' | 'agy' = 'claude';
	let agentBin: string | undefined;
	let model: string | undefined;
	let effort: ReasoningEffort | undefined;
	let timeoutMs = 180_000;
	let task: string | undefined;
	const inputs: Record<string, string> = {};
	let json = false;
	let dryRun = false;
	let includeOptional = false;
	let help = false;
	let parseError: string | undefined;

	const takeValue = (flag: string, idx: number): { value?: string; nextIdx: number } => {
		const next = argv[idx + 1];
		if (next === undefined || next.startsWith('-')) {
			parseError = `Missing value for ${flag}.`;
			return { nextIdx: idx };
		}
		return { value: next, nextIdx: idx + 1 };
	};

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--help' || arg === '-h') {
			help = true;
		} else if (arg === '--trust') {
			trust = true;
		} else if (arg === '--json') {
			json = true;
		} else if (arg === '--dry-run') {
			dryRun = true;
		} else if (arg === '--include-optional') {
			includeOptional = true;
		} else if (arg === '--workspace' || arg === '-w') {
			const res = takeValue(arg, i);
			workspace = res.value;
			i = res.nextIdx;
		} else if (arg === '--agent') {
			const res = takeValue(arg, i);
			if (res.value) {
				if (!VALID_AGENTS.has(res.value)) {
					parseError = `Unsupported --agent "${res.value}". Expected one of: claude, codex, agy.`;
				} else {
					agent = res.value as 'claude' | 'codex' | 'agy';
				}
			}
			i = res.nextIdx;
		} else if (arg === '--agent-bin') {
			const res = takeValue(arg, i);
			agentBin = res.value;
			i = res.nextIdx;
		} else if (arg === '--model') {
			const res = takeValue(arg, i);
			model = res.value;
			i = res.nextIdx;
		} else if (arg === '--effort') {
			const res = takeValue(arg, i);
			if (res.value) {
				if (!VALID_EFFORTS.has(res.value)) {
					parseError = `Unsupported --effort "${res.value}".`;
				} else {
					effort = res.value as ReasoningEffort;
				}
			}
			i = res.nextIdx;
		} else if (arg === '--timeout') {
			const res = takeValue(arg, i);
			if (res.value) {
				const parsed = Number(res.value);
				if (!Number.isFinite(parsed) || parsed <= 0) {
					parseError = `Invalid --timeout "${res.value}". Expected positive milliseconds.`;
				} else {
					timeoutMs = Math.floor(parsed);
				}
			}
			i = res.nextIdx;
		} else if (arg === '--task') {
			const res = takeValue(arg, i);
			task = res.value;
			i = res.nextIdx;
		} else if (arg === '--input' || arg === '-i') {
			const res = takeValue(arg, i);
			if (res.value) {
				const eq = res.value.indexOf('=');
				if (eq <= 0) {
					parseError = `Invalid ${arg} "${res.value}". Expected key=value.`;
				} else {
					inputs[res.value.slice(0, eq)] = res.value.slice(eq + 1);
				}
			}
			i = res.nextIdx;
		} else if (arg.startsWith('-')) {
			parseError = `Unknown option: ${arg}`;
		} else {
			positionals.push(arg);
		}
	}

	return {
		positionals,
		workspace,
		trust,
		agent,
		agentBin,
		model,
		effort,
		timeoutMs,
		task,
		inputs,
		json,
		dryRun,
		includeOptional,
		help,
		parseError,
	};
}

export function formatTarotCliHelp(): string {
	return [
		'Tarot IDE — Headless / CI CLI (M7.6)',
		'',
		'Usage:',
		'  tarot workflow list [--workspace <dir>] [--trust] [--json]',
		'  tarot workflow validate <recipe-or-file> [--workspace <dir>] [--trust] [--json]',
		'  tarot workflow run <recipe-or-file> [--workspace <dir>] [--trust] [--agent claude|codex|agy] [--agent-bin <path>] [--model <id>] [--effort <lvl>] [--timeout <ms>] [--dry-run] [--json]',
		'  tarot spec list [--workspace <dir>] [--trust] [--json]',
		'  tarot spec status <slug> [--workspace <dir>] [--trust] [--include-optional] [--json]',
		'  tarot spec run <slug> [--task <id>] [--workspace <dir>] [--trust] [--agent claude|codex|agy] [--agent-bin <path>] [--timeout <ms>] [--dry-run] [--json]',
		'  tarot policy check <capability> [value] [--workspace <dir>] [--trust] [--json]',
		'',
		'Security & Permissions (Headless Invariant):',
		'  - Uses the exact same out-of-repo permissions.yaml scopes as Tarot IDE.',
		'  - Every `ask` verdict is unconditionally treated as `deny` (zero implicit approvals).',
		'  - Workspace `.tarot/` artifacts require explicit `--trust`.',
		'',
		'Exit Codes:',
		`  ${TAROT_CLI_EXIT_CODES.OK}  OK — succeeded`,
		`  ${TAROT_CLI_EXIT_CODES.RUNTIME_ERROR}  RUNTIME_ERROR — execution or agent step failed`,
		`  ${TAROT_CLI_EXIT_CODES.USAGE_ERROR}  USAGE_ERROR — invalid arguments, unknown command, or invalid recipe/spec`,
		`  ${TAROT_CLI_EXIT_CODES.PERMISSION_DENIED}  PERMISSION_DENIED — blocked by permissions policy (including ask -> deny)`,
		`  ${TAROT_CLI_EXIT_CODES.PAUSED_NEEDS_INPUT}  PAUSED_NEEDS_INPUT — workflow paused waiting for human input`,
		`  ${TAROT_CLI_EXIT_CODES.UNTRUSTED_WORKSPACE}  UNTRUSTED_WORKSPACE — workspace .tarot/ operation refused without --trust`,
	].join('\n');
}

/** Builds argv for a headless BYOA CLI turn (always spawns with `shell: false`; respects `allowFsWrite`). */
export function buildHeadlessCliArgs(
	agent: 'claude' | 'codex' | 'agy',
	prompt: string,
	options: { readonly allowFsWrite: boolean; readonly model?: string; readonly effort?: ReasoningEffort },
): string[] {
	if (agent === 'claude') {
		const args = [
			'--print',
			'--output-format', 'stream-json',
			'--verbose',
			'--permission-mode', options.allowFsWrite ? 'acceptEdits' : 'plan',
			'--permission-prompts', 'none',
		];
		if (options.model) {
			args.push('--model', options.model);
		}
		if (options.effort && options.effort !== 'auto') {
			args.push('--effort', options.effort);
		}
		args.push(prompt);
		return args;
	}
	if (agent === 'codex') {
		const args = [
			'exec',
			'--json',
			'--skip-git-repo-check',
			'--sandbox', options.allowFsWrite ? 'workspace-write' : 'read-only',
		];
		if (options.model) {
			args.push('--model', options.model);
		}
		if (options.effort && options.effort !== 'auto') {
			const mapped = options.effort === 'max' ? 'xhigh' : options.effort;
			args.push('--config', `model_reasoning_effort=${mapped}`);
		}
		args.push(prompt);
		return args;
	}
	// agy
	const args = [
		'--mode', options.allowFsWrite ? 'accept-edits' : 'plan',
		'--output-format', 'stream-json',
	];
	if (options.model) {
		args.push('--model', options.model);
	}
	if (options.effort && options.effort !== 'auto') {
		args.push('--effort', options.effort);
	}
	args.push(`--print=${prompt}`);
	return args;
}

/** Extracts text from stream-json or plain stdout lines emitted by a headless CLI invocation. */
export function extractHeadlessCliOutput(stdout: string): string {
	const chunks: string[] = [];
	const plainLines: string[] = [];
	for (const line of stdout.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) {
			continue;
		}
		if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
			try {
				const parsed = JSON.parse(trimmed) as Record<string, unknown>;
				if (typeof parsed.result === 'string') {
					chunks.push(parsed.result);
					continue;
				}
				if (parsed.type === 'assistant' && parsed.message && typeof parsed.message === 'object') {
					const content = (parsed.message as { content?: unknown }).content;
					if (Array.isArray(content)) {
						for (const block of content) {
							if (block && typeof block === 'object' && (block as { type?: string }).type === 'text' && typeof (block as { text?: string }).text === 'string') {
								chunks.push((block as { text: string }).text);
							}
						}
						continue;
					}
				}
				if (typeof parsed.text === 'string') {
					chunks.push(parsed.text);
					continue;
				}
				if (parsed.event === 'result' && parsed.result && typeof parsed.result === 'object') {
					const resp = (parsed.result as { response?: unknown }).response;
					if (typeof resp === 'string') {
						chunks.push(resp);
					}
					continue;
				}
			} catch {
				// Not valid JSON; treat as plain output
			}
		}
		plainLines.push(line);
	}
	if (chunks.length > 0) {
		return chunks.join('\n').trim();
	}
	return plainLines.join('\n').trim();
}

async function defaultExecuteHeadlessStep(
	req: WorkflowStepExecutionRequest,
	ctx: HeadlessStepRuntimeContext,
): Promise<WorkflowStepExecutionResult> {
	const bin = await resolveBinaryPath(ctx.agent, ctx.agentBin);
	if (!bin) {
		return { ok: false, output: `Agent CLI "${ctx.agent}" was not found on PATH.` };
	}
	const args = buildHeadlessCliArgs(ctx.agent, req.resolvedPrompt, {
		allowFsWrite: ctx.allowFsWrite,
		model: req.modelId,
		effort: req.effortLevel,
	});

	return new Promise<WorkflowStepExecutionResult>(resolve => {
		const child = cp.spawn(bin, args, {
			cwd: req.workspaceRoot,
			shell: false,
			windowsHide: true,
			stdio: ['ignore', 'pipe', 'pipe'],
		});

		let stdout = '';
		let stderr = '';
		let settled = false;
		const timer = setTimeout(() => {
			if (!settled) {
				settled = true;
				try { child.kill('SIGTERM'); } catch { /* ignore */ }
				resolve({ ok: false, output: `Timed out after ${ctx.timeoutMs}ms` });
			}
		}, ctx.timeoutMs);

		child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); });
		child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
		child.on('error', err => {
			clearTimeout(timer);
			if (!settled) {
				settled = true;
				resolve({ ok: false, output: err.message });
			}
		});
		child.on('close', exitCode => {
			clearTimeout(timer);
			if (!settled) {
				settled = true;
				const output = extractHeadlessCliOutput(stdout) || stderr.trim();
				const signal = parseSendMessageFromOutput(output);
				resolve({ ok: exitCode === 0, output, signal });
			}
		});
	});
}

async function loadRecipeFromTarget(
	target: string,
	workspaceRoot: string,
	trusted: boolean,
	loader: TarotRecipeLoader,
): Promise<{
	readonly recipe?: WorkflowRecipe;
	readonly sourcePath?: string;
	readonly errors: readonly string[];
	readonly untrustedBlocked?: boolean;
}> {
	const maybeFile = path.isAbsolute(target) ? target : path.resolve(workspaceRoot, target);
	const isFilePath = /\.(json|ya?ml)$/i.test(target);
	if (isFilePath) {
		const tarotDir = path.resolve(workspaceRoot, '.tarot');
		const kiroDir = path.resolve(workspaceRoot, '.kiro');
		const inWorkspaceAgentDir =
			maybeFile === tarotDir || maybeFile.startsWith(tarotDir + path.sep) ||
			maybeFile === kiroDir || maybeFile.startsWith(kiroDir + path.sep);
		if (!trusted && inWorkspaceAgentDir) {
			return {
				errors: ['Workspace recipe under .tarot/ or .kiro/ requires --trust in headless/CI mode.'],
				untrustedBlocked: true,
			};
		}
		try {
			const rawText = await fs.readFile(maybeFile, 'utf8');
			const rawObj = maybeFile.toLowerCase().endsWith('.json')
				? JSON.parse(rawText)
				: parseYamlLite(rawText);
			const validation = validateWorkflow(rawObj, trusted ? workspaceRoot : undefined);
			if (!validation.valid) {
				return { errors: validation.errors };
			}
			return { recipe: rawObj as WorkflowRecipe, sourcePath: maybeFile, errors: [] };
		} catch (err) {
			return { errors: [err instanceof Error ? err.message : String(err)] };
		}
	}

	const discovered = await loader.discover(workspaceRoot, trusted);
	const found = discovered.recipes.find(r => r.name.toLowerCase() === target.toLowerCase());
	if (found) {
		return { recipe: found.recipe, sourcePath: found.sourceFile, errors: [] };
	}

	if (!trusted) {
		// Check whether the requested recipe exists in `.tarot/workflows/` so we return exit code 5 instead of a confusing 2.
		const wsOnly = await loader.discover(workspaceRoot, true);
		if (wsOnly.recipes.some(r => r.name.toLowerCase() === target.toLowerCase())) {
			return {
				errors: [`Recipe "${target}" lives in workspace .tarot/workflows/ and requires --trust.`],
				untrustedBlocked: true,
			};
		}
	}

	return { errors: [`Workflow recipe "${target}" not found.`] };
}

class IsolatedRecipeLoader extends TarotRecipeLoader {
	constructor(bundledDir: string | undefined, private readonly homeDir: string) {
		super(bundledDir);
	}
	override getUserWorkflowsDir(): string {
		return path.join(this.homeDir, '.tarot', 'workflows');
	}
	override getUserKiroWorkflowsDir(): string {
		return path.join(this.homeDir, '.kiro', 'workflows');
	}
}

/**
 * Main entrypoint for the M7.6 headless/CI CLI. Pure Node.js — zero `vscode` runtime imports.
 */
export async function runTarotCli(
	argv: readonly string[],
	deps: HeadlessCliDependencies = {},
): Promise<TarotCliExitCode> {
	const out = deps.stdout ?? (line => process.stdout.write(`${line}\n`));
	const errOut = deps.stderr ?? (line => process.stderr.write(`${line}\n`));
	const homeDir = deps.homeDir ?? os.homedir();
	const parsed = parseTarotCliArgs(argv);

	const emit = (payload: unknown, humanText: string) => {
		if (parsed.json) {
			out(JSON.stringify(payload, null, 2));
		} else {
			out(humanText);
		}
	};

	const emitError = (code: TarotCliExitCode, message: string, extra?: Record<string, unknown>) => {
		if (parsed.json) {
			out(JSON.stringify({ ok: false, exitCode: code, error: message, ...extra }, null, 2));
		} else {
			errOut(`Error: ${message}`);
		}
		return code;
	};

	if (parsed.parseError) {
		return emitError(TAROT_CLI_EXIT_CODES.USAGE_ERROR, parsed.parseError);
	}

	const [group, subcommand, ...rest] = parsed.positionals;
	if (parsed.help || !group || group === 'help') {
		out(formatTarotCliHelp());
		return TAROT_CLI_EXIT_CODES.OK;
	}

	const workspaceRoot = path.resolve(parsed.workspace ?? deps.cwd ?? process.cwd());
	const recipeLoader = new IsolatedRecipeLoader(deps.bundledRecipesDir, homeDir);
	const permLoad = await loadHeadlessPermissionScopes(workspaceRoot, parsed.trust, homeDir);

	// ── `tarot policy check <capability> [value]` ────────────────────────────────────────
	if (group === 'policy' && subcommand === 'check') {
		const rawCap = rest[0];
		if (!rawCap || !CAPABILITIES.includes(rawCap as Capability)) {
			return emitError(
				TAROT_CLI_EXIT_CODES.USAGE_ERROR,
				`Provide a valid capability (${CAPABILITIES.join(', ')}).`,
			);
		}
		const capability = rawCap as Capability;
		const value = rest.slice(1).join(' ') || undefined;
		const decision = capability === 'shell' && value
			? evaluateHeadlessShell(permLoad.scopes, value).decision
			: evaluateHeadlessCapability(permLoad.scopes, capability, value);
		const allowed = decision.effect === 'allow';
		emit(
			{ ok: allowed, capability, value, decision, policyErrors: permLoad.errors },
			`${capability}${value ? ` (${value})` : ''}: ${decision.effect.toUpperCase()}${decision.reason ? ` — ${decision.reason}` : ''}`,
		);
		return allowed ? TAROT_CLI_EXIT_CODES.OK : TAROT_CLI_EXIT_CODES.PERMISSION_DENIED;
	}

	// ── `tarot workflow ...` ─────────────────────────────────────────────────────────────
	if (group === 'workflow') {
		if (subcommand === 'list') {
			const discovered = await recipeLoader.discover(workspaceRoot, parsed.trust);
			emit(
				{
					ok: true,
					trusted: parsed.trust,
					recipes: discovered.recipes.map(r => ({ name: r.name, scope: r.scope, sourceFile: r.sourceFile, description: r.recipe.description })),
					errors: discovered.errors,
					warnings: discovered.warnings,
				},
				discovered.recipes.length === 0
					? 'No workflow recipes discovered.'
					: discovered.recipes.map(r => `- ${r.name} [${r.scope}] — ${r.recipe.description ?? r.sourceFile}`).join('\n'),
			);
			return TAROT_CLI_EXIT_CODES.OK;
		}

		if (subcommand === 'validate') {
			const target = rest[0];
			if (!target) {
				return emitError(TAROT_CLI_EXIT_CODES.USAGE_ERROR, 'Usage: tarot workflow validate <recipe-or-file>');
			}
			const loaded = await loadRecipeFromTarget(target, workspaceRoot, parsed.trust, recipeLoader);
			if (loaded.untrustedBlocked) {
				return emitError(TAROT_CLI_EXIT_CODES.UNTRUSTED_WORKSPACE, loaded.errors.join('; '));
			}
			if (!loaded.recipe || loaded.errors.length > 0) {
				return emitError(TAROT_CLI_EXIT_CODES.USAGE_ERROR, loaded.errors.join('; '));
			}
			emit(
				{ ok: true, name: loaded.recipe.name, sourcePath: loaded.sourcePath },
				`Valid workflow recipe: ${loaded.recipe.name} (${loaded.sourcePath ?? target})`,
			);
			return TAROT_CLI_EXIT_CODES.OK;
		}

		if (subcommand === 'run') {
			const target = rest[0];
			if (!target) {
				return emitError(TAROT_CLI_EXIT_CODES.USAGE_ERROR, 'Usage: tarot workflow run <recipe-or-file>');
			}
			const loaded = await loadRecipeFromTarget(target, workspaceRoot, parsed.trust, recipeLoader);
			if (loaded.untrustedBlocked) {
				return emitError(TAROT_CLI_EXIT_CODES.UNTRUSTED_WORKSPACE, loaded.errors.join('; '));
			}
			if (!loaded.recipe || loaded.errors.length > 0) {
				return emitError(TAROT_CLI_EXIT_CODES.USAGE_ERROR, loaded.errors.join('; '));
			}

			// Enforce headless permission policy BEFORE executing any step (ask -> deny).
			const subagentDecision = evaluateHeadlessCapability(permLoad.scopes, 'subagent', loaded.recipe.name);
			if (subagentDecision.effect !== 'allow') {
				return emitError(
					TAROT_CLI_EXIT_CODES.PERMISSION_DENIED,
					`Permission denied for workflow execution (subagent): ${subagentDecision.reason ?? subagentDecision.effect}`,
					{ decision: subagentDecision },
				);
			}

			const fsWriteDecision = evaluateHeadlessCapability(permLoad.scopes, 'fs_write', workspaceRoot);
			const allowFsWrite = fsWriteDecision.effect === 'allow';

			if (parsed.dryRun) {
				emit(
					{
						ok: true,
						dryRun: true,
						recipe: loaded.recipe.name,
						agent: parsed.agent,
						allowFsWrite,
						subagentDecision,
					},
					`[dry-run] Would execute workflow "${loaded.recipe.name}" with agent=${parsed.agent} (fs_write=${allowFsWrite ? 'allow' : 'read-only/plan'}).`,
				);
				return TAROT_CLI_EXIT_CODES.OK;
			}

			let permissionDeniedReason: string | undefined;
			const runStore = new TarotWorkflowRunStore();
			const engine = new TarotWorkflowEngine(runStore);
			const stepCtx: HeadlessStepRuntimeContext = {
				scopes: permLoad.scopes,
				allowFsWrite,
				agent: parsed.agent,
				agentBin: parsed.agentBin,
				timeoutMs: parsed.timeoutMs,
			};
			const stepRunner = deps.executeStep ?? defaultExecuteHeadlessStep;

			const runState: WorkflowRunState = await engine.run(
				loaded.recipe,
				workspaceRoot,
				parsed.inputs,
				{
					parentModelId: parsed.model,
					parentEffortLevel: parsed.effort,
					watchPollDelayMs: deps.watchPollDelayMs,
					shouldAbort: () => Boolean(permissionDeniedReason),
					executeStep: async req => {
						const stepDecision = evaluateHeadlessCapability(permLoad.scopes, 'subagent', req.step.agent ?? req.step.id);
						if (stepDecision.effect !== 'allow') {
							permissionDeniedReason = `Step "${req.step.id}" blocked by policy: ${stepDecision.reason ?? stepDecision.effect}`;
							return { ok: false, output: permissionDeniedReason };
						}
						return await stepRunner(req, stepCtx);
					},
					executeWatch: async (node, run) => {
						const watchCommand = typeof node.config.command === 'string' ? node.config.command : undefined;
						if (node.handler === 'command' && watchCommand) {
							const shellRes = evaluateHeadlessShell(permLoad.scopes, watchCommand);
							if (shellRes.decision.effect !== 'allow') {
								permissionDeniedReason = `Watch command "${watchCommand}" blocked by headless policy: ${shellRes.decision.reason ?? shellRes.decision.effect}`;
								return { outcome: 'idle', error: permissionDeniedReason };
							}
						}
						return await runWatchPoll(node, {
							workspacePath: workspaceRoot,
							cursor: run.watchCursors[node.id],
							config: node.config ?? {},
						});
					},
				},
			);

			if (permissionDeniedReason) {
				return emitError(TAROT_CLI_EXIT_CODES.PERMISSION_DENIED, permissionDeniedReason, { runId: runState.id, status: runState.status });
			}
			if (runState.status === 'completed') {
				emit(
					{ ok: true, runId: runState.id, recipe: runState.recipeName, status: runState.status, outputs: runState.outputs },
					`Workflow "${runState.recipeName}" completed (runId: ${runState.id}).`,
				);
				return TAROT_CLI_EXIT_CODES.OK;
			}
			if (runState.status === 'paused') {
				return emitError(
					TAROT_CLI_EXIT_CODES.PAUSED_NEEDS_INPUT,
					`Workflow "${runState.recipeName}" paused waiting for interactive input: ${runState.pauseReason ?? 'paused'}`,
					{ runId: runState.id, status: runState.status, pauseReason: runState.pauseReason },
				);
			}
			return emitError(
				TAROT_CLI_EXIT_CODES.RUNTIME_ERROR,
				`Workflow "${runState.recipeName}" ended with status "${runState.status}": ${runState.lastError ?? 'unknown error'}`,
				{ runId: runState.id, status: runState.status },
			);
		}
	}

	// ── `tarot spec ...` ─────────────────────────────────────────────────────────────────
	if (group === 'spec') {
		if (!parsed.trust) {
			return emitError(TAROT_CLI_EXIT_CODES.UNTRUSTED_WORKSPACE, 'Spec commands read .tarot/specs/ and require --trust.');
		}
		const specService = new TarotSpecService();

		if (subcommand === 'list') {
			const specs = await specService.listSpecs(workspaceRoot);
			emit(
				{ ok: true, specs },
				specs.length === 0
					? 'No Specs found under .tarot/specs/.'
					: specs.map(s => `- ${s.slug} (${s.kind}): ${s.taskSummary.done}/${s.taskSummary.total} tasks completed`).join('\n'),
			);
			return TAROT_CLI_EXIT_CODES.OK;
		}

		if (subcommand === 'status') {
			const slug = rest[0];
			if (!slug) {
				return emitError(TAROT_CLI_EXIT_CODES.USAGE_ERROR, 'Usage: tarot spec status <slug> --trust');
			}
			const specs = await specService.listSpecs(workspaceRoot);
			const specInfo = specs.find(s => s.slug === slug);
			if (!specInfo) {
				return emitError(TAROT_CLI_EXIT_CODES.USAGE_ERROR, `Spec "${slug}" not found under .tarot/specs/.`);
			}
			const loaded = await specService.loadSpecContext(specInfo.dirPath);
			const tasks = loaded.taskSummary.tasks;
			const waves = computeTaskWaves(tasks, { includeOptional: parsed.includeOptional });
			emit(
				{
					ok: true,
					slug: loaded.slug,
					kind: loaded.kind,
					files: specInfo.files,
					taskSummary: specInfo.taskSummary,
					waves: waves.map(w => ({
						index: w.index,
						unsatisfiable: w.unsatisfiable ?? false,
						tasks: w.tasks.map(t => ({ id: t.numberLabel ?? String(t.lineIndex), title: t.title, optional: t.optional })),
					})),
				},
				`Spec "${loaded.slug}" (${loaded.kind}): ${specInfo.taskSummary.done}/${specInfo.taskSummary.total} tasks completed, ${waves.length} pending wave(s).`,
			);
			return TAROT_CLI_EXIT_CODES.OK;
		}

		if (subcommand === 'run') {
			const slug = rest[0];
			if (!slug) {
				return emitError(TAROT_CLI_EXIT_CODES.USAGE_ERROR, 'Usage: tarot spec run <slug> --trust [--task <id>]');
			}
			const specs = await specService.listSpecs(workspaceRoot);
			const specInfo = specs.find(s => s.slug === slug);
			if (!specInfo) {
				return emitError(TAROT_CLI_EXIT_CODES.USAGE_ERROR, `Spec "${slug}" not found under .tarot/specs/.`);
			}

			const subagentDecision = evaluateHeadlessCapability(permLoad.scopes, 'subagent', `spec:${slug}`);
			if (subagentDecision.effect !== 'allow') {
				return emitError(
					TAROT_CLI_EXIT_CODES.PERMISSION_DENIED,
					`Permission denied for spec execution (subagent): ${subagentDecision.reason ?? subagentDecision.effect}`,
					{ decision: subagentDecision },
				);
			}

			const loaded = await specService.loadSpecContext(specInfo.dirPath);
			if (loaded.taskSummary.total === 0) {
				return emitError(TAROT_CLI_EXIT_CODES.USAGE_ERROR, `Spec "${slug}" has no tasks in tasks.md yet.`);
			}
			const waves = computeTaskWaves(loaded.taskSummary.tasks, { includeOptional: parsed.includeOptional });
			const allPending = waves.flatMap(w => w.tasks);
			let selectedTasks = allPending;
			if (parsed.task) {
				const byNumber = allPending.filter(t => t.numberLabel === parsed.task);
				selectedTasks = byNumber.length > 0
					? byNumber
					: allPending.filter(t => String(t.lineIndex) === parsed.task);
			}

			if (selectedTasks.length === 0) {
				if (parsed.task) {
					return emitError(TAROT_CLI_EXIT_CODES.USAGE_ERROR, `Pending task "${parsed.task}" not found in Spec "${slug}".`);
				}
				emit({ ok: true, slug, executed: 0 }, `Spec "${slug}" has no pending tasks.`);
				return TAROT_CLI_EXIT_CODES.OK;
			}

			const fsWriteDecision = evaluateHeadlessCapability(permLoad.scopes, 'fs_write', workspaceRoot);
			const allowFsWrite = fsWriteDecision.effect === 'allow';
			if (parsed.dryRun) {
				emit(
					{
						ok: true,
						dryRun: true,
						slug,
						allowFsWrite,
						tasks: selectedTasks.map(t => ({ id: t.numberLabel ?? String(t.lineIndex), title: t.title })),
					},
					`[dry-run] Would execute ${selectedTasks.length} task(s) for Spec "${slug}".`,
				);
				return TAROT_CLI_EXIT_CODES.OK;
			}

			const pbtStack = await detectPbtStack(workspaceRoot);
			const stepRunner = deps.executeStep ?? defaultExecuteHeadlessStep;
			const stepCtx: HeadlessStepRuntimeContext = {
				scopes: permLoad.scopes,
				allowFsWrite,
				agent: parsed.agent,
				agentBin: parsed.agentBin,
				timeoutMs: parsed.timeoutMs,
			};
			const tasksFilePath = path.join(specInfo.dirPath, 'tasks.md');
			const tasksRelPath = path.relative(workspaceRoot, tasksFilePath).replace(/\\/g, '/');
			const tasksWriteDecision = evaluateHeadlessCapability(permLoad.scopes, 'fs_write', tasksRelPath);

			const executedIds: string[] = [];
			for (const task of selectedTasks) {
				const basePrompt = specService.buildTaskExecutionPrompt(loaded, task);
				const resolvedPrompt = wrapPromptWithPbtInstructions(basePrompt, task, pbtStack);
				const stepId = task.numberLabel ?? `line-${task.lineIndex}`;
				const res = await stepRunner(
					{
						runId: `spec-${slug}`,
						step: { id: stepId, type: 'step', agent: parsed.agent, prompt: resolvedPrompt },
						resolvedPrompt,
						modelId: parsed.model,
						effortLevel: parsed.effort,
						workspaceRoot,
					},
					stepCtx,
				);
				if (!res.ok) {
					return emitError(
						TAROT_CLI_EXIT_CODES.RUNTIME_ERROR,
						`Task ${stepId} ("${task.title}") failed: ${res.output}`,
						{ slug, failedTask: stepId, executed: executedIds },
					);
				}
				if (tasksWriteDecision.effect === 'allow') {
					await markTaskCompletedInFile(tasksFilePath, task.lineIndex);
				}
				executedIds.push(stepId);
			}

			emit(
				{ ok: true, slug, executed: executedIds, markedTasksFile: tasksWriteDecision.effect === 'allow' },
				`Spec "${slug}": completed ${executedIds.length} task(s) (${executedIds.join(', ')}).`,
			);
			return TAROT_CLI_EXIT_CODES.OK;
		}
	}

	return emitError(TAROT_CLI_EXIT_CODES.USAGE_ERROR, `Unknown command: ${parsed.positionals.join(' ')}. Run with --help for usage.`);
}
