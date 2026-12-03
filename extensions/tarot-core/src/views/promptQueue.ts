/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { AttachedContext } from '../agents/types';

export interface QueuedPromptItem {
	readonly id: string;
	readonly sessionId: string;
	readonly prompt: string;
	readonly attachments: readonly AttachedContext[];
	readonly createdAt: string;
}

export interface QueuedPromptViewItem {
	readonly id: string;
	readonly prompt: string;
	readonly attachmentCount: number;
	readonly createdAt: string;
}

/**
 * Pure per-session FIFO queue for follow-up prompts submitted while an agent turn is running (M6.12).
 * Captures an immutable snapshot of attachments at enqueue time so subsequent composer changes
 * cannot mutate already-queued turns.
 */
export class PromptQueueStore {
	private readonly queues = new Map<string, QueuedPromptItem[]>();
	private seq = 0;

	enqueue(sessionId: string, prompt: string, attachments: readonly AttachedContext[] = []): QueuedPromptItem | undefined {
		const trimmed = prompt.trim();
		if (!trimmed) {
			return undefined;
		}
		const item: QueuedPromptItem = {
			id: `q-${Date.now()}-${++this.seq}`,
			sessionId,
			prompt: trimmed,
			attachments: attachments.map(a => ({ ...a })),
			createdAt: new Date().toISOString(),
		};
		const list = this.queues.get(sessionId) ?? [];
		list.push(item);
		this.queues.set(sessionId, list);
		return item;
	}

	list(sessionId: string): readonly QueuedPromptItem[] {
		return this.queues.get(sessionId) ?? [];
	}

	toViewItems(sessionId: string): QueuedPromptViewItem[] {
		return this.list(sessionId).map(item => ({
			id: item.id,
			prompt: item.prompt,
			attachmentCount: item.attachments.length,
			createdAt: item.createdAt,
		}));
	}

	size(sessionId: string): number {
		return this.list(sessionId).length;
	}

	shift(sessionId: string): QueuedPromptItem | undefined {
		const list = this.queues.get(sessionId);
		if (!list || list.length === 0) {
			return undefined;
		}
		const next = list.shift();
		if (list.length === 0) {
			this.queues.delete(sessionId);
		}
		return next;
	}

	remove(sessionId: string, itemId: string): boolean {
		const list = this.queues.get(sessionId);
		if (!list) {
			return false;
		}
		const idx = list.findIndex(item => item.id === itemId);
		if (idx === -1) {
			return false;
		}
		list.splice(idx, 1);
		if (list.length === 0) {
			this.queues.delete(sessionId);
		}
		return true;
	}

	update(sessionId: string, itemId: string, nextPrompt: string): boolean {
		const trimmed = nextPrompt.trim();
		if (!trimmed) {
			return false;
		}
		const list = this.queues.get(sessionId);
		if (!list) {
			return false;
		}
		const idx = list.findIndex(item => item.id === itemId);
		if (idx === -1) {
			return false;
		}
		list[idx] = { ...list[idx], prompt: trimmed };
		return true;
	}

	moveToFront(sessionId: string, itemId: string): boolean {
		const list = this.queues.get(sessionId);
		if (!list || list.length <= 1) {
			return false;
		}
		const idx = list.findIndex(item => item.id === itemId);
		if (idx <= 0) {
			return false;
		}
		const [item] = list.splice(idx, 1);
		list.unshift(item);
		return true;
	}

	clear(sessionId: string): void {
		this.queues.delete(sessionId);
	}

	/** Replaces the queued items for one session (used by M6.31 multi-window sync). */
	replaceSession(sessionId: string, items: readonly QueuedPromptItem[]): void {
		if (items.length === 0) {
			this.queues.delete(sessionId);
			return;
		}
		this.queues.set(
			sessionId,
			items.map(item => ({
				...item,
				sessionId,
				attachments: item.attachments.map(a => ({ ...a })),
			})),
		);
	}

	/** Replaces all per-session queues from the synced multi-window snapshot (M6.31). */
	replaceAll(queues: Readonly<Record<string, readonly QueuedPromptItem[]>>): void {
		this.queues.clear();
		for (const [sessionId, items] of Object.entries(queues)) {
			if (items.length > 0) {
				this.replaceSession(sessionId, items);
			}
		}
	}
}
