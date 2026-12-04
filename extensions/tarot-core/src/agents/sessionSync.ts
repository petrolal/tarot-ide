/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { QueuedPromptItem } from '../views/promptQueue';
import { AgentSession } from './types';

export const SYNC_STATE_FILENAME = '.sync-state.json';
export const SYNC_LOCK_FILENAME = '.sync-state.lock';
export const SYNC_GITIGNORE_FILENAME = '.gitignore';
export const DEFAULT_LEASE_TTL_MS = 20_000;
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 5_000;
export const DEFAULT_WATCH_DEBOUNCE_MS = 100;
export const DEFAULT_POLL_INTERVAL_MS = 450;
/** Multiplier applied to `pollIntervalMs` once `fs.watch` has proven it delivers events (TD-43). */
export const DEFAULT_WATCHER_HEALTHY_POLL_MULTIPLIER = 8;
const STALE_LOCK_MS = 5_000;
const LOCK_RETRY_DELAY_MS = 15;
const LOCK_MAX_ATTEMPTS = 120;

/** Filenames the sync engine writes into `.tarot/sessions/` that must never show up as git noise (TD-44). */
const SYNC_GITIGNORE_ENTRIES: readonly string[] = [SYNC_STATE_FILENAME, SYNC_LOCK_FILENAME];

/** Idempotently ensures `.tarot/sessions/.gitignore` covers the sync engine's own bookkeeping files (TD-44). */
export async function ensureSessionsGitignore(sessionsDir: string): Promise<void> {
	const gitignorePath = path.join(sessionsDir, SYNC_GITIGNORE_FILENAME);
	let existing = '';
	try {
		existing = await fs.readFile(gitignorePath, 'utf8');
	} catch {
		existing = '';
	}
	const lines = existing.split(/\r?\n/);
	const missing = SYNC_GITIGNORE_ENTRIES.filter(entry => !lines.includes(entry));
	if (missing.length === 0) {
		return;
	}
	await fs.mkdir(sessionsDir, { recursive: true });
	const needsLeadingNewline = existing.length > 0 && !existing.endsWith('\n');
	const addition = `${needsLeadingNewline ? '\n' : ''}${missing.join('\n')}\n`;
	await fs.appendFile(gitignorePath, addition, 'utf8');
}

export interface SyncedSessionRunLease {
	readonly sessionId: string;
	readonly ownerWindowId: string;
	readonly pid: number;
	readonly startedAt: string;
	readonly heartbeatAt: string;
}

export interface MultiWindowSyncState {
	readonly version: 1;
	readonly updatedAt: string;
	readonly updatedByWindowId: string;
	readonly activeRuns: Record<string, SyncedSessionRunLease>;
	readonly promptQueues: Record<string, QueuedPromptItem[]>;
}

export interface RunLeaseAcquireResult {
	readonly acquired: boolean;
	readonly ownerWindowId: string;
}

export interface SessionFilesDiff {
	readonly updated: readonly AgentSession[];
	readonly deletedIds: readonly string[];
}

export interface SessionSyncReconcileResult {
	readonly sessionsChanged: boolean;
	readonly stateChanged: boolean;
	readonly diff: SessionFilesDiff;
	readonly state: MultiWindowSyncState;
}

export interface MultiWindowSessionSyncOptions {
	readonly windowId?: string;
	readonly leaseTtlMs?: number;
	readonly heartbeatIntervalMs?: number;
	readonly debounceMs?: number;
	readonly pollIntervalMs?: number;
	readonly now?: () => number;
}

const VALID_SESSION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

export function isValidSessionId(sessionId: string): boolean {
	if (!sessionId || sessionId.includes('..') || sessionId.includes('/') || sessionId.includes('\\')) {
		return false;
	}
	return VALID_SESSION_ID_RE.test(sessionId);
}

export function createEmptySyncState(windowId: string, nowMs = Date.now()): MultiWindowSyncState {
	return {
		version: 1,
		updatedAt: new Date(nowMs).toISOString(),
		updatedByWindowId: windowId,
		activeRuns: {},
		promptQueues: {},
	};
}

export function isLeaseActive(lease: SyncedSessionRunLease | undefined, nowMs: number, leaseTtlMs: number): boolean {
	if (!lease || !lease.heartbeatAt) {
		return false;
	}
	const beatMs = Date.parse(lease.heartbeatAt);
	if (Number.isNaN(beatMs)) {
		return false;
	}
	return nowMs - beatMs <= leaseTtlMs;
}

function pruneExpiredLeases(
	runs: Record<string, SyncedSessionRunLease>,
	nowMs: number,
	leaseTtlMs: number,
): Record<string, SyncedSessionRunLease> {
	const next: Record<string, SyncedSessionRunLease> = {};
	for (const [sessionId, lease] of Object.entries(runs)) {
		if (isValidSessionId(sessionId) && isLeaseActive(lease, nowMs, leaseTtlMs)) {
			next[sessionId] = lease;
		}
	}
	return next;
}

function sanitizeSyncState(raw: unknown, fallbackWindowId: string, nowMs: number, leaseTtlMs: number): MultiWindowSyncState {
	if (!raw || typeof raw !== 'object') {
		return createEmptySyncState(fallbackWindowId, nowMs);
	}
	const obj = raw as Record<string, unknown>;
	const rawRuns = obj.activeRuns && typeof obj.activeRuns === 'object'
		? obj.activeRuns as Record<string, SyncedSessionRunLease>
		: {};
	const activeRuns = pruneExpiredLeases(rawRuns, nowMs, leaseTtlMs);

	const promptQueues: Record<string, QueuedPromptItem[]> = {};
	if (obj.promptQueues && typeof obj.promptQueues === 'object') {
		for (const [sessionId, items] of Object.entries(obj.promptQueues as Record<string, unknown>)) {
			if (!isValidSessionId(sessionId) || !Array.isArray(items)) {
				continue;
			}
			const validItems: QueuedPromptItem[] = [];
			for (const entry of items) {
				if (
					entry &&
					typeof entry === 'object' &&
					typeof (entry as QueuedPromptItem).id === 'string' &&
					typeof (entry as QueuedPromptItem).prompt === 'string'
				) {
					const q = entry as QueuedPromptItem;
					validItems.push({
						id: q.id,
						sessionId,
						prompt: q.prompt,
						attachments: Array.isArray(q.attachments) ? q.attachments : [],
						createdAt: typeof q.createdAt === 'string' ? q.createdAt : new Date(nowMs).toISOString(),
					});
				}
			}
			if (validItems.length > 0) {
				promptQueues[sessionId] = validItems;
			}
		}
	}

	return {
		version: 1,
		updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date(nowMs).toISOString(),
		updatedByWindowId: typeof obj.updatedByWindowId === 'string' ? obj.updatedByWindowId : fallbackWindowId,
		activeRuns,
		promptQueues,
	};
}

function sleep(ms: number): Promise<void> {
	return new Promise(resolve => setTimeout(resolve, ms));
}

export async function atomicWriteJson(filePath: string, payload: unknown, tag = 'tarot'): Promise<void> {
	const dir = path.dirname(filePath);
	await fs.mkdir(dir, { recursive: true });
	const base = path.basename(filePath);
	const tmpName = `.${base}.${tag.replace(/[^a-zA-Z0-9_-]/g, '')}.${crypto.randomBytes(4).toString('hex')}.tmp`;
	const tmpPath = path.join(dir, tmpName);
	const data = JSON.stringify(payload, null, 2);
	try {
		await fs.writeFile(tmpPath, data, 'utf8');
		await fs.rename(tmpPath, filePath);
	} catch (err) {
		await fs.rm(tmpPath, { force: true }).catch(() => undefined);
		throw err;
	}
}

export async function withFileLock<T>(lockPath: string, fn: () => Promise<T>): Promise<T> {
	await fs.mkdir(path.dirname(lockPath), { recursive: true });
	let handle: fs.FileHandle | undefined;
	for (let attempt = 0; attempt < LOCK_MAX_ATTEMPTS; attempt++) {
		try {
			handle = await fs.open(lockPath, 'wx');
			await handle.writeFile(`${process.pid}:${Date.now()}\n`, 'utf8');
			break;
		} catch (err) {
			const code = (err as NodeJS.ErrnoException | undefined)?.code;
			if (code !== 'EEXIST') {
				throw err;
			}
			// Reclaim stale lock left behind by a crashed window process.
			try {
				const stat = await fs.stat(lockPath);
				if (Date.now() - stat.mtimeMs > STALE_LOCK_MS) {
					await fs.rm(lockPath, { force: true }).catch(() => undefined);
					continue;
				}
			} catch {
				continue;
			}
			await sleep(LOCK_RETRY_DELAY_MS);
		}
	}

	if (!handle) {
		throw new Error(`Timed out acquiring session sync lock: ${lockPath}`);
	}

	try {
		return await fn();
	} finally {
		await handle.close().catch(() => undefined);
		await fs.rm(lockPath, { force: true }).catch(() => undefined);
	}
}

function sessionFingerprint(session: AgentSession): string {
	const lastMsg = session.messages[session.messages.length - 1];
	return JSON.stringify({
		id: session.id,
		title: session.title,
		updatedAt: session.updatedAt,
		activeAgentId: session.activeAgentId,
		mode: session.mode,
		autonomy: session.autonomy,
		outputStyleId: session.outputStyleId ?? '',
		worktreePath: session.worktreePath ?? '',
		parkedApprovals: session.parkedApprovals ?? 0,
		count: session.messages.length,
		lastId: lastMsg?.id ?? '',
		lastLen: lastMsg?.content.length ?? 0,
		lastGate: lastMsg?.fileWriteGate?.resolution ?? '',
		lastApproval: lastMsg?.approvalGate?.approved ?? null,
	});
}

function syncStateFingerprint(state: MultiWindowSyncState): string {
	const sortedRuns = Object.keys(state.activeRuns).sort().map(id => {
		const r = state.activeRuns[id];
		return [id, r.ownerWindowId, r.startedAt];
	});
	const sortedQueues = Object.keys(state.promptQueues).sort().map(id => [
		id,
		state.promptQueues[id].map(q => [q.id, q.prompt, q.attachments.length]),
	]);
	return JSON.stringify({ runs: sortedRuns, queues: sortedQueues });
}

/**
 * Pure multi-window session state synchronizer (`M6.31`).
 *
 * Coordinates session history (`.tarot/sessions/<id>.json`), prompt queues (`M6.12`),
 * and active agent execution leases (`.tarot/sessions/.sync-state.json`) across multiple
 * Tarot IDE windows opened on the same workspace.
 */
export class MultiWindowSessionSync {
	readonly windowId: string;
	readonly sessionsDir: string;
	private readonly leaseTtlMs: number;
	private readonly heartbeatIntervalMs: number;
	private readonly debounceMs: number;
	private readonly pollIntervalMs: number;
	private readonly now: () => number;

	private watcher: fsSync.FSWatcher | undefined;
	private debounceTimer: ReturnType<typeof setTimeout> | undefined;
	private pollTimer: ReturnType<typeof setInterval> | undefined;
	private heartbeatTimer: ReturnType<typeof setInterval> | undefined;
	private started = false;
	private disposed = false;
	private reconciling: Promise<SessionSyncReconcileResult> | undefined;

	private readonly ownedLeases = new Set<string>();
	private readonly knownSessionFingerprints = new Map<string, string>();
	/** Last-seen `{mtimeMs, size}` per session filename, so idle ticks skip re-reading unchanged files (TD-43). */
	private readonly lastFileStats = new Map<string, { mtimeMs: number; size: number }>();
	private cachedState: MultiWindowSyncState;
	private lastStateFingerprint: string;
	private lastReconcileAt = 0;
	private watcherReliable = false;

	private readonly sessionListeners = new Set<(diff: SessionFilesDiff) => void>();
	private readonly stateListeners = new Set<(state: MultiWindowSyncState) => void>();

	constructor(workspaceRoot: string, options?: MultiWindowSessionSyncOptions) {
		this.windowId = options?.windowId ?? `win-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
		this.sessionsDir = path.join(workspaceRoot, '.tarot', 'sessions');
		this.leaseTtlMs = options?.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS;
		this.heartbeatIntervalMs = options?.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
		this.debounceMs = options?.debounceMs ?? DEFAULT_WATCH_DEBOUNCE_MS;
		this.pollIntervalMs = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
		this.now = options?.now ?? (() => Date.now());
		this.cachedState = createEmptySyncState(this.windowId, this.now());
		this.lastStateFingerprint = syncStateFingerprint(this.cachedState);
	}

	private get syncStatePath(): string {
		return path.join(this.sessionsDir, SYNC_STATE_FILENAME);
	}

	private get syncLockPath(): string {
		return path.join(this.sessionsDir, SYNC_LOCK_FILENAME);
	}

	onSessionsChanged(listener: (diff: SessionFilesDiff) => void): () => void {
		this.sessionListeners.add(listener);
		return () => { this.sessionListeners.delete(listener); };
	}

	onSyncStateChanged(listener: (state: MultiWindowSyncState) => void): () => void {
		this.stateListeners.add(listener);
		return () => { this.stateListeners.delete(listener); };
	}

	start(): void {
		if (this.started || this.disposed) {
			return;
		}
		this.started = true;
		void ensureSessionsGitignore(this.sessionsDir).catch(() => undefined);
		this.tryAttachWatcher();
		// Base tick cadence stays at pollIntervalMs, but each tick is a no-op (TD-43 backoff)
		// once fs.watch has proven it delivers events for this directory: the watcher-driven
		// scheduleReconcile() path already keeps cross-window sync under 1s, so the timer only
		// needs to act as an infrequent safety net while the watcher is healthy.
		this.pollTimer = setInterval(() => {
			if (!this.watcher) {
				this.tryAttachWatcher();
			}
			const nowMs = this.now();
			const effectiveIntervalMs = this.watcher && this.watcherReliable
				? this.pollIntervalMs * DEFAULT_WATCHER_HEALTHY_POLL_MULTIPLIER
				: this.pollIntervalMs;
			if (nowMs - this.lastReconcileAt < effectiveIntervalMs) {
				return;
			}
			void this.reconcileNow().catch(() => undefined);
		}, this.pollIntervalMs);
		if (typeof this.pollTimer.unref === 'function') {
			this.pollTimer.unref();
		}
		void this.reconcileNow().catch(() => undefined);
	}

	private tryAttachWatcher(): void {
		if (this.watcher || this.disposed) {
			return;
		}
		try {
			if (!fsSync.existsSync(this.sessionsDir)) {
				return;
			}
			this.watcher = fsSync.watch(this.sessionsDir, (_eventType, filename) => {
				// A real callback firing is proof fs.watch works for this directory (TD-43):
				// only now is it safe to back the poll timer off to an infrequent safety net.
				this.watcherReliable = true;
				if (filename && filename.endsWith('.tmp')) {
					return;
				}
				if (filename === SYNC_LOCK_FILENAME) {
					return;
				}
				this.scheduleReconcile();
			});
			this.watcher.on('error', () => {
				this.watcher?.close();
				this.watcher = undefined;
				this.watcherReliable = false;
			});
		} catch {
			this.watcher = undefined;
			this.watcherReliable = false;
		}
	}

	private scheduleReconcile(): void {
		if (this.disposed) {
			return;
		}
		if (this.debounceTimer) {
			clearTimeout(this.debounceTimer);
		}
		this.debounceTimer = setTimeout(() => {
			this.debounceTimer = undefined;
			void this.reconcileNow().catch(() => undefined);
		}, this.debounceMs);
	}

	/** Seeds the known fingerprint for a session already hydrated by this window on startup. */
	seedKnownSession(session: AgentSession): void {
		if (isValidSessionId(session.id)) {
			this.knownSessionFingerprints.set(session.id, sessionFingerprint(session));
		}
	}

	async writeSessionAtomic(session: AgentSession): Promise<void> {
		if (!isValidSessionId(session.id)) {
			throw new Error(`Invalid session ID: ${session.id}`);
		}
		const targetPath = path.join(this.sessionsDir, `${session.id}.json`);
		this.knownSessionFingerprints.set(session.id, sessionFingerprint(session));
		await atomicWriteJson(targetPath, session, this.windowId);
		if (this.started && !this.watcher) {
			this.tryAttachWatcher();
		}
	}

	async deleteSessionFile(sessionId: string): Promise<void> {
		if (!isValidSessionId(sessionId)) {
			return;
		}
		this.knownSessionFingerprints.delete(sessionId);
		await fs.rm(path.join(this.sessionsDir, `${sessionId}.json`), { force: true }).catch(() => undefined);
		await this.mutateSyncState(state => {
			const nextRuns = { ...state.activeRuns };
			if (nextRuns[sessionId]?.ownerWindowId === this.windowId) {
				delete nextRuns[sessionId];
			}
			const nextQueues = { ...state.promptQueues };
			delete nextQueues[sessionId];
			return { ...state, activeRuns: nextRuns, promptQueues: nextQueues };
		}).catch(() => undefined);
	}

	private async readSyncStateUnlocked(): Promise<MultiWindowSyncState> {
		const nowMs = this.now();
		try {
			const raw = JSON.parse(await fs.readFile(this.syncStatePath, 'utf8'));
			return sanitizeSyncState(raw, this.windowId, nowMs, this.leaseTtlMs);
		} catch {
			return createEmptySyncState(this.windowId, nowMs);
		}
	}

	private async mutateSyncState<R>(
		mutator: (current: MultiWindowSyncState) => { readonly next: MultiWindowSyncState; readonly result: R } | MultiWindowSyncState,
	): Promise<R> {
		return withFileLock(this.syncLockPath, async () => {
			const current = await this.readSyncStateUnlocked();
			const nowMs = this.now();
			const out = mutator(current);
			let nextState: MultiWindowSyncState;
			let result: R;
			if (out && typeof out === 'object' && 'next' in out && 'result' in out) {
				nextState = out.next;
				result = out.result;
			} else {
				nextState = out as MultiWindowSyncState;
				result = undefined as unknown as R;
			}
			const stamped: MultiWindowSyncState = {
				...nextState,
				version: 1,
				updatedAt: new Date(nowMs).toISOString(),
				updatedByWindowId: this.windowId,
				activeRuns: pruneExpiredLeases(nextState.activeRuns, nowMs, this.leaseTtlMs),
			};
			await atomicWriteJson(this.syncStatePath, stamped, this.windowId);
			this.cachedState = stamped;
			this.lastStateFingerprint = syncStateFingerprint(stamped);
			if (this.started && !this.watcher) {
				this.tryAttachWatcher();
			}
			return result;
		});
	}

	async tryAcquireRunLease(sessionId: string): Promise<RunLeaseAcquireResult> {
		if (!isValidSessionId(sessionId)) {
			return { acquired: false, ownerWindowId: '' };
		}
		const result = await this.mutateSyncState<RunLeaseAcquireResult>(state => {
			const nowMs = this.now();
			const activeRuns = pruneExpiredLeases(state.activeRuns, nowMs, this.leaseTtlMs);
			const existing = activeRuns[sessionId];
			if (existing && existing.ownerWindowId !== this.windowId) {
				return {
					next: { ...state, activeRuns },
					result: { acquired: false, ownerWindowId: existing.ownerWindowId },
				};
			}
			const isoNow = new Date(nowMs).toISOString();
			activeRuns[sessionId] = {
				sessionId,
				ownerWindowId: this.windowId,
				pid: process.pid,
				startedAt: existing?.startedAt ?? isoNow,
				heartbeatAt: isoNow,
			};
			return {
				next: { ...state, activeRuns },
				result: { acquired: true, ownerWindowId: this.windowId },
			};
		});

		if (result.acquired) {
			this.ownedLeases.add(sessionId);
			this.ensureHeartbeatRunning();
		}
		return result;
	}

	async releaseRunLease(sessionId: string): Promise<void> {
		this.ownedLeases.delete(sessionId);
		if (this.ownedLeases.size === 0) {
			this.stopHeartbeat();
		}
		if (!isValidSessionId(sessionId)) {
			return;
		}
		await this.mutateSyncState(state => {
			const existing = state.activeRuns[sessionId];
			if (!existing || existing.ownerWindowId !== this.windowId) {
				return state;
			}
			const activeRuns = { ...state.activeRuns };
			delete activeRuns[sessionId];
			return { ...state, activeRuns };
		}).catch(() => undefined);
	}

	async refreshOwnedLeases(): Promise<void> {
		if (this.ownedLeases.size === 0 || this.disposed) {
			return;
		}
		await this.mutateSyncState(state => {
			const nowIso = new Date(this.now()).toISOString();
			const activeRuns = { ...state.activeRuns };
			for (const sessionId of this.ownedLeases) {
				const existing = activeRuns[sessionId];
				activeRuns[sessionId] = {
					sessionId,
					ownerWindowId: this.windowId,
					pid: process.pid,
					startedAt: existing?.startedAt ?? nowIso,
					heartbeatAt: nowIso,
				};
			}
			return { ...state, activeRuns };
		}).catch(() => undefined);
	}

	private ensureHeartbeatRunning(): void {
		if (this.heartbeatTimer || this.disposed) {
			return;
		}
		this.heartbeatTimer = setInterval(() => {
			void this.refreshOwnedLeases();
		}, this.heartbeatIntervalMs);
		if (typeof this.heartbeatTimer.unref === 'function') {
			this.heartbeatTimer.unref();
		}
	}

	private stopHeartbeat(): void {
		if (this.heartbeatTimer) {
			clearInterval(this.heartbeatTimer);
			this.heartbeatTimer = undefined;
		}
	}

	isRunningRemotely(sessionId: string): boolean {
		const lease = this.cachedState.activeRuns[sessionId];
		if (!lease || lease.ownerWindowId === this.windowId) {
			return false;
		}
		return isLeaseActive(lease, this.now(), this.leaseTtlMs);
	}

	getRemoteRunningSessionIds(): string[] {
		const nowMs = this.now();
		const ids: string[] = [];
		for (const [sessionId, lease] of Object.entries(this.cachedState.activeRuns)) {
			if (lease.ownerWindowId !== this.windowId && isLeaseActive(lease, nowMs, this.leaseTtlMs)) {
				ids.push(sessionId);
			}
		}
		return ids;
	}

	getPromptQueue(sessionId: string): readonly QueuedPromptItem[] {
		return this.cachedState.promptQueues[sessionId] ?? [];
	}

	getAllPromptQueues(): Readonly<Record<string, readonly QueuedPromptItem[]>> {
		return this.cachedState.promptQueues;
	}

	async updatePromptQueue(sessionId: string, items: readonly QueuedPromptItem[]): Promise<void> {
		if (!isValidSessionId(sessionId)) {
			return;
		}
		await this.mutateSyncState(state => {
			const promptQueues = { ...state.promptQueues };
			if (items.length === 0) {
				delete promptQueues[sessionId];
			} else {
				promptQueues[sessionId] = items.map(item => ({ ...item, sessionId }));
			}
			return { ...state, promptQueues };
		});
	}

	async enqueueSyncedPrompt(sessionId: string, item: QueuedPromptItem): Promise<QueuedPromptItem[]> {
		if (!isValidSessionId(sessionId)) {
			return [];
		}
		return this.mutateSyncState<QueuedPromptItem[]>(state => {
			const existing = state.promptQueues[sessionId] ?? [];
			const alreadyPresent = existing.some(q => q.id === item.id);
			const nextList = alreadyPresent
				? [...existing]
				: [...existing, { ...item, sessionId }];
			return {
				next: {
					...state,
					promptQueues: { ...state.promptQueues, [sessionId]: nextList },
				},
				result: nextList,
			};
		});
	}

	async shiftSyncedPrompt(sessionId: string): Promise<QueuedPromptItem | undefined> {
		if (!isValidSessionId(sessionId)) {
			return undefined;
		}
		return this.mutateSyncState<QueuedPromptItem | undefined>(state => {
			const existing = state.promptQueues[sessionId];
			if (!existing || existing.length === 0) {
				return { next: state, result: undefined };
			}
			const [head, ...rest] = existing;
			const promptQueues = { ...state.promptQueues };
			if (rest.length === 0) {
				delete promptQueues[sessionId];
			} else {
				promptQueues[sessionId] = rest;
			}
			return {
				next: { ...state, promptQueues },
				result: head,
			};
		});
	}

	async reconcileNow(): Promise<SessionSyncReconcileResult> {
		if (this.reconciling) {
			return this.reconciling;
		}
		this.lastReconcileAt = this.now();
		this.reconciling = this.doReconcile().finally(() => {
			this.reconciling = undefined;
		});
		return this.reconciling;
	}

	private async doReconcile(): Promise<SessionSyncReconcileResult> {
		const updated: AgentSession[] = [];
		const deletedIds: string[] = [];
		const seenIds = new Set<string>();

		let entries: fsSync.Dirent[] = [];
		try {
			entries = await fs.readdir(this.sessionsDir, { withFileTypes: true });
		} catch {
			// Directory may not exist yet
		}

		const seenFileNames = new Set<string>();

		for (const entry of entries) {
			if (!entry.isFile() || entry.name.startsWith('.') || !entry.name.endsWith('.json')) {
				continue;
			}
			const idFromName = entry.name.slice(0, -'.json'.length);
			if (!isValidSessionId(idFromName)) {
				continue;
			}
			seenIds.add(idFromName);
			seenFileNames.add(entry.name);
			const filePath = path.join(this.sessionsDir, entry.name);

			// TD-43: skip the read+parse entirely when mtime/size match the last reconcile.
			let stat: fsSync.Stats;
			try {
				stat = await fs.stat(filePath);
			} catch {
				continue;
			}
			const cachedStat = this.lastFileStats.get(entry.name);
			if (cachedStat && cachedStat.mtimeMs === stat.mtimeMs && cachedStat.size === stat.size) {
				continue;
			}
			// Record the stat before parsing so a corrupt/unparsable file isn't retried every tick.
			this.lastFileStats.set(entry.name, { mtimeMs: stat.mtimeMs, size: stat.size });
			try {
				const parsed = JSON.parse(await fs.readFile(filePath, 'utf8')) as AgentSession;
				if (!parsed || typeof parsed.id !== 'string' || !Array.isArray(parsed.messages) || !isValidSessionId(parsed.id)) {
					continue;
				}
				const fp = sessionFingerprint(parsed);
				if (this.knownSessionFingerprints.get(parsed.id) !== fp) {
					this.knownSessionFingerprints.set(parsed.id, fp);
					updated.push(parsed);
				}
			} catch {
				// Ignore transient parse error or corrupt file
			}
		}

		for (const knownId of Array.from(this.knownSessionFingerprints.keys())) {
			if (!seenIds.has(knownId)) {
				this.knownSessionFingerprints.delete(knownId);
				deletedIds.push(knownId);
			}
		}
		for (const knownFileName of Array.from(this.lastFileStats.keys())) {
			if (!seenFileNames.has(knownFileName)) {
				this.lastFileStats.delete(knownFileName);
			}
		}

		const nextState = await this.readSyncStateUnlocked();
		const nextStateFp = syncStateFingerprint(nextState);
		const stateChanged = nextStateFp !== this.lastStateFingerprint;
		this.cachedState = nextState;
		this.lastStateFingerprint = nextStateFp;

		const diff: SessionFilesDiff = { updated, deletedIds };
		const sessionsChanged = updated.length > 0 || deletedIds.length > 0;

		if (sessionsChanged && !this.disposed) {
			for (const listener of this.sessionListeners) {
				try {
					listener(diff);
				} catch {
					// Keep notifying remaining listeners
				}
			}
		}
		if (stateChanged && !this.disposed) {
			for (const listener of this.stateListeners) {
				try {
					listener(nextState);
				} catch {
					// Keep notifying remaining listeners
				}
			}
		}

		return { sessionsChanged, stateChanged, diff, state: nextState };
	}

	private stopTimersAndWatchers(): void {
		if (this.debounceTimer) {
			clearTimeout(this.debounceTimer);
			this.debounceTimer = undefined;
		}
		if (this.pollTimer) {
			clearInterval(this.pollTimer);
			this.pollTimer = undefined;
		}
		this.stopHeartbeat();
		if (this.watcher) {
			this.watcher.close();
			this.watcher = undefined;
		}
		this.sessionListeners.clear();
		this.stateListeners.clear();
	}

	/** Stops timers/watchers without releasing leases (simulates an abrupt window crash in tests). */
	abortForTest(): void {
		this.disposed = true;
		this.ownedLeases.clear();
		this.stopTimersAndWatchers();
	}

	async disposeAsync(): Promise<void> {
		if (this.disposed) {
			return;
		}
		this.disposed = true;
		this.stopTimersAndWatchers();
		if (this.reconciling) {
			await this.reconciling.catch(() => undefined);
		}
		if (this.ownedLeases.size > 0) {
			const remaining = Array.from(this.ownedLeases);
			this.ownedLeases.clear();
			await this.mutateSyncState(state => {
				const activeRuns = { ...state.activeRuns };
				for (const id of remaining) {
					if (activeRuns[id]?.ownerWindowId === this.windowId) {
						delete activeRuns[id];
					}
				}
				return { ...state, activeRuns };
			}).catch(() => undefined);
		}
	}

	dispose(): void {
		if (this.disposed) {
			return;
		}
		this.disposed = true;
		this.stopTimersAndWatchers();
		// Best-effort synchronous-friendly cleanup trigger for any leases held when window closes.
		if (this.ownedLeases.size > 0) {
			const remaining = Array.from(this.ownedLeases);
			this.ownedLeases.clear();
			void this.mutateSyncState(state => {
				const activeRuns = { ...state.activeRuns };
				for (const id of remaining) {
					if (activeRuns[id]?.ownerWindowId === this.windowId) {
						delete activeRuns[id];
					}
				}
				return { ...state, activeRuns };
			}).catch(() => undefined);
		}
	}
}
