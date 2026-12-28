/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as cp from 'node:child_process';
import * as readline from 'node:readline';

export interface TarotDaemonRequest {
	readonly jsonrpc: '2.0';
	readonly id: number;
	readonly method: string;
	readonly params?: Record<string, unknown>;
}

export interface TarotDaemonResponse {
	readonly jsonrpc: '2.0';
	readonly id: number;
	readonly result?: unknown;
	readonly error?: { readonly code: number; readonly message: string };
}

/**
 * Thin Phase 1 Strangler Fig JSON-RPC 2.0 client connecting `extensions/tarot-core/`
 * to the native Rust `tarot-daemon` binary over `--stdio`.
 */
export class TarotDaemonClient {
	private child: cp.ChildProcessWithoutNullStreams | undefined;
	private nextId = 1;
	private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

	constructor(private readonly daemonBinaryPath: string) {}

	start(): void {
		if (this.child) {
			return;
		}
		const child = cp.spawn(this.daemonBinaryPath, ['--stdio'], {
			shell: false,
			stdio: ['pipe', 'pipe', 'pipe'],
		});
		this.child = child;

		const rl = readline.createInterface({ input: child.stdout });
		rl.on('line', line => {
			const trimmed = line.trim();
			if (!trimmed) {
				return;
			}
			try {
				const resp = JSON.parse(trimmed) as TarotDaemonResponse;
				const entry = this.pending.get(resp.id);
				if (!entry) {
					return;
				}
				this.pending.delete(resp.id);
				if (resp.error) {
					entry.reject(new Error(`tarot-daemon error (${resp.error.code}): ${resp.error.message}`));
				} else {
					entry.resolve(resp.result);
				}
			} catch {
				// Ignore malformed line
			}
		});

		child.on('exit', () => {
			for (const entry of this.pending.values()) {
				entry.reject(new Error('tarot-daemon exited'));
			}
			this.pending.clear();
			this.child = undefined;
		});
	}

	request<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T> {
		if (!this.child) {
			this.start();
		}
		const child = this.child;
		if (!child) {
			return Promise.reject(new Error('Failed to start tarot-daemon'));
		}
		const id = this.nextId++;
		const payload: TarotDaemonRequest = { jsonrpc: '2.0', id, method, params };
		return new Promise<T>((resolve, reject) => {
			this.pending.set(id, {
				resolve: v => resolve(v as T),
				reject,
			});
			child.stdin.write(`${JSON.stringify(payload)}\n`);
		});
	}

	dispose(): void {
		if (this.child) {
			this.child.kill('SIGTERM');
			this.child = undefined;
		}
	}
}
