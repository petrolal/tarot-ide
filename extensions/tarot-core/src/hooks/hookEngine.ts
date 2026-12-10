/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { sanitizeSlug } from '../common/ids';
import { getGlobalKiroDir, getWorkspaceKiroDir, isKiroInteropEnabled } from '../config/kiroInterop';
import { isTarotSafeModeActive } from '../permissions/safeMode';
import { HookRunContext, runHookCommand } from './hookRunner';
import { GitHookTrigger, HookConfirmConfig, HookConfirmOption, HookDefinition, HookTrigger, parseHookFile } from './hookTypes';

/**
 * Snapshot of a Git repository's state used by Git/PR automation hooks (`M6.26`).
 * Pure data structure — constructed by `TarotGitReviewService` and tested directly in unit tests.
 */
export interface GitEventSnapshot {
	readonly branch: string;
	readonly headSha: string;
	readonly upstream?: string;
	readonly upstreamSha?: string;
	readonly changedFiles: readonly string[];
	readonly stagedFiles: readonly string[];
	readonly prNumber?: number;
	readonly prBaseBranch?: string;
}

/**
 * Detects whether the remote tracking ref (`upstreamSha`) just advanced to match local `HEAD`,
 * indicating that a `git push` completed between `prev` and `next` (M6.26). Pure — unit-testable.
 */
export function detectGitPushTransition(prev: GitEventSnapshot | undefined, next: GitEventSnapshot): boolean {
	if (!prev || !next.headSha || !next.upstreamSha) {
		return false;
	}
	if (next.upstreamSha !== next.headSha) {
		return false;
	}
	return prev.upstreamSha !== next.upstreamSha;
}

/**
 * Selects enabled Git/PR hooks for `trigger`, matching an optional `matcher` regex against the
 * current branch, upstream ref, or any relevant changed/staged file path (M6.26). Pure.
 */
export function selectHooksForGitEvent(
	hooks: readonly HookDefinition[],
	trigger: GitHookTrigger,
	snapshot: GitEventSnapshot,
): HookDefinition[] {
	const files = trigger === 'on:pre-commit' && snapshot.stagedFiles.length > 0
		? snapshot.stagedFiles
		: snapshot.changedFiles;
	const candidates = [
		snapshot.branch,
		...(snapshot.upstream ? [snapshot.upstream] : []),
		...files,
	].filter(Boolean);

	return hooks.filter(hook => {
		if (!hook.enabled || hook.trigger !== trigger) {
			return false;
		}
		if (!hook.matcher) {
			return true;
		}
		try {
			const re = new RegExp(hook.matcher, 'i');
			return candidates.some(c => re.test(c));
		} catch {
			return false;
		}
	});
}

/**
 * Expands Git/PR template variables (`{{branch}}`, `{{remote}}`, `{{sha}}`, `{{files}}`,
 * `{{event}}`, `{{pr}}`) inside an `agent` hook prompt using functional replacers so `$`
 * sequences in branch names or file paths are never interpreted as regex replacement patterns.
 */
export function expandGitHookPrompt(
	prompt: string,
	trigger: GitHookTrigger,
	snapshot: GitEventSnapshot,
): string {
	const files = trigger === 'on:pre-commit' && snapshot.stagedFiles.length > 0
		? snapshot.stagedFiles
		: snapshot.changedFiles;
	const vars: Record<string, string> = {
		branch: snapshot.branch,
		remote: snapshot.upstream ?? '',
		sha: snapshot.headSha,
		files: files.join(', '),
		event: trigger,
		pr: snapshot.prNumber !== undefined ? String(snapshot.prNumber) : '',
	};
	return prompt.replace(/\{\{(branch|remote|sha|files|event|pr)\}\}/g, (_match, key: string) => vars[key] ?? '');
}

/** Maximum hook stdout length kept inline in context before offloading full output to `.tarot/hooks/output/` (M6.14). */
export const MAX_INLINE_HOOK_OUTPUT_CHARS = 3000;

/** Number of trailing characters included inline as a preview when hook stdout is offloaded to a log file (M6.14). */
export const HOOK_OUTPUT_TAIL_CHARS = 800;

export interface HookOutputFormatResult {
	readonly text: string;
	readonly savedFilePath?: string;
	readonly truncated: boolean;
}

/**
 * Persists hook stdout longer than `maxInlineChars` (default 3,000) into
 * `<cwd>/.tarot/hooks/output/<timestamp>-<slug>.log` and returns a compact summary with the file
 * reference and truncated tail so long command outputs do not overflow the agent's context window.
 */
export async function persistLongHookOutputIfNeeded(
	cwd: string,
	hookName: string,
	stdout: string,
	options?: {
		readonly maxInlineChars?: number;
		readonly tailChars?: number;
		readonly now?: () => number;
	},
): Promise<HookOutputFormatResult> {
	const maxInlineChars = options?.maxInlineChars ?? MAX_INLINE_HOOK_OUTPUT_CHARS;
	if (stdout.length <= maxInlineChars) {
		return { text: stdout, truncated: false };
	}

	const tailChars = Math.min(options?.tailChars ?? HOOK_OUTPUT_TAIL_CHARS, maxInlineChars);
	const tail = stdout.slice(-tailChars);
	const slug = sanitizeSlug(hookName) || 'hook';
	const stamp = new Date(options?.now ? options.now() : Date.now()).toISOString().replace(/[:.]/g, '-');
	const fileName = `${stamp}-${slug}.log`;
	const outputDir = path.resolve(cwd, '.tarot', 'hooks', 'output');
	const filePath = path.resolve(outputDir, fileName);
	const relPath = `.tarot/hooks/output/${fileName}`;

	// Path-traversal guard: ensure target file remains strictly inside `.tarot/hooks/output/`.
	if (filePath.startsWith(`${outputDir}${path.sep}`)) {
		try {
			await fs.mkdir(outputDir, { recursive: true });
			await fs.writeFile(filePath, stdout, 'utf8');
			return {
				text: [
					`[Hook output truncated: ${stdout.length} chars > ${maxInlineChars} limit. Full log saved to ${relPath}]`,
					`--- Tail (last ${tail.length} chars) ---`,
					tail,
				].join('\n'),
				savedFilePath: filePath,
				truncated: true,
			};
		} catch {
			// Fall back to in-memory truncation if workspace directory is read-only or non-existent.
		}
	}

	return {
		text: [
			`[Hook output truncated: ${stdout.length} chars > ${maxInlineChars} limit (could not save full log to ${relPath}).]`,
			`--- Tail (last ${tail.length} chars) ---`,
			tail,
		].join('\n'),
		truncated: true,
	};
}

export interface DiscoveredHookFile {
	readonly sourceFile: string;
	readonly scope: 'workspace' | 'global';
	readonly hooks: readonly HookDefinition[];
	readonly errors: readonly string[];
	readonly migrated: boolean;
}

/**
 * Selects the enabled hooks for a trigger, optionally filtering by `matcher` (a regex tested
 * against `matchInput`: the saved file's relative path for file triggers, the tool name for
 * `Pre`/`PostToolUse`). A hook with no `matcher` always matches. Pure — unit-testable.
 */
export function selectHooksForTrigger(hooks: readonly HookDefinition[], trigger: HookTrigger, matchInput?: string): HookDefinition[] {
	return hooks.filter(hook => {
		if (!hook.enabled || hook.trigger !== trigger) {
			return false;
		}
		if (!hook.matcher) {
			return true;
		}
		if (matchInput === undefined) {
			return false;
		}
		try {
			return new RegExp(hook.matcher, 'i').test(matchInput);
		} catch {
			return false;
		}
	});
}

export interface HookRunWarning {
	readonly hook: HookDefinition;
	readonly message: string;
}

export interface HookAgentAction {
	readonly hook: HookDefinition;
	readonly prompt: string;
}

/**
 * KI-23: Structured JSON stdout protocol optionally returned by `command` hooks
 * (`continue`, `stopReason`, `suppressOutput`, `systemMessage`, `additionalContext`,
 * plus Claude/Kiro `hookSpecificOutput.additionalContext` and `decision: "block"`).
 */
export interface StructuredHookStdout {
	readonly continue?: boolean;
	readonly stopReason?: string;
	readonly suppressOutput?: boolean;
	readonly systemMessage?: string;
	readonly additionalContext?: string;
}

const STRUCTURED_HOOK_KEYS = new Set([
	'continue',
	'stopReason',
	'suppressOutput',
	'systemMessage',
	'additionalContext',
	'decision',
	'hookSpecificOutput',
]);

/**
 * KI-23: Parses optional structured JSON stdout from a command hook.
 * Returns `undefined` for plain text or arbitrary non-hook JSON objects so normal script
 * output continues to be passed through verbatim. Pure — unit-testable.
 */
export function parseStructuredHookStdout(stdout: string): StructuredHookStdout | undefined {
	const trimmed = stdout.trim();
	if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
		return undefined;
	}
	let raw: unknown;
	try {
		raw = JSON.parse(trimmed);
	} catch {
		return undefined;
	}
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return undefined;
	}
	const obj = raw as Record<string, unknown>;
	const hasKnownKey = Object.keys(obj).some(k => STRUCTURED_HOOK_KEYS.has(k));
	if (!hasKnownKey) {
		return undefined;
	}

	const decisionStr = typeof obj.decision === 'string' ? obj.decision.trim().toLowerCase() : undefined;
	const continueVal = typeof obj.continue === 'boolean'
		? obj.continue
		: (decisionStr === 'block' || decisionStr === 'deny' ? false : undefined);
	const stopReason = typeof obj.stopReason === 'string' && obj.stopReason.trim()
		? obj.stopReason.trim()
		: (typeof obj.reason === 'string' && obj.reason.trim() ? obj.reason.trim() : undefined);
	const suppressOutput = typeof obj.suppressOutput === 'boolean' ? obj.suppressOutput : undefined;
	const systemMessage = typeof obj.systemMessage === 'string' && obj.systemMessage.trim()
		? obj.systemMessage.trim()
		: undefined;

	const specific = obj.hookSpecificOutput && typeof obj.hookSpecificOutput === 'object' && !Array.isArray(obj.hookSpecificOutput)
		? (obj.hookSpecificOutput as Record<string, unknown>)
		: undefined;
	const additionalContextRaw = typeof obj.additionalContext === 'string'
		? obj.additionalContext
		: (typeof specific?.additionalContext === 'string' ? specific.additionalContext : undefined);
	const additionalContext = additionalContextRaw?.trim() ? additionalContextRaw.trim() : undefined;

	return {
		continue: continueVal,
		stopReason,
		suppressOutput,
		systemMessage,
		additionalContext,
	};
}

export interface HookRunSummary {
	readonly blocked: boolean;
	readonly blockedBy?: HookDefinition;
	readonly blockReason?: string;
	/** Command stdout (and, for `PromptSubmit`, inline `agent`-action prompts) to fold into the turn's context. */
	readonly contextAppend: readonly string[];
	/** `agent`-action hooks to dispatch as their own prompt (every trigger except `PromptSubmit`). */
	readonly agentActions: readonly HookAgentAction[];
	readonly warnings: readonly HookRunWarning[];
	/** KI-23: Optional user-facing messages emitted via structured JSON `systemMessage`. */
	readonly systemMessages?: readonly string[];
}

const EMPTY_SUMMARY: HookRunSummary = { blocked: false, contextAppend: [], agentActions: [], warnings: [] };

export type ResolvedHookConfirmResult =
	| { readonly skip: true; readonly warning?: string }
	| { readonly skip: false; readonly confirm: HookConfirmConfig; readonly warning?: string };

/**
 * M7.8 — Resolves `hook.action.confirm` including optional `confirmCommand` whose stdout JSON
 * (`{"skip": true}` or dynamic `{ question, options }`) overrides the static confirmation prompt.
 * Pure against an injected `runCommand` so it is unit-testable without VS Code UI.
 */
export async function resolveHookConfirmConfig(
	hook: HookDefinition,
	context: HookRunContext,
	runCommand: typeof runHookCommand = runHookCommand,
): Promise<ResolvedHookConfirmResult> {
	const staticConfirm = hook.action.confirm;
	if (!staticConfirm) {
		return { skip: true };
	}
	if (!staticConfirm.confirmCommand) {
		return { skip: false, confirm: staticConfirm };
	}

	const outcome = await runCommand(staticConfirm.confirmCommand, context, hook.timeout);
	if (outcome.kind === 'block') {
		return { skip: true, warning: outcome.stderr || `confirmCommand for hook "${hook.name}" blocked execution.` };
	}
	if (outcome.kind === 'timeout') {
		return { skip: false, confirm: staticConfirm, warning: `confirmCommand for hook "${hook.name}" timed out after ${hook.timeout}s.` };
	}
	if (outcome.kind === 'warn') {
		return { skip: false, confirm: staticConfirm, warning: outcome.stderr || `confirmCommand for hook "${hook.name}" exited with code ${outcome.exitCode}.` };
	}
	if (!outcome.stdout.trim()) {
		return { skip: false, confirm: staticConfirm };
	}

	try {
		const parsed = JSON.parse(outcome.stdout) as Record<string, unknown>;
		if (parsed && typeof parsed === 'object') {
			if (parsed.skip === true) {
				return { skip: true };
			}
			const question = typeof parsed.question === 'string' && parsed.question.trim().length > 0
				? parsed.question.trim()
				: staticConfirm.question;
			let options: readonly HookConfirmOption[] = staticConfirm.options;
			if (Array.isArray(parsed.options)) {
				const dynamicOptions: HookConfirmOption[] = [];
				for (const item of parsed.options) {
					if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).label === 'string') {
						const rec = item as Record<string, unknown>;
						const label = String(rec.label).trim();
						if (label) {
							const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `opt-${dynamicOptions.length + 1}`;
							dynamicOptions.push({
								id,
								label,
								run: typeof rec.run === 'string' && rec.run.trim() ? rec.run.trim() : undefined,
							});
						}
					}
				}
				if (dynamicOptions.length > 0) {
					options = dynamicOptions;
				}
			}
			return { skip: false, confirm: { question, options, confirmCommand: staticConfirm.confirmCommand } };
		}
	} catch {
		return { skip: false, confirm: staticConfirm, warning: `confirmCommand for hook "${hook.name}" returned non-JSON stdout; falling back to static confirm.` };
	}
	return { skip: false, confirm: staticConfirm };
}

/**
 * Runs every enabled, matching hook for `trigger` in a serial queue (per `AGENTS.md` §2d hook
 * safety rules), honoring the `exit 0`/`exit 2`/other exit-code contract. Never called when the
 * workspace is untrusted — callers must gate on `vscode.workspace.isTrusted` themselves, since
 * this module stays free of the `vscode` import to remain unit-testable.
 */
export async function runHooksForTrigger(
	hooks: readonly HookDefinition[],
	trigger: HookTrigger,
	context: Omit<HookRunContext, 'hook_event_name'>,
	options?: {
		readonly matchInput?: string;
		/** `PromptSubmit` appends `agent`-action prompts inline instead of queuing them as separate turns. */
		readonly inlineAgentPrompts?: boolean;
		readonly runCommand?: typeof runHookCommand;
		/** Override the 3,000-char inline stdout threshold before offloading to `.tarot/hooks/output/`. */
		readonly maxInlineOutputChars?: number;
	},
): Promise<HookRunSummary> {
	if (isTarotSafeModeActive()) {
		return EMPTY_SUMMARY;
	}
	const selected = selectHooksForTrigger(hooks, trigger, options?.matchInput);
	if (selected.length === 0) {
		return EMPTY_SUMMARY;
	}

	const runCommand = options?.runCommand ?? runHookCommand;
	const contextAppend: string[] = [];
	const agentActions: HookAgentAction[] = [];
	const warnings: HookRunWarning[] = [];
	const systemMessages: string[] = [];

	for (const hook of selected) {
		if (hook.action.type === 'agent') {
			const prompt = hook.action.prompt ?? '';
			if (options?.inlineAgentPrompts) {
				if (prompt) {
					contextAppend.push(`[Hook: ${hook.name}]\n${prompt}`);
				}
			} else {
				agentActions.push({ hook, prompt });
			}
			continue;
		}

		if (!hook.action.command) {
			continue;
		}
		const outcome = await runCommand(hook.action.command, { ...context, hook_event_name: trigger }, hook.timeout);
		if (outcome.kind === 'block') {
			return {
				blocked: true,
				blockedBy: hook,
				blockReason: outcome.stderr || `Hook "${hook.name}" denied this action (exit 2).`,
				contextAppend,
				agentActions,
				warnings,
				...(systemMessages.length > 0 ? { systemMessages } : {}),
			};
		}
		if (outcome.kind === 'ok' && outcome.stdout) {
			const structured = parseStructuredHookStdout(outcome.stdout);
			if (structured) {
				if (structured.systemMessage) {
					systemMessages.push(structured.systemMessage);
				}
				if (structured.continue === false) {
					return {
						blocked: true,
						blockedBy: hook,
						blockReason: structured.stopReason || structured.systemMessage || `Hook "${hook.name}" denied this action (continue: false).`,
						contextAppend,
						agentActions,
						warnings,
						...(systemMessages.length > 0 ? { systemMessages } : {}),
					};
				}
				if (structured.additionalContext && !structured.suppressOutput) {
					const formatted = await persistLongHookOutputIfNeeded(context.cwd, hook.name, structured.additionalContext, {
						maxInlineChars: options?.maxInlineOutputChars,
					});
					contextAppend.push(`[Hook: ${hook.name}]\n${formatted.text}`);
				}
			} else {
				const formatted = await persistLongHookOutputIfNeeded(context.cwd, hook.name, outcome.stdout, {
					maxInlineChars: options?.maxInlineOutputChars,
				});
				contextAppend.push(`[Hook: ${hook.name}]\n${formatted.text}`);
			}
		} else if (outcome.kind === 'warn') {
			warnings.push({ hook, message: outcome.stderr || `Hook "${hook.name}" exited with code ${outcome.exitCode}.` });
		} else if (outcome.kind === 'timeout') {
			warnings.push({ hook, message: `Hook "${hook.name}" timed out after ${hook.timeout}s.` });
		}
	}

	return {
		blocked: false,
		contextAppend,
		agentActions,
		warnings,
		...(systemMessages.length > 0 ? { systemMessages } : {}),
	};
}

/**
 * Executes Git/PR automation hooks (`on:pre-commit`, `on:push`, `on:pull_request`) in a serial
 * queue (M6.26). Enforces BOTH `trusted === true` and `isGitRepo === true` as defense in depth
 * (AGENTS.md §2d, TD-16) — never fires in untrusted workspaces or non-Git directories.
 */
export async function runGitEventHooks(
	hooks: readonly HookDefinition[],
	trigger: GitHookTrigger,
	cwd: string,
	snapshot: GitEventSnapshot,
	options: {
		readonly trusted: boolean;
		readonly isGitRepo: boolean;
		readonly runCommand?: typeof runHookCommand;
		readonly maxInlineOutputChars?: number;
	},
): Promise<HookRunSummary> {
	if (isTarotSafeModeActive() || !options.trusted || !options.isGitRepo) {
		return EMPTY_SUMMARY;
	}
	const selected = selectHooksForGitEvent(hooks, trigger, snapshot);
	if (selected.length === 0) {
		return EMPTY_SUMMARY;
	}

	const runCommand = options.runCommand ?? runHookCommand;
	const relevantFiles = trigger === 'on:pre-commit' && snapshot.stagedFiles.length > 0
		? snapshot.stagedFiles
		: snapshot.changedFiles;
	const runContext: HookRunContext = {
		hook_event_name: trigger,
		cwd,
		git_branch: snapshot.branch,
		git_remote: snapshot.upstream,
		git_head_sha: snapshot.headSha,
		git_changed_files: relevantFiles,
		pr_number: snapshot.prNumber,
		pr_base_branch: snapshot.prBaseBranch,
	};

	const contextAppend: string[] = [];
	const agentActions: HookAgentAction[] = [];
	const warnings: HookRunWarning[] = [];
	const systemMessages: string[] = [];

	for (const hook of selected) {
		if (hook.action.type === 'agent') {
			const prompt = hook.action.prompt ?? '';
			agentActions.push({ hook, prompt: expandGitHookPrompt(prompt, trigger, snapshot) });
			continue;
		}
		if (!hook.action.command) {
			continue;
		}
		const outcome = await runCommand(hook.action.command, runContext, hook.timeout);
		if (outcome.kind === 'block') {
			return {
				blocked: true,
				blockedBy: hook,
				blockReason: outcome.stderr || `Hook "${hook.name}" denied this action (exit 2).`,
				contextAppend,
				agentActions,
				warnings,
				...(systemMessages.length > 0 ? { systemMessages } : {}),
			};
		}
		if (outcome.kind === 'ok' && outcome.stdout) {
			const structured = parseStructuredHookStdout(outcome.stdout);
			if (structured) {
				if (structured.systemMessage) {
					systemMessages.push(structured.systemMessage);
				}
				if (structured.continue === false) {
					return {
						blocked: true,
						blockedBy: hook,
						blockReason: structured.stopReason || structured.systemMessage || `Hook "${hook.name}" denied this action (continue: false).`,
						contextAppend,
						agentActions,
						warnings,
						...(systemMessages.length > 0 ? { systemMessages } : {}),
					};
				}
				if (structured.additionalContext && !structured.suppressOutput) {
					const formatted = await persistLongHookOutputIfNeeded(cwd, hook.name, structured.additionalContext, {
						maxInlineChars: options.maxInlineOutputChars,
					});
					contextAppend.push(`[Hook: ${hook.name}]\n${formatted.text}`);
				}
			} else {
				const formatted = await persistLongHookOutputIfNeeded(cwd, hook.name, outcome.stdout, {
					maxInlineChars: options.maxInlineOutputChars,
				});
				contextAppend.push(`[Hook: ${hook.name}]\n${formatted.text}`);
			}
		} else if (outcome.kind === 'warn') {
			warnings.push({ hook, message: outcome.stderr || `Hook "${hook.name}" exited with code ${outcome.exitCode}.` });
		} else if (outcome.kind === 'timeout') {
			warnings.push({ hook, message: `Hook "${hook.name}" timed out after ${hook.timeout}s.` });
		}
	}

	return {
		blocked: false,
		contextAppend,
		agentActions,
		warnings,
		...(systemMessages.length > 0 ? { systemMessages } : {}),
	};
}

/**
 * Debounces and serializes asynchronous hook executions per key (e.g. `PostFileSave:<path>`),
 * so rapid consecutive file saves coalesce into a single run and never launch two instances of
 * the same hook queue concurrently. Pure — unit-testable without `vscode`.
 */
export class KeyedHookQueue {
	private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
	private readonly inFlight = new Set<string>();
	private readonly pendingAfterRun = new Map<string, () => Promise<void>>();
	private disposed = false;

	constructor(private readonly debounceMs = 250) { }

	enqueue(key: string, task: () => Promise<void>): void {
		if (this.disposed) {
			return;
		}
		const existingTimer = this.timers.get(key);
		if (existingTimer) {
			clearTimeout(existingTimer);
		}
		const timer = setTimeout(() => {
			this.timers.delete(key);
			void this.dispatch(key, task);
		}, this.debounceMs);
		this.timers.set(key, timer);
	}

	private async dispatch(key: string, task: () => Promise<void>): Promise<void> {
		if (this.disposed) {
			return;
		}
		if (this.inFlight.has(key)) {
			// Coalesce any number of saves while running into at most one trailing run.
			this.pendingAfterRun.set(key, task);
			return;
		}
		this.inFlight.add(key);
		try {
			await task();
		} finally {
			this.inFlight.delete(key);
			const next = this.pendingAfterRun.get(key);
			if (next && !this.disposed) {
				this.pendingAfterRun.delete(key);
				void this.dispatch(key, next);
			}
		}
	}

	dispose(): void {
		this.disposed = true;
		for (const timer of this.timers.values()) {
			clearTimeout(timer);
		}
		this.timers.clear();
		this.pendingAfterRun.clear();
	}
}

export class TarotHookEngine {
	/** Last reported error signature per hook file, so broken JSON is surfaced once per change. */
	private readonly lastReportedErrors = new Map<string, string>();

	constructor(
		private readonly onLoadErrors?: (filePath: string, errors: readonly string[]) => void,
	) { }

	getGlobalHooksDir(): string {
		return path.join(os.homedir(), '.tarot', 'hooks');
	}

	getGlobalKiroHooksDir(): string {
		return path.join(getGlobalKiroDir(), 'hooks');
	}

	getWorkspaceHooksDir(workspaceRoot: string): string {
		return path.join(workspaceRoot, '.tarot', 'hooks');
	}

	getWorkspaceKiroHooksDir(workspaceRoot: string): string {
		return path.join(getWorkspaceKiroDir(workspaceRoot), 'hooks');
	}

	private filterShadowedKiroHookFiles(
		tarotFiles: readonly DiscoveredHookFile[],
		kiroFiles: readonly DiscoveredHookFile[],
	): DiscoveredHookFile[] {
		const tarotHookNames = new Set(
			tarotFiles.flatMap(f => f.hooks.map(h => h.name.toLowerCase())),
		);
		return kiroFiles.map(file => ({
			...file,
			hooks: file.hooks.filter(h => !tarotHookNames.has(h.name.toLowerCase())),
		}));
	}

	/**
	 * `trusted` is mandatory (TD-16, AGENTS.md §2d): every call site must explicitly state its
	 * Workspace Trust decision instead of relying only on the caller remembering to pass
	 * `undefined` for `workspaceRoot` — this is checked again here even if a caller mistakenly
	 * passes a real root while `trusted` is `false`, as defense in depth.
	 */
	async discoverFiles(
		workspaceRoot: string | undefined,
		trusted: boolean,
		options?: { readonly includeKiro?: boolean },
	): Promise<DiscoveredHookFile[]> {
		if (isTarotSafeModeActive()) {
			return [];
		}
		const includeKiro = options?.includeKiro ?? isKiroInteropEnabled();
		const [tarotGlobal, kiroGlobal, tarotWorkspace, kiroWorkspace] = await Promise.all([
			this.readHooksDirectory(this.getGlobalHooksDir(), 'global'),
			includeKiro ? this.readHooksDirectory(this.getGlobalKiroHooksDir(), 'global') : Promise.resolve<DiscoveredHookFile[]>([]),
			workspaceRoot && trusted
				? this.readHooksDirectory(this.getWorkspaceHooksDir(workspaceRoot), 'workspace')
				: Promise.resolve<DiscoveredHookFile[]>([]),
			workspaceRoot && trusted && includeKiro
				? this.readHooksDirectory(this.getWorkspaceKiroHooksDir(workspaceRoot), 'workspace')
				: Promise.resolve<DiscoveredHookFile[]>([]),
		]);
		const files = [
			...tarotGlobal,
			...this.filterShadowedKiroHookFiles(tarotGlobal, kiroGlobal),
			...tarotWorkspace,
			...this.filterShadowedKiroHookFiles(tarotWorkspace, kiroWorkspace),
		];
		this.reportFileErrors(files);
		return files;
	}

	private reportFileErrors(files: readonly DiscoveredHookFile[]): void {
		if (!this.onLoadErrors) {
			return;
		}
		const seenPaths = new Set<string>();
		for (const file of files) {
			seenPaths.add(file.sourceFile);
			if (file.errors.length === 0) {
				this.lastReportedErrors.delete(file.sourceFile);
				continue;
			}
			const key = file.errors.join('\n');
			if (this.lastReportedErrors.get(file.sourceFile) === key) {
				continue;
			}
			this.lastReportedErrors.set(file.sourceFile, key);
			this.onLoadErrors(file.sourceFile, file.errors);
		}
		for (const tracked of [...this.lastReportedErrors.keys()]) {
			if (!seenPaths.has(tracked)) {
				this.lastReportedErrors.delete(tracked);
			}
		}
	}

	async discover(
		workspaceRoot: string | undefined,
		trusted: boolean,
		options?: { readonly includeKiro?: boolean },
	): Promise<HookDefinition[]> {
		const files = await this.discoverFiles(workspaceRoot, trusted, options);
		return files.flatMap(f => f.hooks);
	}

	private async readHooksDirectory(dirPath: string, scope: 'workspace' | 'global'): Promise<DiscoveredHookFile[]> {
		try {
			const entries = await fs.readdir(dirPath, { withFileTypes: true });
			const hookFiles = entries
				.filter(e => e.isFile() && (e.name.endsWith('.json') || e.name.endsWith('.kiro.hook')))
				.sort((a, b) => a.name.localeCompare(b.name));

			return await Promise.all(hookFiles.map(async (entry): Promise<DiscoveredHookFile> => {
				const fullPath = path.join(dirPath, entry.name);
				try {
					const raw = JSON.parse(await fs.readFile(fullPath, 'utf8'));
					const parsed = parseHookFile(raw, fullPath, scope);
					return { sourceFile: fullPath, scope, hooks: parsed.hooks, errors: parsed.errors, migrated: parsed.migrated };
				} catch (err) {
					return { sourceFile: fullPath, scope, hooks: [], errors: [err instanceof Error ? err.message : String(err)], migrated: false };
				}
			}));
		} catch {
			return [];
		}
	}

	/** Flips a single hook's `enabled` flag in its source file. Caller must confirm the write first. */
	async setHookEnabled(sourceFile: string, hookName: string, enabled: boolean): Promise<boolean> {
		try {
			const raw = JSON.parse(await fs.readFile(sourceFile, 'utf8'));
			if (!raw || typeof raw !== 'object' || !Array.isArray(raw.hooks)) {
				return false;
			}
			let found = false;
			for (const hook of raw.hooks) {
				if (hook && typeof hook === 'object' && hook.name === hookName) {
					hook.enabled = enabled;
					found = true;
				}
			}
			if (!found) {
				return false;
			}
			await fs.writeFile(sourceFile, JSON.stringify(raw, null, 2) + '\n', 'utf8');
			return true;
		} catch {
			return false;
		}
	}
}
