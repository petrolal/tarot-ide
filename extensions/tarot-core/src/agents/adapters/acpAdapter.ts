/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { spawn } from 'node:child_process';
import * as vscode from 'vscode';
import { AcpCatalogEntry } from '../agentCatalog';
import { resolveBinaryPath } from '../processRunner';
import { detectAdapterBinary } from './detectBinary';
import { buildEffectivePrompt } from '../promptBuilder';
import { AgentAdapter, AgentEvent, AgentId, AgentRunRequest, AgentStatus } from '../types';
import {
	buildAcpPromptContentBlocks,
	JsonRpcMessage,
	parseAcpCapabilities,
	parseAcpExtensionNotification,
	parseAcpSessionUpdate,
	resolveAcpPermissionOption,
} from './acpParser';

export interface AcpAdapterDependencies {
	readonly evaluatePermission?: (toolName: string, params: Record<string, unknown> | undefined) => Promise<'allow' | 'deny' | 'ask'>;
	readonly getMcpServers?: (cwd: string) => Promise<readonly Record<string, unknown>[]>;
}

/**
 * Universal Agent Client Protocol (ACP) adapter over JSON-RPC 2.0 stdio (MIGRATION_PLAN.md M3.8b).
 * Spawns any ACP-compliant CLI (`agy acp`, `kiro-cli acp`, `opencode acp`, `goose acp`, etc.)
 * with `{ shell: false }`, performs `initialize` -> `session/new` -> `session/prompt`, streams
 * `session/update` notifications, and handles `session/request_permission` requests.
 */
export class AcpAgentAdapter implements AgentAdapter {
	readonly id: AgentId;
	readonly displayName: string;
	readonly binary: string;
	readonly installHint: string;

	constructor(
		private readonly entry: AcpCatalogEntry,
		private readonly deps?: AcpAdapterDependencies,
	) {
		this.id = entry.id;
		this.displayName = entry.displayName;
		this.binary = entry.binary;
		this.installHint = entry.installHint;
	}

	async detect(): Promise<AgentStatus> {
		return detectAdapterBinary({
			id: this.id,
			displayName: this.displayName,
			binary: this.binary,
			installHint: this.installHint,
			versionArgs: this.entry.versionArgs,
			formatVersion: (raw) => raw ? `${raw} (ACP)` : 'ACP',
		});
	}

	async run(request: AgentRunRequest, onEvent: (event: AgentEvent) => void, token: vscode.CancellationToken): Promise<void> {
		const resolvedPath = await resolveBinaryPath(this.binary);
		if (!resolvedPath) {
			onEvent({ type: 'error', content: vscode.l10n.t("ACP binary '{0}' not found on PATH.", this.binary) });
			onEvent({ type: 'done' });
			return;
		}

		if (token.isCancellationRequested) {
			onEvent({ type: 'done' });
			return;
		}

		const prompt = buildEffectivePrompt(request);
		onEvent({ type: 'status', content: vscode.l10n.t('Connecting to {0} via ACP...', this.displayName) });

		await new Promise<void>(resolve => {
			const child = spawn(resolvedPath, [...this.entry.acpArgs], {
				cwd: request.cwd,
				shell: false,
				windowsHide: true,
				stdio: ['pipe', 'pipe', 'pipe'],
			});

			let nextId = 1;
			let sessionId: string | undefined;
			let stdoutBuf = '';
			const MAX_STDOUT_BUF = 2 * 1024 * 1024;
			const MAX_STDERR_LINES = 200;
			const stderrLines: string[] = [];
			let finished = false;
			let killTimer: NodeJS.Timeout | undefined;
			const pending = new Map<number, { resolve: (res: Record<string, unknown>) => void; reject: (err: Error) => void }>();

			const terminateChild = () => {
				try { child.kill('SIGTERM'); } catch { /* exited */ }
				if (!killTimer) {
					killTimer = setTimeout(() => {
						try { child.kill('SIGKILL'); } catch { /* exited */ }
						cleanup();
					}, 2500);
					killTimer.unref?.();
				}
			};

			const cleanup = (emitDone = true) => {
				if (finished) {
					return;
				}
				finished = true;
				clearTimeout(timer);
				if (killTimer) {
					clearTimeout(killTimer);
					killTimer = undefined;
				}
				cancelSub.dispose();
				for (const p of pending.values()) {
					p.reject(new Error('ACP process closed.'));
				}
				pending.clear();
				if (emitDone) {
					onEvent({ type: 'done' });
				}
				resolve();
			};

			const sendRpc = (payload: Record<string, unknown>) => {
				try {
					child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...payload }) + '\n', 'utf8');
				} catch {
					// Process may have exited
				}
			};

			const callRpc = (method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> => {
				const id = nextId++;
				return new Promise((res, rej) => {
					pending.set(id, { resolve: res, reject: rej });
					sendRpc({ id, method, params });
				});
			};

			child.stdin.on('error', () => { /* ignore EPIPE */ });

			const timer = setTimeout(() => {
				terminateChild();
				onEvent({ type: 'error', content: vscode.l10n.t('ACP agent timed out.') });
				cleanup();
			}, request.timeoutMs);

			const cancelSub = token.onCancellationRequested(() => {
				if (sessionId) {
					sendRpc({ method: 'session/cancel', params: { sessionId } });
				}
				terminateChild();
				onEvent({ type: 'status', content: vscode.l10n.t('Execution cancelled.') });
			});

			child.stderr.on('data', (chunk: Buffer) => {
				for (const line of chunk.toString('utf8').split(/\r?\n/)) {
					if (line.trim()) {
						if (stderrLines.length >= MAX_STDERR_LINES) {
							stderrLines.shift();
						}
						stderrLines.push(line);
					}
				}
			});

			child.stdout.on('data', (chunk: Buffer) => {
				stdoutBuf += chunk.toString('utf8');
				if (stdoutBuf.length > MAX_STDOUT_BUF) {
					stdoutBuf = stdoutBuf.slice(-MAX_STDOUT_BUF);
				}
				let nl: number;
				while ((nl = stdoutBuf.indexOf('\n')) !== -1) {
					const rawLine = stdoutBuf.slice(0, nl).trim();
					stdoutBuf = stdoutBuf.slice(nl + 1);
					if (!rawLine.startsWith('{')) {
						continue;
					}
					let msg: JsonRpcMessage;
					try {
						msg = JSON.parse(rawLine) as JsonRpcMessage;
					} catch {
						continue;
					}
					if (typeof msg.id === 'number' && !msg.method && pending.has(msg.id)) {
						const handler = pending.get(msg.id)!;
						pending.delete(msg.id);
						if (msg.error) {
							handler.reject(new Error(msg.error.message || `ACP error ${msg.error.code ?? ''}`));
						} else {
							handler.resolve(msg.result ?? {});
						}
						continue;
					}
					if (msg.method === 'session/update') {
						for (const ev of parseAcpSessionUpdate(msg.params)) {
							onEvent(ev);
						}
					} else if (msg.method && msg.id === undefined) {
						// KI-11: Extended ACP notifications (context-meter metadata, dynamic commands)
						for (const ev of parseAcpExtensionNotification(msg.method, msg.params)) {
							onEvent(ev);
						}
					} else if (msg.method === 'session/request_permission' && msg.id !== undefined) {
						const reqId = msg.id;
						const params = msg.params;
						const toolCall = (params?.toolCall && typeof params.toolCall === 'object'
							? params.toolCall
							: undefined) as Record<string, unknown> | undefined;
						const toolName = String(toolCall?.title ?? toolCall?.toolName ?? params?.toolName ?? 'tool');
						void (async () => {
							const policyDecision = this.deps?.evaluatePermission
								? await this.deps.evaluatePermission(toolName, params).catch(() => 'ask' as const)
								: undefined;
							const chosen = resolveAcpPermissionOption(params, request.mode, request.autonomy, policyDecision);
							sendRpc({
								id: reqId,
								result: chosen?.optionId
									? { outcome: { outcome: 'selected', optionId: chosen.optionId } }
									: { outcome: { outcome: 'cancelled' } },
							});
						})();
					}
				}
			});

			child.on('error', err => {
				onEvent({ type: 'error', content: err.message });
				cleanup();
			});

			child.on('close', code => {
				if (!finished && code !== 0 && !token.isCancellationRequested) {
					onEvent({
						type: 'error',
						content: stderrLines.join('\n') || vscode.l10n.t('ACP agent exited with code {0}.', code ?? vscode.l10n.t('unknown')),
					});
				}
				cleanup();
			});

			void (async () => {
				try {
					const initRes = await callRpc('initialize', {
						protocolVersion: 1,
						clientCapabilities: {},
						clientInfo: { name: 'tarot-ide', version: '0.2.0' },
					});
					const capabilities = parseAcpCapabilities(initRes);
					const mcpServers = this.deps?.getMcpServers
						? await this.deps.getMcpServers(request.cwd).catch(() => [])
						: [];
					const meta: Record<string, unknown> = {};
					if (request.model && request.model !== 'auto') {
						meta.model = request.model;
					}
					if (request.effort && request.effort !== 'auto') {
						meta.effort = request.effort;
					}

					// KI-10: Reuse prior ACP session via `session/load` when advertised, falling back cleanly to `session/new`.
					if (request.acpSessionId && capabilities.loadSession) {
						try {
							const loaded = await callRpc('session/load', {
								sessionId: request.acpSessionId,
								cwd: request.cwd,
								mcpServers,
								...(Object.keys(meta).length > 0 ? { _meta: meta } : {}),
							});
							sessionId = typeof loaded.sessionId === 'string' && loaded.sessionId.trim()
								? loaded.sessionId
								: request.acpSessionId;
						} catch {
							sessionId = undefined;
						}
					}

					if (!sessionId) {
						const created = await callRpc('session/new', {
							cwd: request.cwd,
							mcpServers,
							...(Object.keys(meta).length > 0 ? { _meta: meta } : {}),
						});
						sessionId = typeof created.sessionId === 'string' ? created.sessionId : undefined;
					}
					if (!sessionId) {
						throw new Error('ACP server did not return a sessionId.');
					}
					onEvent({
						type: 'status',
						metadata: { acpSessionId: sessionId, acpCapabilities: capabilities },
					});
					const promptBlocks = buildAcpPromptContentBlocks(prompt, request.attachments, capabilities.supportsImagePrompt);
					await callRpc('session/prompt', {
						sessionId,
						prompt: promptBlocks,
						...(Object.keys(meta).length > 0 ? { _meta: meta } : {}),
					});
					child.kill('SIGTERM');
					cleanup();
				} catch (err) {
					if (!finished && !token.isCancellationRequested) {
						onEvent({ type: 'error', content: err instanceof Error ? err.message : String(err) });
					}
					child.kill('SIGTERM');
					cleanup();
				}
			})();
		});
	}
}
