/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { InlineDiffCard, SessionMessage } from '../agents/types';

/**
 * Converts decorative Markdown syntax into clean, screen-reader-friendly plain text (`M6.34`)
 * while preserving code block boundaries, headings, lists, and explicit link URLs.
 */
export function stripVisualMarkdownToPlainText(markdown: string): string {
	const normalized = String(markdown ?? '').replace(/\r\n/g, '\n');
	if (!normalized.trim()) {
		return '';
	}

	const lines = normalized.split('\n');
	const out: string[] = [];
	let inFence = false;

	for (const line of lines) {
		const fenceMatch = line.match(/^```([a-zA-Z0-9_+-]*)\s*$/);
		if (fenceMatch) {
			if (!inFence) {
				inFence = true;
				const lang = fenceMatch[1] ? ` (${fenceMatch[1]})` : '';
				out.push(`--- Code${lang} ---`);
			} else {
				inFence = false;
				out.push('--- End Code ---');
			}
			continue;
		}
		if (inFence) {
			out.push(line);
			continue;
		}

		if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
			out.push('---');
			continue;
		}

		let text = line;
		const headingMatch = text.match(/^#{1,6}\s+(.*)$/);
		if (headingMatch) {
			text = `${headingMatch[1].trim()}:`;
		} else {
			text = text.replace(/^\s*>\s?/, 'Quote: ');
			text = text.replace(/^\s*[-*+]\s+/, '- ');
		}

		// Replace Markdown links `[label](url)` with `label (url)` so screen readers hear both.
		text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)');
		// Strip inline code ticks, bold, italic, and strikethrough visual markers.
		text = text.replace(/`([^`]+)`/g, '$1');
		text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
		text = text.replace(/__([^_]+)__/g, '$1');
		text = text.replace(/~~([^~]+)~~/g, '$1');
		text = text.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1$2');
		text = text.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, '$1$2');

		out.push(text);
	}

	if (inFence) {
		out.push('--- End Code ---');
	}

	return out.join('\n').trim();
}

/**
 * Formats an inline diff card into structured plain text (`M6.34`) using explicit
 * `ADD:` / `DEL:` / `CTX:` line prefixes so meaning never depends on CSS colors.
 */
export function formatPlainTextDiffCard(card: InlineDiffCard): string {
	const lines: string[] = [
		`Diff: ${card.relativePath} (${card.status}, +${card.added} additions, -${card.removed} deletions)`,
	];
	for (const hunk of card.hunks ?? []) {
		if (hunk.header) {
			lines.push(`Hunk: ${hunk.header}`);
		}
		for (const diffLine of hunk.lines ?? []) {
			const prefix = diffLine.kind === 'add'
				? 'ADD:'
				: diffLine.kind === 'del'
					? 'DEL:'
					: 'CTX:';
			lines.push(`  ${prefix} ${diffLine.text}`);
		}
	}
	return lines.join('\n');
}

/**
 * Formats a session message into structured plain text for screen-reader accessibility mode (`M6.34`).
 */
export function formatPlainTextMessage(msg: SessionMessage, messageNumber?: number): string {
	const roleLabel = msg.role === 'user'
		? 'User'
		: msg.role === 'assistant'
			? (msg.agentId ? `Tarot Assistant (${msg.agentId})` : 'Tarot Assistant')
			: 'System';
	const headerPrefix = typeof messageNumber === 'number'
		? `[Message ${messageNumber} · ${roleLabel}]`
		: `[${roleLabel}]`;

	const sections: string[] = [headerPrefix];

	if (Array.isArray(msg.appliedSteering) && msg.appliedSteering.length > 0) {
		sections.push(`Steering: ${msg.appliedSteering.join(', ')}`);
	}
	if (msg.thought && msg.thought.trim()) {
		sections.push(`Reasoning: ${stripVisualMarkdownToPlainText(msg.thought)}`);
	}
	if (Array.isArray(msg.tools) && msg.tools.length > 0) {
		sections.push(`Tools used (${msg.tools.length}): ${msg.tools.join(', ')}`);
	}

	const plainBody = stripVisualMarkdownToPlainText(msg.content ?? '');
	if (plainBody) {
		sections.push(plainBody);
	}

	if (Array.isArray(msg.inlineDiffs) && msg.inlineDiffs.length > 0) {
		for (const diff of msg.inlineDiffs) {
			sections.push(formatPlainTextDiffCard(diff));
		}
	}

	if (Array.isArray(msg.pendingShellCommands) && msg.pendingShellCommands.length > 0) {
		const cmdLines = msg.pendingShellCommands.map(c =>
			`Pending command (${c.status ?? 'pending'}): ${c.command}`
		);
		sections.push(cmdLines.join('\n'));
	}

	return sections.join('\n\n');
}

/**
 * Pure keyboard focus index resolver for accessible navigation across messages, diffs, and actions (`M6.34`).
 * Returns `-1` when `count <= 0` or the key is not a navigation key.
 */
export function computeNextAccessibleFocusIndex(currentIndex: number, count: number, key: string): number {
	if (count <= 0) {
		return -1;
	}
	switch (key) {
		case 'ArrowDown':
		case 'j':
			return currentIndex < 0 ? 0 : Math.min(count - 1, currentIndex + 1);
		case 'ArrowUp':
		case 'k':
			return currentIndex < 0 ? count - 1 : Math.max(0, currentIndex - 1);
		case 'Home':
			return 0;
		case 'End':
			return count - 1;
		default:
			return -1;
	}
}
