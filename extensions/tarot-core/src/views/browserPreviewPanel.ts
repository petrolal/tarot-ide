/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { AttachedContext } from '../agents/types';
import { escapeHtml } from '../common/html';
import { createNonce } from '../common/ids';
import {
	BrowserConsoleEntry,
	formatPreviewDiagnosticForChat,
	validateLocalPreviewUrl,
} from './browserPreviewModel';

export interface BrowserPreviewHost {
	readonly attachPreviewContext: (attachment: AttachedContext) => Promise<void>;
	readonly outputChannel: vscode.OutputChannel;
}

/**
 * Live Browser Preview panel restricted strictly to local loopback origins
 * (`localhost` / `127.0.0.1` / `[::1]`) with console/runtime error capture and 1-click
 * attachment to the active Tarot Agent composer (`M6.15`).
 *
 * Strict CSP + nonce; safe DOM APIs only (`document.createElement` / `textContent`).
 */
export class TarotBrowserPreviewManager implements vscode.Disposable {
	private panel: vscode.WebviewPanel | undefined;
	private readonly disposables: vscode.Disposable[] = [];
	private currentUrl = 'http://localhost:3000/';
	private viewportLabel = 'Desktop (100%)';
	private consoleEntries: BrowserConsoleEntry[] = [];

	constructor(
		private readonly extensionUri: vscode.Uri,
		private readonly host: BrowserPreviewHost,
	) { }

	async open(initialUrl?: string): Promise<void> {
		if (initialUrl) {
			const check = validateLocalPreviewUrl(initialUrl);
			if (!check.ok) {
				vscode.window.showWarningMessage(vscode.l10n.t('Blocked non-local preview URL: {0}', check.reason));
				return;
			}
			this.currentUrl = check.normalizedUrl;
		}

		if (this.panel) {
			this.panel.reveal(vscode.ViewColumn.Beside);
			this.postState();
			return;
		}

		const panel = vscode.window.createWebviewPanel(
			'tarot.browserPreview',
			vscode.l10n.t('Tarot Live Preview'),
			vscode.ViewColumn.Beside,
			{
				enableScripts: true,
				retainContextWhenHidden: true,
			},
		);
		panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'icon.png');
		panel.webview.html = this.buildHtml();
		this.panel = panel;

		const msgSub = panel.webview.onDidReceiveMessage((msg: unknown) => {
			if (!msg || typeof msg !== 'object' || typeof (msg as { type?: unknown }).type !== 'string') {
				return;
			}
			void this.handleMessage(msg as Record<string, unknown>).catch(err => {
				this.host.outputChannel.appendLine(`[BrowserPreview] Message handler error: ${err instanceof Error ? err.message : String(err)}`);
			});
		});
		const disposeSub = panel.onDidDispose(() => {
			msgSub.dispose();
			disposeSub.dispose();
			this.panel = undefined;
		});

		this.postState();
	}

	private postState(): void {
		if (!this.panel) {
			return;
		}
		void this.panel.webview.postMessage({
			type: 'state',
			url: this.currentUrl,
			viewportLabel: this.viewportLabel,
			consoleEntries: this.consoleEntries,
		});
	}

	private async handleMessage(msg: Record<string, unknown>): Promise<void> {
		switch (msg.type) {
			case 'ready':
				this.postState();
				break;
			case 'navigate': {
				const rawUrl = typeof msg.url === 'string' ? msg.url : '';
				const check = validateLocalPreviewUrl(rawUrl);
				if (!check.ok) {
					void this.panel?.webview.postMessage({ type: 'error', message: check.reason });
					return;
				}
				this.currentUrl = check.normalizedUrl;
				this.consoleEntries = [];
				this.postState();
				break;
			}
			case 'setViewport':
				if (typeof msg.viewportLabel === 'string') {
					this.viewportLabel = msg.viewportLabel;
				}
				break;
			case 'recordConsole': {
				const level = msg.level === 'warn' || msg.level === 'log' ? msg.level : 'error';
				const message = typeof msg.message === 'string' ? msg.message.trim().slice(0, 2000) : '';
				if (!message) {
					return;
				}
				const source = typeof msg.source === 'string' ? msg.source.slice(0, 200) : undefined;
				this.consoleEntries = [
					...this.consoleEntries.slice(-99),
					{ level, message, source, timestamp: new Date().toISOString() },
				];
				this.postState();
				break;
			}
			case 'clearConsole':
				this.consoleEntries = [];
				this.postState();
				break;
			case 'openExternal': {
				const check = validateLocalPreviewUrl(this.currentUrl);
				if (check.ok) {
					await vscode.env.openExternal(vscode.Uri.parse(check.normalizedUrl));
				}
				break;
			}
			case 'sendToTarot': {
				const manualNote = typeof msg.note === 'string' ? msg.note : undefined;
				const content = formatPreviewDiagnosticForChat(
					this.currentUrl,
					this.viewportLabel,
					this.consoleEntries,
					manualNote,
				);
				await this.host.attachPreviewContext({
					kind: 'url',
					label: `Preview: ${this.currentUrl}`,
					content,
				});
				vscode.window.showInformationMessage(
					vscode.l10n.t('Attached Browser Preview diagnostics ({0} console item(s)) to Tarot composer.', this.consoleEntries.length),
				);
				break;
			}
		}
	}

	private buildHtml(): string {
		const nonce = createNonce();
		const l10n = {
			go: vscode.l10n.t('Go'),
			reload: vscode.l10n.t('Reload'),
			external: vscode.l10n.t('Open in Browser'),
			sendToTarot: vscode.l10n.t('✦ Send to Tarot'),
			consoleTitle: vscode.l10n.t('Console & Runtime Errors'),
			clear: vscode.l10n.t('Clear'),
			addErrorPlaceholder: vscode.l10n.t('Paste a console error or stack trace to attach...'),
			addErrorBtn: vscode.l10n.t('+ Add'),
			emptyConsole: vscode.l10n.t('No console errors captured. Local apps can also post { __tarotConsole: true, level, message } via window.parent.postMessage, or paste an error below.'),
		};
		const l10nJson = JSON.stringify(l10n).replace(/</g, '\\u003c');

		return `<!DOCTYPE html>
<html lang="${escapeHtml(vscode.env.language)}">
<head>
	<meta charset="UTF-8" />
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; frame-src http://localhost:* http://127.0.0.1:* https://localhost:* https://127.0.0.1:* http://[::1]:* https://[::1]:*;" />
	<meta name="viewport" content="width=device-width, initial-scale=1.0" />
	<title>${escapeHtml(vscode.l10n.t('Tarot Live Preview'))}</title>
	<style nonce="${nonce}">
		* { box-sizing: border-box; }
		html, body { margin: 0; padding: 0; height: 100%; background: var(--vscode-editor-background, #0A0A16); color: var(--vscode-foreground, #F2EFE9); font-family: var(--vscode-font-family, sans-serif); font-size: 12.5px; }
		.shell { display: flex; flex-direction: column; height: 100vh; }
		.toolbar { display: flex; align-items: center; gap: 6px; padding: 8px 10px; border-bottom: 1px solid var(--vscode-panel-border, rgba(255,255,255,0.1)); background: var(--vscode-sideBar-background, #0F0B1D); flex-wrap: wrap; }
		.url-input { flex: 1; min-width: 180px; padding: 5px 9px; border-radius: 6px; border: 1px solid var(--vscode-input-border, rgba(255,255,255,0.14)); background: var(--vscode-input-background, rgba(255,255,255,0.05)); color: var(--vscode-input-foreground, inherit); font-size: 12px; }
		.btn { border: 1px solid var(--vscode-panel-border, rgba(255,255,255,0.14)); background: transparent; color: inherit; border-radius: 6px; padding: 4px 9px; cursor: pointer; font-size: 11.5px; }
		.btn:hover, .btn.active { border-color: #8B5CF6; background: rgba(139, 92, 246, 0.16); }
		.btn.primary { background: #8B5CF6; border-color: #8B5CF6; color: #FFFFFF; font-weight: 600; }
		.error-banner { padding: 6px 10px; background: rgba(185, 28, 28, 0.2); border-bottom: 1px solid rgba(248, 113, 113, 0.4); color: #FCA5A5; font-size: 12px; display: none; }
		.error-banner.visible { display: block; }
		.stage { flex: 1; min-height: 0; display: flex; justify-content: center; background: #14121F; overflow: auto; }
		.preview-frame { border: none; width: 100%; height: 100%; background: #FFFFFF; transition: width 0.15s ease; }
		.console-drawer { height: 180px; border-top: 1px solid var(--vscode-panel-border, rgba(255,255,255,0.1)); background: var(--vscode-sideBar-background, #0F0B1D); display: flex; flex-direction: column; }
		.console-header { display: flex; align-items: center; justify-content: space-between; padding: 6px 10px; border-bottom: 1px solid var(--vscode-panel-border, rgba(255,255,255,0.08)); }
		.console-title { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #D4AF37; }
		.console-list { flex: 1; overflow-y: auto; padding: 6px 10px; font-family: var(--vscode-editor-font-family, monospace); font-size: 11.5px; display: flex; flex-direction: column; gap: 4px; }
		.console-empty { color: var(--vscode-descriptionForeground, #9A90B0); font-family: var(--vscode-font-family, sans-serif); }
		.console-row { padding: 4px 6px; border-radius: 4px; border-left: 3px solid #4FD1C5; background: rgba(255,255,255,0.03); white-space: pre-wrap; word-break: break-word; }
		.console-row.error { border-left-color: #F87171; background: rgba(248, 113, 113, 0.08); }
		.console-row.warn { border-left-color: #FBBF24; background: rgba(251, 191, 36, 0.08); }
		.console-input-row { display: flex; gap: 6px; padding: 6px 10px; border-top: 1px solid var(--vscode-panel-border, rgba(255,255,255,0.08)); }
	</style>
</head>
<body>
	<div class="shell">
		<div class="toolbar">
			<input id="url-input" class="url-input" type="url" placeholder="http://localhost:3000" />
			<button id="btn-go" class="btn" type="button">${escapeHtml(l10n.go)}</button>
			<button id="btn-reload" class="btn" type="button" title="${escapeHtml(l10n.reload)}">↻</button>
			<button class="btn vp-btn active" type="button" data-vp="100%" data-label="Desktop (100%)">Desktop</button>
			<button class="btn vp-btn" type="button" data-vp="768px" data-label="Tablet (768px)">Tablet</button>
			<button class="btn vp-btn" type="button" data-vp="390px" data-label="Mobile (390px)">Mobile</button>
			<button id="btn-external" class="btn" type="button" title="${escapeHtml(l10n.external)}">↗</button>
			<button id="btn-send-tarot" class="btn primary" type="button">${escapeHtml(l10n.sendToTarot)}</button>
		</div>
		<div id="error-banner" class="error-banner" role="alert"></div>
		<div class="stage">
			<iframe id="preview-frame" class="preview-frame" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>
		</div>
		<section class="console-drawer">
			<div class="console-header">
				<span id="console-title" class="console-title">${escapeHtml(l10n.consoleTitle)}</span>
				<button id="btn-clear-console" class="btn" type="button">${escapeHtml(l10n.clear)}</button>
			</div>
			<div id="console-list" class="console-list"></div>
			<div class="console-input-row">
				<input id="manual-error-input" class="url-input" type="text" placeholder="${escapeHtml(l10n.addErrorPlaceholder)}" />
				<button id="btn-add-error" class="btn" type="button">${escapeHtml(l10n.addErrorBtn)}</button>
			</div>
		</section>
	</div>
	<script nonce="${nonce}">
		(function () {
			const vscode = acquireVsCodeApi();
			const L10N = ${l10nJson};
			const urlInput = document.getElementById('url-input');
			const frame = document.getElementById('preview-frame');
			const errorBanner = document.getElementById('error-banner');
			const consoleList = document.getElementById('console-list');
			const consoleTitle = document.getElementById('console-title');
			const manualInput = document.getElementById('manual-error-input');
			let currentUrl = '';

			function showBanner(msg) {
				if (!msg) {
					errorBanner.textContent = '';
					errorBanner.classList.remove('visible');
					return;
				}
				errorBanner.textContent = msg;
				errorBanner.classList.add('visible');
			}

			function renderConsole(entries) {
				consoleList.textContent = '';
				consoleTitle.textContent = L10N.consoleTitle + (entries.length ? ' (' + entries.length + ')' : '');
				if (!entries.length) {
					const empty = document.createElement('div');
					empty.className = 'console-empty';
					empty.textContent = L10N.emptyConsole;
					consoleList.appendChild(empty);
					return;
				}
				for (const item of entries) {
					const row = document.createElement('div');
					row.className = 'console-row ' + (item.level || 'error');
					row.textContent = '[' + String(item.level || 'error').toUpperCase() + '] ' + item.message;
					consoleList.appendChild(row);
				}
				consoleList.scrollTop = consoleList.scrollHeight;
			}

			function navigate() {
				showBanner('');
				vscode.postMessage({ type: 'navigate', url: urlInput.value });
			}

			document.getElementById('btn-go').addEventListener('click', navigate);
			urlInput.addEventListener('keydown', e => { if (e.key === 'Enter') { navigate(); } });
			document.getElementById('btn-reload').addEventListener('click', () => {
				if (currentUrl) { frame.src = currentUrl; }
			});
			document.getElementById('btn-external').addEventListener('click', () => {
				vscode.postMessage({ type: 'openExternal' });
			});
			document.getElementById('btn-clear-console').addEventListener('click', () => {
				vscode.postMessage({ type: 'clearConsole' });
			});
			document.getElementById('btn-send-tarot').addEventListener('click', () => {
				vscode.postMessage({ type: 'sendToTarot', note: manualInput.value.trim() || undefined });
				manualInput.value = '';
			});
			document.getElementById('btn-add-error').addEventListener('click', () => {
				const text = manualInput.value.trim();
				if (!text) { return; }
				vscode.postMessage({ type: 'recordConsole', level: 'error', message: text, source: 'manual' });
				manualInput.value = '';
			});
			manualInput.addEventListener('keydown', e => {
				if (e.key === 'Enter') {
					document.getElementById('btn-add-error').click();
				}
			});

			for (const btn of document.querySelectorAll('.vp-btn')) {
				btn.addEventListener('click', () => {
					for (const other of document.querySelectorAll('.vp-btn')) { other.classList.remove('active'); }
					btn.classList.add('active');
					frame.style.width = btn.dataset.vp || '100%';
					vscode.postMessage({ type: 'setViewport', viewportLabel: btn.dataset.label || 'Desktop (100%)' });
				});
			}

			window.addEventListener('message', event => {
				const msg = event.data;
				if (!msg || typeof msg !== 'object') { return; }
				if (msg.__tarotConsole === true && typeof msg.message === 'string') {
					vscode.postMessage({
						type: 'recordConsole',
						level: msg.level === 'warn' || msg.level === 'log' ? msg.level : 'error',
						message: msg.message,
						source: typeof msg.source === 'string' ? msg.source : 'iframe',
					});
					return;
				}
				if (msg.type === 'state') {
					showBanner('');
					urlInput.value = msg.url || '';
					if (msg.url && msg.url !== currentUrl) {
						currentUrl = msg.url;
						frame.src = currentUrl;
					}
					renderConsole(Array.isArray(msg.consoleEntries) ? msg.consoleEntries : []);
				} else if (msg.type === 'error') {
					showBanner(msg.message || 'Invalid URL');
				}
			});

			vscode.postMessage({ type: 'ready' });
		})();
	</script>
</body>
</html>`;
	}

	dispose(): void {
		this.panel?.dispose();
		this.panel = undefined;
		for (const d of this.disposables) {
			d.dispose();
		}
	}
}
