/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { KernelExecuteResult } from './kernelManager';
import { NotebookOutput } from './notebookModel';
import { stripAnsi } from './outputSanitizer';

export interface InteractiveEntry {
	readonly code: string;
	readonly executionCount: number | null;
	readonly outputs: readonly NotebookOutput[];
}

export class InteractiveWindowProvider implements vscode.WebviewViewProvider {
	private view: vscode.WebviewView | undefined;
	private entries: InteractiveEntry[] = [];

	constructor(private readonly onRunCode: (code: string) => Promise<KernelExecuteResult>) {}

	resolveWebviewView(webviewView: vscode.WebviewView): void {
		this.view = webviewView;
		webviewView.webview.options = { enableScripts: true };
		webviewView.webview.html = this.buildHtml(webviewView.webview);
		webviewView.webview.onDidReceiveMessage(async (msg: { type?: string; code?: string }) => {
			if (msg?.type === 'run' && typeof msg.code === 'string' && msg.code.trim()) {
				await this.runAndAppend(msg.code);
			} else if (msg?.type === 'clear') {
				this.entries = [];
				this.postEntries();
			}
		});
		this.postEntries();
	}

	async runAndAppend(code: string): Promise<void> {
		const res = await this.onRunCode(code);
		this.entries.push({
			code,
			executionCount: res.executionCount,
			outputs: res.outputs,
		});
		this.postEntries();
	}

	private postEntries(): void {
		const sanitized = this.entries.map(e => ({
			code: e.code,
			executionCount: e.executionCount,
			outputs: e.outputs.map(out => {
				const rec = out as Record<string, unknown>;
				if (rec.output_type === 'stream') {
					return { ...rec, cleanText: stripAnsi(String(rec.text ?? '')) };
				}
				if (rec.output_type === 'error') {
					const tb = Array.isArray(rec.traceback) ? rec.traceback.map(String).join('\n') : '';
					return { ...rec, cleanTraceback: stripAnsi(tb || `${rec.ename}: ${rec.evalue}`) };
				}
				return rec;
			}),
		}));
		void this.view?.webview.postMessage({ type: 'entries', entries: sanitized });
	}

	private buildHtml(webview: vscode.Webview): string {
		const nonce = crypto.randomBytes(16).toString('base64');
		return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:;"/>
<style nonce="${nonce}">
body { margin: 0; padding: 10px; font-family: var(--vscode-font-family, sans-serif); color: var(--vscode-editor-foreground); background: var(--vscode-panel-background); }
.hdr { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
.btn { padding: 4px 10px; border-radius: 5px; border: 1px solid var(--vscode-widget-border); background: var(--vscode-button-background); color: var(--vscode-button-foreground); cursor: pointer; font-size: 12px; }
.entry { margin-bottom: 10px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--vscode-widget-border); background: var(--vscode-editor-background); }
pre { margin: 0; white-space: pre-wrap; font-family: var(--vscode-editor-font-family, monospace); font-size: 12.5px; }
.out { margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--vscode-widget-border); }
.err { color: var(--vscode-errorForeground, #F87171); }
.input-row { display: flex; gap: 6px; margin-top: 10px; }
textarea { flex: 1; min-height: 44px; padding: 6px; border-radius: 6px; border: 1px solid var(--vscode-widget-border); background: var(--vscode-input-background); color: var(--vscode-input-foreground); font-family: var(--vscode-editor-font-family, monospace); }
</style>
</head>
<body>
<div class="hdr"><strong>Tarot Interactive Python</strong><button id="clr" class="btn">Clear</button></div>
<div id="list"></div>
<div class="input-row"><textarea id="inp" placeholder="Type Python and press Shift+Enter..."></textarea><button id="run" class="btn">Run</button></div>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const list = document.getElementById('list');
const inp = document.getElementById('inp');
document.getElementById('clr').onclick = () => vscode.postMessage({ type: 'clear' });
document.getElementById('run').onclick = () => { if (inp.value.trim()) { vscode.postMessage({ type: 'run', code: inp.value }); inp.value = ''; } };
inp.onkeydown = e => { if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); document.getElementById('run').click(); } };
window.addEventListener('message', ev => {
  if (ev.data?.type !== 'entries') return;
  list.textContent = '';
  for (const item of ev.data.entries || []) {
    const card = document.createElement('div');
    card.className = 'entry';
    const codePre = document.createElement('pre');
    codePre.textContent = (item.executionCount != null ? '[' + item.executionCount + '] ' : '') + item.code;
    card.appendChild(codePre);
    for (const out of item.outputs || []) {
      const box = document.createElement('div');
      box.className = 'out';
      if (out.output_type === 'stream') {
        const p = document.createElement('pre'); p.textContent = out.cleanText || ''; box.appendChild(p);
      } else if (out.output_type === 'error') {
        const p = document.createElement('pre'); p.className = 'err'; p.textContent = out.cleanTraceback || ''; box.appendChild(p);
      } else if (out.data?.['text/plain']) {
        const p = document.createElement('pre'); p.textContent = out.data['text/plain']; box.appendChild(p);
      }
      card.appendChild(box);
    }
    list.appendChild(card);
  }
});
</script>
</body>
</html>`;
	}
}
