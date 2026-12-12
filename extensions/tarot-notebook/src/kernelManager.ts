/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { ChildProcess, spawn } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as path from 'node:path';
import { DiscoveredKernel } from './kernelDiscovery';
import { NotebookOutput } from './notebookModel';

export interface KernelVariable {
	readonly name: string;
	readonly type: string;
	readonly value: string;
}

export interface KernelExecuteResult {
	readonly status: 'ok' | 'error';
	readonly executionCount: number | null;
	readonly outputs: NotebookOutput[];
}

export interface KernelCompletionResult {
	readonly matches: readonly string[];
	readonly cursorStart: number;
	readonly cursorEnd: number;
}

export interface KernelInspectResult {
	readonly found: boolean;
	readonly data: Record<string, unknown>;
}

interface PendingRequest {
	readonly resolve: (msg: Record<string, unknown>) => void;
	readonly reject: (err: Error) => void;
	readonly onOutput?: (output: NotebookOutput) => void;
	readonly outputs: NotebookOutput[];
}

const MAX_STDIO_BUFFER_BYTES = 4 * 1024 * 1024;

export function killProcessGroup(child: ChildProcess, graceMs = 1500): void {
	const pid = child.pid;
	if (!pid) {
		return;
	}
	try {
		if (process.platform !== 'win32') {
			process.kill(-pid, 'SIGTERM');
		} else {
			child.kill('SIGTERM');
		}
	} catch {
		return;
	}
	const timer = setTimeout(() => {
		try {
			if (process.platform !== 'win32') {
				process.kill(-pid, 'SIGKILL');
			} else {
				child.kill('SIGKILL');
			}
		} catch {
			// Process already exited
		}
	}, graceMs);
	timer.unref?.();
}

export class KernelSessionManager {
	private child: ChildProcess | undefined;
	private activeKernel: DiscoveredKernel | undefined;
	private stdoutBuf = '';
	private readonly pending = new Map<string, PendingRequest>();
	private remoteBaseUrl: string | undefined;
	private remoteToken: string | undefined;
	private remoteKernelId: string | undefined;
	private remoteWs: WebSocket | undefined;

	constructor(
		private readonly bridgeScriptPath: string,
		private readonly spawnFn: typeof spawn = spawn,
	) {}

	getActiveKernel(): DiscoveredKernel | undefined {
		return this.activeKernel;
	}

	isRunning(): boolean {
		return Boolean((this.child && !this.child.killed) || this.remoteKernelId);
	}

	async startLocal(kernel: DiscoveredKernel, cwd?: string): Promise<void> {
		this.dispose();
		const pythonBin = kernel.pythonPath || (process.platform === 'win32' ? 'python.exe' : 'python3');
		const child = this.spawnFn(pythonBin, [this.bridgeScriptPath], {
			shell: false,
			detached: process.platform !== 'win32',
			stdio: ['pipe', 'pipe', 'pipe'],
			cwd: cwd || undefined,
		});
		this.child = child;
		this.activeKernel = kernel;
		this.stdoutBuf = '';

		child.stdout?.on('data', (chunk: Buffer | string) => {
			this.stdoutBuf += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
			if (this.stdoutBuf.length > MAX_STDIO_BUFFER_BYTES) {
				this.stdoutBuf = this.stdoutBuf.slice(-MAX_STDIO_BUFFER_BYTES);
			}
			let nl = this.stdoutBuf.indexOf('\n');
			while (nl >= 0) {
				const line = this.stdoutBuf.slice(0, nl).trim();
				this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
				if (line) {
					this.handleBridgeLine(line);
				}
				nl = this.stdoutBuf.indexOf('\n');
			}
		});

		child.on('exit', code => {
			for (const [id, req] of this.pending.entries()) {
				this.pending.delete(id);
				req.reject(new Error(`Kernel bridge exited with code ${code ?? 'unknown'}.`));
			}
			this.child = undefined;
		});

		await this.sendBridgeRequest({
			op: 'start',
			kernelName: kernel.kernelName ?? 'python3',
			cwd,
		});
	}

	async connectRemote(baseUrl: string, token?: string, kernelName = 'python3'): Promise<DiscoveredKernel> {
		this.dispose();
		const normalized = baseUrl.replace(/\/+$/, '');
		const headers: Record<string, string> = { 'Content-Type': 'application/json' };
		if (token) {
			headers.Authorization = `token ${token}`;
		}
		const res = await fetch(`${normalized}/api/kernels`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ name: kernelName }),
		});
		if (!res.ok) {
			throw new Error(`Remote Jupyter server rejected kernel start (${res.status}).`);
		}
		const data = (await res.json()) as { id: string; name?: string };
		this.remoteBaseUrl = normalized;
		this.remoteToken = token;
		this.remoteKernelId = data.id;

		const wsBase = normalized.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
		const wsUrl = token
			? `${wsBase}/api/kernels/${encodeURIComponent(data.id)}/channels?token=${encodeURIComponent(token)}`
			: `${wsBase}/api/kernels/${encodeURIComponent(data.id)}/channels`;
		this.remoteWs = new WebSocket(wsUrl);
		await new Promise<void>((resolve, reject) => {
			const ws = this.remoteWs!;
			ws.addEventListener('open', () => resolve(), { once: true });
			ws.addEventListener('error', () => reject(new Error('Failed to open Jupyter WebSocket channel.')), { once: true });
		});

		const kernel: DiscoveredKernel = {
			id: `remote:${data.id}`,
			label: `Remote Jupyter (${data.name ?? kernelName})`,
			source: 'remote',
			kernelName: data.name ?? kernelName,
			remoteUrl: normalized,
			detail: normalized,
		};
		this.activeKernel = kernel;
		return kernel;
	}

	private handleBridgeLine(line: string): void {
		let msg: Record<string, unknown>;
		try {
			msg = JSON.parse(line) as Record<string, unknown>;
		} catch {
			return;
		}
		if (msg.type === 'fatal') {
			const errMsg = typeof msg.error === 'string' ? msg.error : 'Kernel bridge fatal error';
			const hint = typeof msg.installHint === 'string' ? ` (${msg.installHint})` : '';
			for (const [id, req] of this.pending.entries()) {
				this.pending.delete(id);
				req.reject(new Error(`${errMsg}${hint}`));
			}
			return;
		}
		const id = typeof msg.id === 'string' ? msg.id : undefined;
		if (!id) {
			return;
		}
		const req = this.pending.get(id);
		if (!req) {
			return;
		}
		if (msg.type === 'output') {
			const output = msg.output as NotebookOutput;
			req.outputs.push(output);
			req.onOutput?.(output);
			return;
		}
		this.pending.delete(id);
		if (msg.type === 'error') {
			req.reject(new Error(typeof msg.error === 'string' ? msg.error : 'Kernel error'));
		} else {
			req.resolve(msg);
		}
	}

	private sendBridgeRequest(
		payload: Record<string, unknown>,
		onOutput?: (output: NotebookOutput) => void,
	): Promise<Record<string, unknown>> {
		if (!this.child?.stdin) {
			return Promise.reject(new Error('No active local kernel bridge.'));
		}
		const id = crypto.randomUUID();
		return new Promise((resolve, reject) => {
			this.pending.set(id, { resolve, reject, onOutput, outputs: [] });
			this.child!.stdin!.write(`${JSON.stringify({ ...payload, id })}\n`);
		});
	}

	async execute(
		code: string,
		onOutput?: (output: NotebookOutput) => void,
	): Promise<KernelExecuteResult> {
		if (this.remoteWs && this.remoteKernelId) {
			return this.executeRemote(code, onOutput);
		}
		const pendingOutputs: NotebookOutput[] = [];
		const reply = await this.sendBridgeRequest({ op: 'execute', code }, output => {
			pendingOutputs.push(output);
			onOutput?.(output);
		});
		return {
			status: reply.status === 'error' ? 'error' : 'ok',
			executionCount: typeof reply.execution_count === 'number' ? reply.execution_count : null,
			outputs: pendingOutputs,
		};
	}

	private executeRemote(
		code: string,
		onOutput?: (output: NotebookOutput) => void,
	): Promise<KernelExecuteResult> {
		const ws = this.remoteWs;
		if (!ws) {
			return Promise.reject(new Error('Remote WebSocket not connected.'));
		}
		const msgId = crypto.randomUUID();
		const outputs: NotebookOutput[] = [];
		let execCount: number | null = null;
		let status: 'ok' | 'error' = 'ok';

		return new Promise((resolve, reject) => {
			const onMessage = (ev: MessageEvent): void => {
				try {
					const msg = JSON.parse(String(ev.data)) as {
						parent_header?: { msg_id?: string };
						msg_type?: string;
						content?: Record<string, unknown>;
					};
					if (msg.parent_header?.msg_id !== msgId) {
						return;
					}
					const content = msg.content ?? {};
					if (msg.msg_type === 'execute_input' && typeof content.execution_count === 'number') {
						execCount = content.execution_count;
					} else if (msg.msg_type === 'stream') {
						const out: NotebookOutput = {
							output_type: 'stream',
							name: content.name === 'stderr' ? 'stderr' : 'stdout',
							text: String(content.text ?? ''),
						};
						outputs.push(out);
						onOutput?.(out);
					} else if (msg.msg_type === 'execute_result' || msg.msg_type === 'display_data') {
						if (typeof content.execution_count === 'number') {
							execCount = content.execution_count;
						}
						const out: NotebookOutput = {
							output_type: msg.msg_type,
							data: (content.data as Record<string, unknown>) ?? {},
							metadata: (content.metadata as Record<string, unknown>) ?? {},
							execution_count: execCount,
						};
						outputs.push(out);
						onOutput?.(out);
					} else if (msg.msg_type === 'error') {
						status = 'error';
						const out: NotebookOutput = {
							output_type: 'error',
							ename: String(content.ename ?? 'Error'),
							evalue: String(content.evalue ?? ''),
							traceback: Array.isArray(content.traceback) ? content.traceback.map(String) : [],
						};
						outputs.push(out);
						onOutput?.(out);
					} else if (msg.msg_type === 'status' && content.execution_state === 'idle') {
						ws.removeEventListener('message', onMessage);
						resolve({ status, executionCount: execCount, outputs });
					}
				} catch (err) {
					ws.removeEventListener('message', onMessage);
					reject(err instanceof Error ? err : new Error(String(err)));
				}
			};
			ws.addEventListener('message', onMessage);
			ws.send(JSON.stringify({
				header: {
					msg_id: msgId,
					username: 'tarot',
					session: crypto.randomUUID(),
					msg_type: 'execute_request',
					version: '5.3',
				},
				parent_header: {},
				metadata: {},
				content: {
					code,
					silent: false,
					store_history: true,
					user_expressions: {},
					allow_stdin: false,
				},
				channel: 'shell',
			}));
		});
	}

	async interrupt(): Promise<void> {
		if (this.remoteBaseUrl && this.remoteKernelId) {
			const headers: Record<string, string> = {};
			if (this.remoteToken) {
				headers.Authorization = `token ${this.remoteToken}`;
			}
			await fetch(`${this.remoteBaseUrl}/api/kernels/${encodeURIComponent(this.remoteKernelId)}/interrupt`, {
				method: 'POST',
				headers,
			});
			return;
		}
		if (this.child) {
			await this.sendBridgeRequest({ op: 'interrupt' });
		}
	}

	async restart(): Promise<void> {
		if (this.remoteBaseUrl && this.remoteKernelId) {
			const headers: Record<string, string> = {};
			if (this.remoteToken) {
				headers.Authorization = `token ${this.remoteToken}`;
			}
			await fetch(`${this.remoteBaseUrl}/api/kernels/${encodeURIComponent(this.remoteKernelId)}/restart`, {
				method: 'POST',
				headers,
			});
			return;
		}
		if (this.child) {
			await this.sendBridgeRequest({ op: 'restart' });
		}
	}

	async complete(code: string, cursorPos: number): Promise<KernelCompletionResult> {
		if (!this.child) {
			return { matches: [], cursorStart: cursorPos, cursorEnd: cursorPos };
		}
		const reply = await this.sendBridgeRequest({ op: 'complete', code, cursor_pos: cursorPos });
		return {
			matches: Array.isArray(reply.matches) ? reply.matches.map(String) : [],
			cursorStart: typeof reply.cursor_start === 'number' ? reply.cursor_start : cursorPos,
			cursorEnd: typeof reply.cursor_end === 'number' ? reply.cursor_end : cursorPos,
		};
	}

	async inspect(code: string, cursorPos: number): Promise<KernelInspectResult> {
		if (!this.child) {
			return { found: false, data: {} };
		}
		const reply = await this.sendBridgeRequest({ op: 'inspect', code, cursor_pos: cursorPos });
		return {
			found: Boolean(reply.found),
			data: (reply.data as Record<string, unknown>) ?? {},
		};
	}

	async listVariables(): Promise<KernelVariable[]> {
		if (!this.child) {
			return [];
		}
		const reply = await this.sendBridgeRequest({ op: 'variables' });
		if (!Array.isArray(reply.variables)) {
			return [];
		}
		return reply.variables.map(v => {
			const item = v as Record<string, unknown>;
			return {
				name: String(item.name ?? ''),
				type: String(item.type ?? ''),
				value: String(item.value ?? ''),
			};
		});
	}

	dispose(): void {
		if (this.remoteWs) {
			try {
				this.remoteWs.close();
			} catch {
				// ignore
			}
			this.remoteWs = undefined;
		}
		this.remoteBaseUrl = undefined;
		this.remoteToken = undefined;
		this.remoteKernelId = undefined;

		if (this.child) {
			try {
				this.child.stdin?.write(`${JSON.stringify({ op: 'shutdown' })}\n`);
			} catch {
				// ignore
			}
			killProcessGroup(this.child);
			this.child = undefined;
		}
		for (const [id, req] of this.pending.entries()) {
			this.pending.delete(id);
			req.reject(new Error('Kernel session disposed.'));
		}
		this.activeKernel = undefined;
	}
}

export function defaultBridgeScriptPath(extensionPath: string): string {
	return path.join(extensionPath, 'bin', 'tarot_kernel_bridge.py');
}
