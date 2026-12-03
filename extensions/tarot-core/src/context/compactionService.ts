/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { AgentSession, AttachedContext, SessionMessage, TurnToolCallTelemetry, TurnUsageTelemetry } from '../agents/types';

export interface ContextMeterSnapshot {
	readonly usedTokens: number;
	readonly windowTokens: number;
	readonly percent: number;
	readonly isRealTokens: boolean;
}

export interface CompactionOptions {
	readonly excludeMessages?: number;
	readonly postCompactionContext?: string;
	/** Optional explicit user directive for Guided Compaction (`/compact <guidance>`, M6.13). */
	readonly guidance?: string;
	/** What triggered this compaction (`auto-threshold`, `auto-idle`, or `manual`, M6.30). */
	readonly trigger?: 'auto-threshold' | 'auto-idle' | 'manual';
}

export interface AutoSummarizeDecision {
	readonly shouldTrigger: boolean;
	readonly reason?: 'auto-threshold' | 'auto-idle';
	readonly meterPercent: number;
}

/**
 * Evaluates whether a session should be automatically summarized before the next turn
 * (M6.30): triggers when context usage reaches `autoThreshold` OR when the session has been
 * idle for at least `idleMinutes` with enough earlier messages to summarize. Pure — unit-testable.
 */
export function shouldAutoSummarizeSession(params: {
	readonly enabled: boolean;
	readonly messages: readonly Pick<SessionMessage, 'content' | 'thought' | 'totalTokens' | 'timestamp' | 'compactionSummary'>[];
	readonly attachments: readonly Pick<AttachedContext, 'content' | 'selection'>[];
	readonly autoThreshold: number;
	readonly excludeMessages: number;
	readonly idleMinutes: number;
	readonly nowMs?: number;
	readonly windowTokens?: number;
}): AutoSummarizeDecision {
	const meter = computeContextMeter(params.messages, params.attachments, { windowTokens: params.windowTokens });
	const keepCount = Math.max(1, params.excludeMessages);
	if (!params.enabled || params.messages.length <= keepCount + 1) {
		return { shouldTrigger: false, meterPercent: meter.percent };
	}

	if (meter.percent / 100 >= params.autoThreshold) {
		return { shouldTrigger: true, reason: 'auto-threshold', meterPercent: meter.percent };
	}

	if (params.idleMinutes > 0) {
		const lastMsg = params.messages[params.messages.length - 1];
		const lastTs = lastMsg?.timestamp ? Date.parse(lastMsg.timestamp) : NaN;
		const summaryMsg = params.messages[0]?.compactionSummary ? params.messages[0] : undefined;
		const summaryTs = summaryMsg?.timestamp ? Date.parse(summaryMsg.timestamp) : NaN;
		const alreadyCompactedSinceLastMsg = Number.isFinite(summaryTs) && Number.isFinite(lastTs) && summaryTs >= lastTs;
		const nowMs = params.nowMs ?? Date.now();
		if (Number.isFinite(lastTs) && !alreadyCompactedSinceLastMsg && (nowMs - lastTs) >= params.idleMinutes * 60_000) {
			return { shouldTrigger: true, reason: 'auto-idle', meterPercent: meter.percent };
		}
	}

	return { shouldTrigger: false, meterPercent: meter.percent };
}

export interface CompactionResult {
	readonly compacted: boolean;
	readonly messages: SessionMessage[];
	readonly removedCount: number;
	readonly droppedSteering: readonly string[];
	readonly guidedFocus?: string;
	readonly preservedItems: readonly string[];
	readonly condensedSummary: string;
}

const GUIDANCE_STOPWORDS = new Set([
	'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'about', 'keep', 'preserve',
	'que', 'com', 'para', 'por', 'das', 'dos', 'uma', 'uns', 'umas', 'como', 'mais', 'sobre', 'preserve', 'manter', 'mantenha',
]);

function extractGuidanceKeywords(guidance: string): string[] {
	return [...new Set(
		guidance
			.toLowerCase()
			.normalize('NFD')
			.replace(/[\u0300-\u036f]/g, '')
			.split(/[^a-z0-9_-]+/)
			.filter(tok => tok.length >= 3 && !GUIDANCE_STOPWORDS.has(tok)),
	)];
}

function collectGuidedExcerpts(messages: readonly SessionMessage[], guidance: string, maxExcerpts = 6): string[] {
	const keywords = extractGuidanceKeywords(guidance);
	if (keywords.length === 0) {
		return [];
	}
	const scored: Array<{ text: string; score: number; idx: number }> = [];
	const seen = new Set<string>();
	let idx = 0;
	for (const msg of messages) {
		const lines = msg.content.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
		for (const line of lines) {
			const norm = line.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
			let hits = 0;
			for (const kw of keywords) {
				if (norm.includes(kw)) {
					hits++;
				}
			}
			if (hits > 0) {
				const snippet = line.replace(/\s+/g, ' ').slice(0, 320);
				if (!seen.has(snippet)) {
					seen.add(snippet);
					scored.push({ text: `[${msg.role}] ${snippet}`, score: hits, idx: idx++ });
				}
			}
		}
	}
	return scored
		.sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
		.slice(0, maxExcerpts)
		.map(item => item.text);
}

const DEFAULT_WINDOW_TOKENS = 200_000;

export function estimateTokens(text: string): number {
	return Math.ceil(text.length / 4);
}

/**
 * Computes the real context meter (MIGRATION_PLAN.md M3.8c): anchors on the latest real
 * `totalTokens` reported by the local agent CLI and adds calibrated token estimates for any
 * messages or attachments added after that turn. Pure — unit-testable.
 */
export function computeContextMeter(
	messages: readonly Pick<SessionMessage, 'content' | 'thought' | 'totalTokens'>[],
	attachments: readonly Pick<AttachedContext, 'content' | 'selection'>[],
	options?: { readonly windowTokens?: number },
): ContextMeterSnapshot {
	const windowTokens = Math.max(8_000, options?.windowTokens ?? DEFAULT_WINDOW_TOKENS);

	let lastRealIdx = -1;
	let baseTokens = 0;
	for (let i = messages.length - 1; i >= 0; i--) {
		const t = messages[i].totalTokens;
		if (typeof t === 'number' && t > 0) {
			lastRealIdx = i;
			baseTokens = t;
			break;
		}
	}

	let deltaTokens = 0;
	for (let i = lastRealIdx + 1; i < messages.length; i++) {
		deltaTokens += estimateTokens(messages[i].content);
		if (messages[i].thought) {
			deltaTokens += estimateTokens(messages[i].thought!);
		}
	}
	for (const att of attachments) {
		deltaTokens += estimateTokens(att.content ?? '') + estimateTokens(att.selection ?? '') + 30;
	}

	const usedTokens = baseTokens + deltaTokens;
	const percent = Math.min(100, Math.round((usedTokens / windowTokens) * 100));
	return {
		usedTokens,
		windowTokens,
		percent,
		isRealTokens: lastRealIdx !== -1,
	};
}

/**
 * Compacts older conversation turns into a structured summary while keeping the last
 * `excludeMessages` literal messages (MIGRATION_PLAN.md M3.8c). Preserves user intent,
 * task progress, modified files, decisions/constraints, next steps, and lists dropped
 * steering/skills so the agent knows what to reload. Compresses tool logs and thoughts.
 */
export function compactConversationMessages(
	messages: readonly SessionMessage[],
	options?: CompactionOptions,
): CompactionResult {
	const keepCount = Math.max(1, options?.excludeMessages ?? 4);
	if (messages.length <= keepCount + 1) {
		return {
			compacted: false,
			messages: [...messages],
			removedCount: 0,
			droppedSteering: [],
			preservedItems: [],
			condensedSummary: '',
		};
	}

	const toCompact = messages.slice(0, messages.length - keepCount);
	const tail = messages.slice(messages.length - keepCount);

	const firstUser = toCompact.find(m => m.role === 'user');
	const lastUser = [...toCompact].reverse().find(m => m.role === 'user');
	const latestTaskProgress = [...toCompact].reverse().find(m => m.taskProgress)?.taskProgress;

	const modifiedFiles = new Set<string>();
	const decisions: string[] = [];
	const droppedSteering = new Set<string>();
	let compressedToolCalls = 0;

	for (const msg of toCompact) {
		if (msg.fileWriteGate) {
			for (const f of msg.fileWriteGate.files) {
				modifiedFiles.add(f);
			}
		}
		if (msg.attachments) {
			for (const att of msg.attachments) {
				if (att.kind === 'file' && att.label) {
					modifiedFiles.add(att.label);
				}
			}
		}
		if (msg.tools) {
			compressedToolCalls += msg.tools.length;
		}
		if (msg.approvalGate?.approved) {
			decisions.push(`Approved spec gate: ${msg.approvalGate.specSlug} → ${msg.approvalGate.targetPhase}`);
		}
		if (msg.appliedSteering) {
			for (const s of msg.appliedSteering) {
				droppedSteering.add(s);
			}
		}
	}

	const guidedFocus = options?.guidance?.trim() || undefined;
	const guidedExcerpts = guidedFocus ? collectGuidedExcerpts(toCompact, guidedFocus) : [];

	const summaryLines: string[] = [
		'## [Compacted Session Summary]',
		`- **Compressed**: ${toCompact.length} earlier message(s) and ${compressedToolCalls} tool call(s).`,
	];

	const preservedItems: string[] = [];

	if (guidedFocus) {
		summaryLines.push('', '### Guided Focus', `- **Directive**: ${guidedFocus}`);
		if (guidedExcerpts.length > 0) {
			for (const excerpt of guidedExcerpts) {
				summaryLines.push(`- ${excerpt}`);
			}
		} else {
			summaryLines.push('- *(No direct earlier line matches; directive pinned for upcoming turns.)*');
		}
		summaryLines.push('');
		preservedItems.push(`Guided Focus ("${guidedFocus}"${guidedExcerpts.length > 0 ? `, ${guidedExcerpts.length} matched excerpt(s)` : ''})`);
	}

	if (firstUser) {
		summaryLines.push(`- **Original Intent**: ${firstUser.content.replace(/\s+/g, ' ').trim().slice(0, 300)}`);
		preservedItems.push('Original user intent');
	}
	if (latestTaskProgress) {
		const remaining = latestTaskProgress.items.filter(i => !i.completed).map(i => i.label).slice(0, 5);
		summaryLines.push(`- **Task Status**: ${latestTaskProgress.title} (${latestTaskProgress.done}/${latestTaskProgress.total} completed)${remaining.length > 0 ? ` · Pending: ${remaining.join('; ')}` : ''}`);
		preservedItems.push(`Task progress (${latestTaskProgress.done}/${latestTaskProgress.total})`);
	}
	if (modifiedFiles.size > 0) {
		summaryLines.push(`- **Files Touched / Referenced**: ${[...modifiedFiles].slice(0, 20).join(', ')}`);
		preservedItems.push(`${modifiedFiles.size} touched/referenced file(s)`);
	}
	if (decisions.length > 0) {
		summaryLines.push(`- **Decisions & Constraints**: ${decisions.join('; ')}`);
		preservedItems.push(`${decisions.length} decision(s)`);
	}
	if (lastUser && lastUser !== firstUser) {
		summaryLines.push(`- **Latest Compacted Direction / Next Steps**: ${lastUser.content.replace(/\s+/g, ' ').trim().slice(0, 300)}`);
	}
	if (droppedSteering.size > 0) {
		summaryLines.push(`- **Dropped Steering / Skills (reload if needed)**: ${[...droppedSteering].join(', ')}`);
	}
	if (options?.postCompactionContext?.trim()) {
		summaryLines.push('', '### PostCompaction Hook Context', options.postCompactionContext.trim());
	}

	preservedItems.push(`Last ${tail.length} literal message(s)`);
	const condensedSummary = `${toCompact.length} earlier message(s), ${compressedToolCalls} tool call(s)`
		+ (droppedSteering.size > 0 ? `, ${droppedSteering.size} steering/skill ref(s) noted for reload` : '');

	summaryLines.push(
		'',
		'### Compaction Transparency (Preserved vs. Condensed)',
		`- **Preserved**: ${preservedItems.join(' · ')}`,
		`- **Condensed**: ${condensedSummary}`,
	);

	const summaryMessage: SessionMessage = {
		id: `compacted-${Date.now()}`,
		role: 'system',
		mode: tail[tail.length - 1]?.mode ?? 'vibe',
		content: summaryLines.join('\n'),
		compactionSummary: {
			trigger: options?.trigger ?? 'manual',
			removedCount: toCompact.length,
			preservedItems,
			condensedSummary,
			guidedFocus,
		},
		timestamp: new Date().toISOString(),
	};

	return {
		compacted: true,
		messages: [summaryMessage, ...tail],
		removedCount: toCompact.length,
		droppedSteering: [...droppedSteering],
		guidedFocus,
		preservedItems,
		condensedSummary,
	};
}

/**
 * Forks conversation history up to `upToMessageId` without carrying file-checkpoint artifacts
 * (forking never modifies workspace files). Pure — unit-testable.
 */
export function forkSessionMessages(messages: readonly SessionMessage[], upToMessageId: string): SessionMessage[] {
	const idx = messages.findIndex(m => m.id === upToMessageId);
	const slice = idx === -1 ? [...messages] : messages.slice(0, idx + 1);
	return slice.map(m => ({
		...m,
		checkpointId: undefined,
		fileWriteGate: undefined,
	}));
}

/** Exports a session to human-readable Markdown (`.md`). Pure — unit-testable. */
export function formatSessionExportMarkdown(session: AgentSession): string {
	const lines: string[] = [
		`# ${session.title}`,
		'',
		`- **Session ID**: \`${session.id}\``,
		`- **Agent**: \`${session.activeAgentId}\``,
		`- **Mode**: \`${session.mode}\` · **Autonomy**: \`${session.autonomy}\``,
		`- **Created**: ${session.createdAt}`,
		'',
		'---',
		'',
	];
	for (const msg of session.messages) {
		const heading = msg.role === 'user'
			? '## User'
			: msg.role === 'assistant'
				? `## Assistant (${msg.agentId ?? session.activeAgentId})`
				: '## System';
		lines.push(heading, '', msg.content, '');
		if (msg.tools && msg.tools.length > 0) {
			lines.push(`> Tools: ${msg.tools.join(', ')}`, '');
		}
	}
	return lines.join('\n');
}

/** Exports a session as `{ sessionJson, messagesJsonl }` for structured archive export. */
export function formatSessionExportBundle(session: AgentSession): { sessionJson: string; messagesJsonl: string } {
	const { messages, ...meta } = session;
	return {
		sessionJson: JSON.stringify({ ...meta, messageCount: messages.length }, null, 2) + '\n',
		messagesJsonl: messages.map(m => JSON.stringify(m)).join('\n') + (messages.length > 0 ? '\n' : ''),
	};
}

// --- M6.23 — Local Session Telemetry: per-turn usage normalization & cost estimation --------

/** Raw shape of Claude Code CLI's `--output-format stream-json` final `result` event. */
export interface RawClaudeResultPayload {
	readonly usage?: {
		readonly input_tokens?: number;
		readonly output_tokens?: number;
		readonly cache_creation_input_tokens?: number;
		readonly cache_read_input_tokens?: number;
	};
	readonly total_cost_usd?: number;
	readonly duration_ms?: number;
}

/**
 * Normalizes Claude Code's `result` event into `TurnUsageTelemetry`. Returns `undefined` when
 * the payload has no usage data at all (e.g. an error result before any tokens were spent).
 */
export function normalizeClaudeTurnUsage(payload: RawClaudeResultPayload): TurnUsageTelemetry | undefined {
	const usage = payload.usage;
	const inputTokens = usage?.input_tokens;
	const outputTokens = usage?.output_tokens;
	const cacheCreationTokens = usage?.cache_creation_input_tokens;
	const cacheReadTokens = usage?.cache_read_input_tokens;
	const hasAnyTokens = [inputTokens, outputTokens, cacheCreationTokens, cacheReadTokens].some(n => typeof n === 'number' && n > 0);
	if (!hasAnyTokens) {
		return undefined;
	}
	const totalTokens = (inputTokens ?? 0) + (outputTokens ?? 0) + (cacheCreationTokens ?? 0) + (cacheReadTokens ?? 0);
	return {
		inputTokens,
		outputTokens,
		cacheCreationTokens,
		cacheReadTokens,
		totalTokens,
		costUsd: typeof payload.total_cost_usd === 'number' ? payload.total_cost_usd : undefined,
		reportedDurationMs: typeof payload.duration_ms === 'number' ? payload.duration_ms : undefined,
	};
}

/** Raw shape of the OpenAI Codex CLI's `exec --json` `turn.completed` event usage block. */
export interface RawCodexTurnUsage {
	readonly input_tokens?: number;
	readonly cached_input_tokens?: number;
	readonly output_tokens?: number;
}

/** Normalizes Codex CLI's `turn.completed` usage block into `TurnUsageTelemetry` (never reports a dollar cost itself). */
export function normalizeCodexTurnUsage(usage: RawCodexTurnUsage | undefined): TurnUsageTelemetry | undefined {
	if (!usage) {
		return undefined;
	}
	const inputTokens = usage.input_tokens;
	const cacheReadTokens = usage.cached_input_tokens;
	const outputTokens = usage.output_tokens;
	const hasAnyTokens = [inputTokens, cacheReadTokens, outputTokens].some(n => typeof n === 'number' && n > 0);
	if (!hasAnyTokens) {
		return undefined;
	}
	return {
		inputTokens,
		outputTokens,
		cacheReadTokens,
		totalTokens: (inputTokens ?? 0) + (outputTokens ?? 0) + (cacheReadTokens ?? 0),
	};
}

interface ModelPricing {
	readonly inputPerMillionUsd: number;
	readonly outputPerMillionUsd: number;
	readonly cacheReadPerMillionUsd?: number;
	readonly cacheWritePerMillionUsd?: number;
}

/**
 * Approximate public per-token pricing for models Tarot's BYOA CLIs commonly run (checked
 * against each provider's published pricing page, Dec/2026) — used only as a **local estimate**
 * when the CLI itself does not report a dollar figure (Codex never does; Claude usually does and
 * that reported value always wins over this table in `estimateTurnCostUsd`'s caller).
 */
const KNOWN_MODEL_PRICING: ReadonlyArray<readonly [string, ModelPricing]> = [
	['claude-opus', { inputPerMillionUsd: 15, outputPerMillionUsd: 75, cacheReadPerMillionUsd: 1.5, cacheWritePerMillionUsd: 18.75 }],
	['claude-sonnet', { inputPerMillionUsd: 3, outputPerMillionUsd: 15, cacheReadPerMillionUsd: 0.3, cacheWritePerMillionUsd: 3.75 }],
	['claude-haiku', { inputPerMillionUsd: 0.8, outputPerMillionUsd: 4, cacheReadPerMillionUsd: 0.08, cacheWritePerMillionUsd: 1 }],
	['gpt-5-codex', { inputPerMillionUsd: 1.25, outputPerMillionUsd: 10 }],
	['o4-mini', { inputPerMillionUsd: 1.1, outputPerMillionUsd: 4.4 }],
	['o3', { inputPerMillionUsd: 2, outputPerMillionUsd: 8 }],
];

/**
 * Estimates a turn's cost in USD from token counts alone, for models Tarot recognizes by name
 * substring. Returns `undefined` for an unrecognized model or when there are no tokens to price
 * — callers should prefer a CLI-reported `costUsd` over this estimate whenever one is available.
 */
export function estimateTurnCostUsd(
	model: string | undefined,
	usage: Pick<TurnUsageTelemetry, 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheCreationTokens'>,
): number | undefined {
	if (!model) {
		return undefined;
	}
	const lower = model.toLowerCase();
	const match = KNOWN_MODEL_PRICING.find(([key]) => lower.includes(key));
	if (!match) {
		return undefined;
	}
	const pricing = match[1];
	const inputTokens = usage.inputTokens ?? 0;
	const outputTokens = usage.outputTokens ?? 0;
	const cacheReadTokens = usage.cacheReadTokens ?? 0;
	const cacheCreationTokens = usage.cacheCreationTokens ?? 0;
	if (inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens === 0) {
		return undefined;
	}
	const cost =
		(inputTokens / 1_000_000) * pricing.inputPerMillionUsd +
		(outputTokens / 1_000_000) * pricing.outputPerMillionUsd +
		(cacheReadTokens / 1_000_000) * (pricing.cacheReadPerMillionUsd ?? pricing.inputPerMillionUsd) +
		(cacheCreationTokens / 1_000_000) * (pricing.cacheWritePerMillionUsd ?? pricing.inputPerMillionUsd);
	return Math.round(cost * 10_000) / 10_000;
}

/**
 * Formats a turn's tool-call timeline as short plain-text lines (`name (+startMs, durationMs)`)
 * for the host-assembled portion of the hover breakdown; the webview still localizes labels via
 * `t()`, this only renders the numeric timeline itself in a locale-free, stable shape.
 */
export function formatToolTimelineLines(timeline: readonly TurnToolCallTelemetry[]): string[] {
	return timeline.map(entry => {
		const duration = typeof entry.durationMs === 'number' ? `${entry.durationMs}ms` : '…';
		return `${entry.name} (+${entry.startedAtMs}ms, ${duration})`;
	});
}
