/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { SessionMessage } from '../agents/types';

export interface RewindTurn {
	/** 1-based chronological turn index within the session. */
	readonly turnNumber: number;
	/** ID of the user message that initiated this turn. */
	readonly userMessageId: string;
	/** Message ID to fork up to (includes the assistant reply for this turn when present). */
	readonly forkUpToMessageId: string;
	/** Pre-turn checkpoint captured before the assistant executed this turn, if available. */
	readonly checkpointId?: string;
	/** Single-line truncated summary of the user prompt. */
	readonly summary: string;
	/** Optional short preview of the assistant response. */
	readonly assistantPreview?: string;
	/** Raw ISO timestamp of the user message. */
	readonly timestamp: string;
	/** Compact human-readable timestamp (`YYYY-MM-DD HH:MM` UTC or fallback). */
	readonly formattedTime: string;
	/** Number of changed files recorded on the assistant turn, if any. */
	readonly changedFilesCount: number;
}

export type RewindActionKind = 'restore' | 'fork';

export interface RewindActionChoice {
	readonly kind: RewindActionKind;
	readonly requiresCheckpoint: boolean;
}

function summarizeText(raw: string, maxLen: number): string {
	const singleLine = raw.replace(/\s+/g, ' ').trim();
	if (singleLine.length <= maxLen) {
		return singleLine;
	}
	return `${singleLine.slice(0, maxLen - 1).trimEnd()}…`;
}

export function formatTurnTimestamp(iso: string): string {
	const ms = Date.parse(iso);
	if (Number.isNaN(ms)) {
		return iso;
	}
	const d = new Date(ms);
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/**
 * Extracts chronological user turns from a session's message list, pairing each user prompt
 * with its following assistant response (which owns `checkpointId` and `inlineDiffs`), and
 * returns them newest-first for the `/rewind` QuickPick (`M6.8`).
 */
export function buildRewindTurns(messages: readonly SessionMessage[]): RewindTurn[] {
	const turns: RewindTurn[] = [];
	let turnNumber = 0;

	for (let i = 0; i < messages.length; i++) {
		const msg = messages[i];
		if (msg.role !== 'user') {
			continue;
		}
		turnNumber++;

		let lastReply: SessionMessage | undefined;
		let checkpointId = msg.checkpointId;
		let changedFilesCount = 0;

		for (let j = i + 1; j < messages.length; j++) {
			const next = messages[j];
			if (next.role === 'user') {
				break;
			}
			if (next.role === 'assistant') {
				lastReply = next;
				if (!checkpointId && next.checkpointId) {
					checkpointId = next.checkpointId;
				}
				if (next.inlineDiffs && next.inlineDiffs.length > 0) {
					changedFilesCount = Math.max(changedFilesCount, next.inlineDiffs.length);
				}
			}
		}

		turns.push({
			turnNumber,
			userMessageId: msg.id,
			forkUpToMessageId: lastReply ? lastReply.id : msg.id,
			checkpointId,
			summary: summarizeText(msg.content, 72) || '(empty prompt)',
			assistantPreview: lastReply ? summarizeText(lastReply.content, 80) || undefined : undefined,
			timestamp: msg.timestamp,
			formattedTime: formatTurnTimestamp(msg.timestamp),
			changedFilesCount,
		});
	}

	return turns.reverse();
}

/**
 * Parses an optional `/rewind <turn#>` argument (e.g. `2` or `#2`) and returns the matching
 * turn from `turns`, or `undefined` when no argument was given or it does not match.
 */
export function parseRewindTurnArg(rawArg: string | undefined, turns: readonly RewindTurn[]): RewindTurn | undefined {
	if (!rawArg) {
		return undefined;
	}
	const cleaned = rawArg.trim().replace(/^#/, '');
	if (!/^\d+$/.test(cleaned)) {
		return undefined;
	}
	const target = Number.parseInt(cleaned, 10);
	return turns.find(t => t.turnNumber === target);
}

/**
 * Computes the available rewind actions for a selected turn:
 * - `restore` (Restore Checkpoint + Rewind) when a checkpoint exists AND a workspace is open
 * - `fork` (Fork Conversation) always available without touching workspace files
 */
export function buildRewindActionChoices(turn: RewindTurn, hasWorkspace: boolean): RewindActionChoice[] {
	const choices: RewindActionChoice[] = [];
	if (turn.checkpointId && hasWorkspace) {
		choices.push({ kind: 'restore', requiresCheckpoint: true });
	}
	choices.push({ kind: 'fork', requiresCheckpoint: false });
	return choices;
}
