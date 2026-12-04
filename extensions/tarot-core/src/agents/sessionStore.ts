/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { forkSessionMessages } from '../context/compactionService';
import { QueuedPromptItem } from '../views/promptQueue';
import {
	atomicWriteJson,
	isValidSessionId,
	MultiWindowSessionSync,
	MultiWindowSyncState,
	RunLeaseAcquireResult,
	SessionFilesDiff,
} from './sessionSync';
import { AgentId, AgentMode, AgentSession, AutonomyMode, SessionMessage } from './types';

export interface SessionSyncChangeEvent {
	readonly reason: 'sessions' | 'state';
	readonly updatedSessionIds?: readonly string[];
	readonly deletedSessionIds?: readonly string[];
}

export class TarotSessionStore implements vscode.Disposable {
	private readonly sessions: AgentSession[] = [];
	private activeSessionId: string | undefined;
	private sync: MultiWindowSessionSync | undefined;
	private syncRoot: string | undefined;
	private readonly _onDidSyncChange = new vscode.EventEmitter<SessionSyncChangeEvent>();
	readonly onDidSyncChange = this._onDidSyncChange.event;

	getWindowId(): string {
		return this.sync?.windowId ?? `win-${process.pid}`;
	}

	hasActiveMultiWindowSync(): boolean {
		return Boolean(this.sync);
	}

	/** Starts (or restarts for a new workspace root) multi-window session state synchronization (`M6.31`). */
	startMultiWindowSync(workspaceRoot?: string): void {
		const root = workspaceRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!root) {
			this.stopMultiWindowSync();
			return;
		}
		if (this.sync && this.syncRoot === root) {
			return;
		}
		this.stopMultiWindowSync();
		this.syncRoot = root;
		const sync = new MultiWindowSessionSync(root);
		for (const s of this.sessions) {
			sync.seedKnownSession(s);
		}
		sync.onSessionsChanged(diff => {
			// Applies to tabs already open in *this* window; a session another window wrote
			// to disk is never auto-added as a new tab here (TD-44) — it surfaces as a
			// persisted (closed) session until this window's user explicitly opens it.
			this.applyExternalSessionsDiff(diff);
			// `onSessionsChanged` only fires when the sync engine found a real diff, so the
			// "older/persisted" sessions list (which reads straight from disk) still needs
			// a refresh here even when nothing in the live tab list changed.
			this._onDidSyncChange.fire({
				reason: 'sessions',
				updatedSessionIds: diff.updated.map(s => s.id),
				deletedSessionIds: diff.deletedIds,
			});
		});
		sync.onSyncStateChanged((_state: MultiWindowSyncState) => {
			this._onDidSyncChange.fire({ reason: 'state' });
		});
		this.sync = sync;
		sync.start();
	}

	private stopMultiWindowSync(): void {
		if (this.sync) {
			this.sync.dispose();
			this.sync = undefined;
		}
		this.syncRoot = undefined;
	}

	/**
	 * Merges externally updated or deleted session files into tabs already open in this
	 * window (`M6.31`). A session that is not already an open tab here is deliberately left
	 * out of `this.sessions` (TD-44): a window must never have another window's session pop
	 * open as a tab on its own — the user has to open it (`openPersistedSession`) themselves.
	 */
	private applyExternalSessionsDiff(diff: SessionFilesDiff): boolean {
		let changed = false;
		for (const incoming of diff.updated) {
			const existing = this.sessions.find(s => s.id === incoming.id);
			if (!existing) {
				continue;
			}
			existing.title = incoming.title;
			existing.updatedAt = incoming.updatedAt;
			existing.activeAgentId = incoming.activeAgentId;
			existing.mode = incoming.mode;
			existing.autonomy = incoming.autonomy;
			existing.repoRoot = incoming.repoRoot;
			existing.worktreePath = incoming.worktreePath;
			existing.worktreeBranch = incoming.worktreeBranch;
			existing.outputStyleId = incoming.outputStyleId;
			existing.parkedApprovals = incoming.parkedApprovals;
			existing.messages = incoming.messages;
			changed = true;
		}

		for (const deletedId of diff.deletedIds) {
			const idx = this.sessions.findIndex(s => s.id === deletedId);
			if (idx !== -1) {
				this.sessions.splice(idx, 1);
				if (this.activeSessionId === deletedId) {
					this.activeSessionId = this.sessions[Math.max(0, Math.min(idx, this.sessions.length - 1))]?.id;
				}
				changed = true;
			}
		}
		return changed;
	}

	async tryAcquireRunLease(sessionId: string): Promise<RunLeaseAcquireResult> {
		if (!this.sync) {
			return { acquired: true, ownerWindowId: this.getWindowId() };
		}
		return this.sync.tryAcquireRunLease(sessionId);
	}

	async releaseRunLease(sessionId: string): Promise<void> {
		if (this.sync) {
			await this.sync.releaseRunLease(sessionId);
		}
	}

	isRunningRemotely(sessionId: string): boolean {
		return this.sync?.isRunningRemotely(sessionId) ?? false;
	}

	getRemoteRunningSessionIds(): string[] {
		return this.sync?.getRemoteRunningSessionIds() ?? [];
	}

	async syncPromptQueue(sessionId: string, items: readonly QueuedPromptItem[]): Promise<void> {
		if (this.sync) {
			await this.sync.updatePromptQueue(sessionId, items).catch(() => undefined);
		}
	}

	async enqueueSyncedPrompt(sessionId: string, item: QueuedPromptItem): Promise<QueuedPromptItem[] | undefined> {
		if (!this.sync) {
			return undefined;
		}
		return this.sync.enqueueSyncedPrompt(sessionId, item).catch(() => undefined);
	}

	async shiftSyncedPrompt(sessionId: string): Promise<QueuedPromptItem | undefined> {
		if (!this.sync) {
			return undefined;
		}
		return this.sync.shiftSyncedPrompt(sessionId).catch(() => undefined);
	}

	getSyncedPromptQueues(): Readonly<Record<string, readonly QueuedPromptItem[]>> {
		return this.sync?.getAllPromptQueues() ?? {};
	}

	async reconcileSyncNow(): Promise<void> {
		if (this.sync) {
			await this.sync.reconcileNow().catch(() => undefined);
		}
	}

	dispose(): void {
		this.stopMultiWindowSync();
		this._onDidSyncChange.dispose();
	}

	listSessions(): readonly AgentSession[] {
		return this.sessions;
	}

	getActiveSession(activeAgentId: AgentId, mode: AgentMode, autonomy: AutonomyMode): AgentSession {
		if (this.activeSessionId) {
			const existing = this.sessions.find(s => s.id === this.activeSessionId);
			if (existing) {
				return existing;
			}
		}
		if (this.sessions.length > 0) {
			this.activeSessionId = this.sessions[0].id;
			return this.sessions[0];
		}
		return this.createSession(activeAgentId, mode, autonomy);
	}

	createSession(
		activeAgentId: AgentId,
		mode: AgentMode,
		autonomy: AutonomyMode,
		options?: { readonly background?: boolean },
	): AgentSession {
		const now = new Date().toISOString();
		const session: AgentSession = {
			id: `session-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
			title: mode === 'spec' ? vscode.l10n.t('Spec: new task') : vscode.l10n.t('New session'),
			createdAt: now,
			updatedAt: now,
			activeAgentId,
			mode,
			autonomy,
			messages: [],
		};
		if (!options?.background) {
			this.sessions.push(session);
			this.activeSessionId = session.id;
		}
		return session;
	}

	selectSession(sessionId: string): AgentSession | undefined {
		const found = this.sessions.find(s => s.id === sessionId);
		if (found) {
			this.activeSessionId = found.id;
		}
		return found;
	}

	closeSession(sessionId: string, fallbackAgentId: AgentId): AgentSession {
		const idx = this.sessions.findIndex(s => s.id === sessionId);
		if (idx !== -1) {
			this.sessions.splice(idx, 1);
		}
		if (this.sessions.length === 0) {
			return this.createSession(fallbackAgentId, 'vibe', 'acceptFileChanges');
		}
		const nextIdx = Math.min(idx, this.sessions.length - 1);
		this.activeSessionId = this.sessions[Math.max(0, nextIdx)].id;
		return this.sessions[Math.max(0, nextIdx)];
	}

	async appendMessage(session: AgentSession, message: Omit<SessionMessage, 'id' | 'timestamp'>): Promise<SessionMessage> {
		const entry: SessionMessage = {
			...message,
			id: crypto.randomUUID(),
			timestamp: new Date().toISOString(),
		};
		if (message.role === 'user' && session.messages.length === 0) {
			const clean = message.content.replace(/\s+/g, ' ').trim();
			const prefix = session.mode === 'spec' ? 'Spec: ' : '';
			session.title = `${prefix}${clean.slice(0, 26)}${clean.length > 26 ? '…' : ''}`;
		}
		session.messages.push(entry);
		session.updatedAt = entry.timestamp;
		await this.persist(session);
		return entry;
	}

	async saveSession(session: AgentSession): Promise<void> {
		session.updatedAt = new Date().toISOString();
		await this.persist(session);
	}

	/** Creates a new session forked from `source` up to `upToMessageId` without touching workspace files. */
	async forkSession(source: AgentSession, upToMessageId: string): Promise<AgentSession> {
		const now = new Date().toISOString();
		const forked: AgentSession = {
			id: `session-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
			title: vscode.l10n.t('Fork: {0}', source.title),
			createdAt: now,
			updatedAt: now,
			activeAgentId: source.activeAgentId,
			mode: source.mode,
			autonomy: source.autonomy,
			messages: forkSessionMessages(source.messages, upToMessageId),
		};
		this.sessions.push(forked);
		this.activeSessionId = forked.id;
		await this.persist(forked);
		return forked;
	}

	/** Truncates session messages back to right before the turn that owns `checkpointId` (Restore = files + context). */
	async truncateBeforeCheckpoint(session: AgentSession, checkpointId: string): Promise<boolean> {
		const idx = session.messages.findIndex(m => m.checkpointId === checkpointId);
		if (idx === -1) {
			return false;
		}
		// Also drop the triggering user message immediately preceding this assistant message if present.
		const cutAt = idx > 0 && session.messages[idx - 1].role === 'user' ? idx - 1 : idx;
		session.messages = session.messages.slice(0, cutAt);
		await this.saveSession(session);
		return true;
	}

	/** Lists all persisted sessions from `.tarot/sessions/*.json`, sorted newest-first. */
	async listPersistedSessions(workspaceRoot?: string): Promise<AgentSession[]> {
		const root = workspaceRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!root) {
			return [];
		}
		const dir = path.join(root, '.tarot', 'sessions');
		let entries;
		try {
			entries = await fs.readdir(dir, { withFileTypes: true });
		} catch {
			return [];
		}
		const loaded: AgentSession[] = [];
		for (const entry of entries) {
			if (!entry.isFile() || entry.name.startsWith('.') || !entry.name.endsWith('.json')) {
				continue;
			}
			try {
				const parsed = JSON.parse(await fs.readFile(path.join(dir, entry.name), 'utf8')) as AgentSession;
				if (parsed && typeof parsed.id === 'string' && Array.isArray(parsed.messages) && isValidSessionId(parsed.id)) {
					loaded.push(parsed);
				}
			} catch {
				// Skip corrupt session file
			}
		}
		return loaded.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
	}

	/** Hydrates the most recent persisted sessions into open tabs on startup (if none are open yet). */
	async hydrateFromDisk(workspaceRoot?: string, maxTabs = 3): Promise<number> {
		if (this.sessions.length > 0) {
			return 0;
		}
		const persisted = await this.listPersistedSessions(workspaceRoot);
		const toOpen = persisted.slice(0, maxTabs);
		for (const s of toOpen) {
			this.sessions.push(s);
			this.sync?.seedKnownSession(s);
		}
		if (toOpen.length > 0) {
			this.activeSessionId = toOpen[0].id;
		}
		return toOpen.length;
	}

	/** Opens a persisted session in the tab bar (or focuses it if already open). */
	openPersistedSession(session: AgentSession): AgentSession {
		const existing = this.sessions.find(s => s.id === session.id);
		if (existing) {
			this.activeSessionId = existing.id;
			return existing;
		}
		this.sessions.push(session);
		this.sync?.seedKnownSession(session);
		this.activeSessionId = session.id;
		return session;
	}

	/** Deletes a persisted session file from `.tarot/sessions/`. */
	async deletePersistedSession(sessionId: string, workspaceRoot?: string): Promise<void> {
		if (!isValidSessionId(sessionId)) {
			return;
		}
		if (this.sync && (!workspaceRoot || workspaceRoot === this.syncRoot)) {
			await this.sync.deleteSessionFile(sessionId);
			return;
		}
		const root = workspaceRoot ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!root) {
			return;
		}
		await fs.rm(path.join(root, '.tarot', 'sessions', `${sessionId}.json`), { force: true }).catch(() => undefined);
	}

	private async persist(session: AgentSession): Promise<void> {
		if (!isValidSessionId(session.id)) {
			return;
		}
		try {
			if (this.sync) {
				await this.sync.writeSessionAtomic(session);
				return;
			}
			const folder = vscode.workspace.workspaceFolders?.[0];
			if (!folder) {
				return;
			}
			const filePath = path.join(folder.uri.fsPath, '.tarot', 'sessions', `${session.id}.json`);
			await atomicWriteJson(filePath, session, this.getWindowId());
		} catch {
			// Best-effort persistence
		}
	}
}
