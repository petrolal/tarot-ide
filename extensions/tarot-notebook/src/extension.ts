/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { InteractiveWindowProvider } from './interactiveView';
import { discoverKernels, DiscoveredKernel } from './kernelDiscovery';
import { defaultBridgeScriptPath, KernelSessionManager } from './kernelManager';
import { exportNotebookToHtml, exportNotebookToPython, extractPythonCellAtLine } from './notebookExport';
import { NotebookCellType, NotebookDocumentData, NotebookDocumentModel, NotebookOutput } from './notebookModel';
import { sanitizeNotebookHtml, stripAnsi } from './outputSanitizer';
import { VariableExplorerProvider } from './variableExplorer';

function isSafeModeActive(): boolean {
	return process.env.TAROT_SAFE_MODE === '1' || process.env.TAROT_SAFE_MODE === 'true';
}

class TarotNotebookDocument implements vscode.CustomDocument {
	private readonly _onDidDispose = new vscode.EventEmitter<void>();
	readonly onDidDispose = this._onDidDispose.event;

	private readonly _onDidChange = new vscode.EventEmitter<{
		readonly label: string;
		undo(): void;
		redo(): void;
	}>();
	readonly onDidChange = this._onDidChange.event;

	private readonly _onDidUpdateModel = new vscode.EventEmitter<void>();
	readonly onDidUpdateModel = this._onDidUpdateModel.event;

	readonly model: NotebookDocumentModel;
	readonly kernelManager: KernelSessionManager;
	readonly runningCellIds = new Set<string>();

	constructor(
		readonly uri: vscode.Uri,
		rawText: string,
		bridgePath: string,
	) {
		this.model = new NotebookDocumentModel(rawText);
		this.kernelManager = new KernelSessionManager(bridgePath);
	}

	recordEdit(label: string, before: NotebookDocumentData, after: NotebookDocumentData): void {
		this._onDidChange.fire({
			label,
			undo: () => {
				this.model.replaceData(before);
				this._onDidUpdateModel.fire();
			},
			redo: () => {
				this.model.replaceData(after);
				this._onDidUpdateModel.fire();
			},
		});
		this._onDidUpdateModel.fire();
	}

	notifyUpdated(): void {
		this._onDidUpdateModel.fire();
	}

	async save(): Promise<void> {
		await this.saveAs(this.uri);
	}

	async saveAs(target: vscode.Uri): Promise<void> {
		const encoded = Buffer.from(this.model.toJsonString(), 'utf8');
		await vscode.workspace.fs.writeFile(target, encoded);
	}

	async revert(): Promise<void> {
		const bytes = await vscode.workspace.fs.readFile(this.uri);
		this.model.replaceData(new NotebookDocumentModel(Buffer.from(bytes).toString('utf8')).getData());
		this._onDidUpdateModel.fire();
	}

	dispose(): void {
		this.kernelManager.dispose();
		this._onDidDispose.fire();
		this._onDidDispose.dispose();
		this._onDidChange.dispose();
		this._onDidUpdateModel.dispose();
	}
}

function serializeOutputsForWebview(outputs: readonly NotebookOutput[] | undefined): unknown[] {
	if (!outputs) {
		return [];
	}
	return outputs.map(out => {
		const rec = out as Record<string, unknown>;
		if (rec.output_type === 'stream') {
			return { ...rec, cleanText: stripAnsi(String(rec.text ?? '')) };
		}
		if (rec.output_type === 'error') {
			const tb = Array.isArray(rec.traceback) ? rec.traceback.map(String).join('\n') : '';
			return { ...rec, cleanTraceback: stripAnsi(tb || `${rec.ename}: ${rec.evalue}`) };
		}
		if (rec.data && typeof rec.data === 'object') {
			const data = { ...(rec.data as Record<string, unknown>) };
			if (typeof data['text/html'] === 'string') {
				data['text/html'] = sanitizeNotebookHtml(data['text/html']);
			}
			return { ...rec, data };
		}
		return rec;
	});
}

export class TarotNotebookEditorProvider implements vscode.CustomEditorProvider<TarotNotebookDocument> {
	private readonly _onDidChangeCustomDocument = new vscode.EventEmitter<vscode.CustomDocumentEditEvent<TarotNotebookDocument>>();
	readonly onDidChangeCustomDocument = this._onDidChangeCustomDocument.event;

	private readonly openDocs = new Set<TarotNotebookDocument>();
	private activeDoc: TarotNotebookDocument | undefined;

	constructor(
		private readonly extensionUri: vscode.Uri,
		private readonly bridgePath: string,
		private readonly onKernelStateChanged: () => void,
	) {}

	getActiveDocument(): TarotNotebookDocument | undefined {
		return this.activeDoc ?? [...this.openDocs][0];
	}

	async openCustomDocument(uri: vscode.Uri): Promise<TarotNotebookDocument> {
		const bytes = await vscode.workspace.fs.readFile(uri);
		const doc = new TarotNotebookDocument(uri, Buffer.from(bytes).toString('utf8'), this.bridgePath);
		this.openDocs.add(doc);
		this.activeDoc = doc;

		const sub = doc.onDidChange(e => {
			this._onDidChangeCustomDocument.fire({
				document: doc,
				label: e.label,
				undo: e.undo,
				redo: e.redo,
			});
		});
		doc.onDidDispose(() => {
			sub.dispose();
			this.openDocs.delete(doc);
			if (this.activeDoc === doc) {
				this.activeDoc = [...this.openDocs][0];
			}
		});
		return doc;
	}

	async resolveCustomEditor(
		document: TarotNotebookDocument,
		webviewPanel: vscode.WebviewPanel,
	): Promise<void> {
		this.activeDoc = document;
		webviewPanel.onDidChangeViewState(e => {
			if (e.webviewPanel.active) {
				this.activeDoc = document;
			}
		});

		webviewPanel.webview.options = {
			enableScripts: true,
			localResourceRoots: [
				vscode.Uri.joinPath(this.extensionUri, 'media'),
				vscode.Uri.joinPath(this.extensionUri, 'webview-out'),
			],
		};
		webviewPanel.webview.html = this.getWebviewHtml(webviewPanel.webview);

		const pushState = (): void => {
			const data = document.model.getData();
			void webviewPanel.webview.postMessage({
				type: 'state',
				cells: data.cells.map(c => ({
					id: c.id,
					cell_type: c.cell_type,
					source: c.source,
					execution_count: c.execution_count ?? null,
					outputs: serializeOutputsForWebview(c.outputs),
				})),
				kernel: document.kernelManager.getActiveKernel() ?? null,
				trusted: vscode.workspace.isTrusted,
				safeMode: isSafeModeActive(),
				runningCellIds: [...document.runningCellIds],
			});
		};

		const modelSub = document.onDidUpdateModel(() => pushState());
		const trustSub = vscode.workspace.onDidGrantWorkspaceTrust(() => pushState());
		webviewPanel.onDidDispose(() => {
			modelSub.dispose();
			trustSub.dispose();
		});

		webviewPanel.webview.onDidReceiveMessage(async (msg: Record<string, unknown>) => {
			const type = typeof msg.type === 'string' ? msg.type : '';
			if (type === 'ready') {
				pushState();
			} else if (type === 'insertCell') {
				const idx = typeof msg.index === 'number' ? msg.index : document.model.getData().cells.length;
				const cellType: NotebookCellType = msg.cellType === 'markdown' ? 'markdown' : 'code';
				const { prev } = document.model.insertCell(idx, cellType, '');
				document.recordEdit('Insert Cell', prev, document.model.getData());
			} else if (type === 'deleteCell' && typeof msg.cellId === 'string') {
				const { deleted, prev } = document.model.deleteCell(msg.cellId);
				if (deleted) {
					document.recordEdit('Delete Cell', prev, document.model.getData());
				}
			} else if (type === 'moveCell' && typeof msg.cellId === 'string') {
				const delta = msg.delta === -1 ? -1 : 1;
				const { moved, prev } = document.model.moveCell(msg.cellId, delta);
				if (moved) {
					document.recordEdit('Move Cell', prev, document.model.getData());
				}
			} else if (type === 'updateCellSource' && typeof msg.cellId === 'string' && typeof msg.source === 'string') {
				const { updated, prev } = document.model.updateCellSource(msg.cellId, msg.source);
				if (updated) {
					document.recordEdit('Edit Cell', prev, document.model.getData());
				}
			} else if (type === 'clearAllOutputs') {
				const { cleared, prev } = document.model.clearAllOutputs();
				if (cleared) {
					document.recordEdit('Clear Outputs', prev, document.model.getData());
				}
			} else if (type === 'selectKernel') {
				await this.promptAndStartKernel(document);
				pushState();
			} else if (type === 'restartKernel') {
				await document.kernelManager.restart();
				pushState();
			} else if (type === 'interruptKernel') {
				await document.kernelManager.interrupt();
				pushState();
			} else if (type === 'runCell' && typeof msg.cellId === 'string') {
				await this.runSingleCell(document, msg.cellId);
				pushState();
			} else if (type === 'runAll') {
				for (const c of document.model.getData().cells) {
					if (c.cell_type === 'code') {
						await this.runSingleCell(document, c.id);
					}
				}
				pushState();
			} else if (type === 'complete' && typeof msg.cellId === 'string' && typeof msg.code === 'string') {
				const cursorPos = typeof msg.cursorPos === 'number' ? msg.cursorPos : msg.code.length;
				const res = await document.kernelManager.complete(msg.code, cursorPos);
				void webviewPanel.webview.postMessage({
					type: 'completeResult',
					cellId: msg.cellId,
					matches: res.matches,
					cursorStart: res.cursorStart,
					cursorEnd: res.cursorEnd,
				});
			} else if (type === 'exportPython') {
				await vscode.commands.executeCommand('tarot.notebook.exportPython');
			} else if (type === 'agentAction' && typeof msg.cellId === 'string') {
				const cell = document.model.getData().cells.find(c => c.id === msg.cellId);
				if (cell) {
					const prompt = `Fix or improve this notebook ${cell.cell_type} cell:\n\n\`\`\`python\n${cell.source}\n\`\`\``;
					await vscode.env.clipboard.writeText(prompt);
					void vscode.window.showInformationMessage('Cell prompt copied for Tarot Agent.');
				}
			}
		});
	}

	async promptAndStartKernel(document: TarotNotebookDocument): Promise<DiscoveredKernel | undefined> {
		if (!vscode.workspace.isTrusted || isSafeModeActive()) {
			void vscode.window.showWarningMessage('Kernel execution is disabled in untrusted workspaces or Safe Mode.');
			return undefined;
		}
		const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		const kernels = await discoverKernels({
			workspaceRoot: wsRoot,
			trusted: vscode.workspace.isTrusted,
			safeMode: isSafeModeActive(),
		});
		const picked = await vscode.window.showQuickPick(
			kernels.map(k => ({ label: k.label, description: k.source, detail: k.detail, kernel: k })),
			{ placeHolder: 'Select a Python / Jupyter kernel' },
		);
		if (!picked) {
			return undefined;
		}
		try {
			await document.kernelManager.startLocal(picked.kernel, path.dirname(document.uri.fsPath));
			this.onKernelStateChanged();
			return picked.kernel;
		} catch (err) {
			void vscode.window.showErrorMessage(`Failed to start kernel: ${err instanceof Error ? err.message : String(err)}`);
			return undefined;
		}
	}

	private async ensureKernelRunning(document: TarotNotebookDocument): Promise<boolean> {
		if (!vscode.workspace.isTrusted || isSafeModeActive()) {
			void vscode.window.showWarningMessage('Cannot execute cells in an untrusted workspace or Safe Mode.');
			return false;
		}
		if (document.kernelManager.isRunning()) {
			return true;
		}
		const selected = await this.promptAndStartKernel(document);
		return Boolean(selected);
	}

	private async runSingleCell(document: TarotNotebookDocument, cellId: string): Promise<void> {
		const cell = document.model.getData().cells.find(c => c.id === cellId);
		if (!cell || cell.cell_type !== 'code') {
			return;
		}
		if (!(await this.ensureKernelRunning(document))) {
			return;
		}
		document.runningCellIds.add(cellId);
		const streamed: NotebookOutput[] = [];
		document.model.updateCellExecution(cellId, cell.execution_count ?? null, []);
		document.notifyUpdated();
		try {
			const res = await document.kernelManager.execute(cell.source, out => {
				streamed.push(out);
				document.model.updateCellExecution(cellId, cell.execution_count ?? null, [...streamed]);
				document.notifyUpdated();
			});
			document.model.updateCellExecution(cellId, res.executionCount, res.outputs);
		} catch (err) {
			document.model.updateCellExecution(cellId, cell.execution_count ?? null, [
				...streamed,
				{
					output_type: 'error',
					ename: 'KernelError',
					evalue: err instanceof Error ? err.message : String(err),
					traceback: [],
				},
			]);
		} finally {
			document.runningCellIds.delete(cellId);
			document.notifyUpdated();
			this.onKernelStateChanged();
		}
	}

	saveCustomDocument(document: TarotNotebookDocument): Thenable<void> {
		return document.save();
	}

	saveCustomDocumentAs(document: TarotNotebookDocument, destination: vscode.Uri): Thenable<void> {
		return document.saveAs(destination);
	}

	revertCustomDocument(document: TarotNotebookDocument): Thenable<void> {
		return document.revert();
	}

	backupCustomDocument(): Thenable<vscode.CustomDocumentBackup> {
		return Promise.resolve({ id: 'noop', delete: () => undefined });
	}

	private getWebviewHtml(webview: vscode.Webview): string {
		const nonce = crypto.randomBytes(16).toString('base64');
		const cssUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'notebook.css'));
		const jsUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'notebook.js'));
		const mermaidJsUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'webview-out', 'mermaid.js'));
		return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'nonce-${nonce}' 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${webview.cspSource} data:;"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<link rel="stylesheet" href="${cssUri}"/>
<title>Tarot Notebook</title>
</head>
<body>
<div id="app"></div>
<script nonce="${nonce}" src="${mermaidJsUri}"></script>
<script nonce="${nonce}" src="${jsUri}"></script>
</body>
</html>`;
	}
}

export function activate(context: vscode.ExtensionContext): void {
	const bridgePath = defaultBridgeScriptPath(context.extensionPath);
	let interactiveKernel: KernelSessionManager | undefined;
	let varExplorer: VariableExplorerProvider;

	const provider = new TarotNotebookEditorProvider(context.extensionUri, bridgePath, () => {
		void varExplorer.refresh();
	});

	varExplorer = new VariableExplorerProvider(() => provider.getActiveDocument()?.kernelManager ?? interactiveKernel);

	const interactiveProvider = new InteractiveWindowProvider(async code => {
		if (!vscode.workspace.isTrusted || isSafeModeActive()) {
			return {
				status: 'error',
				executionCount: null,
				outputs: [{ output_type: 'error', ename: 'TrustError', evalue: 'Untrusted workspace or Safe Mode', traceback: [] }],
			};
		}
		const activeDoc = provider.getActiveDocument();
		const mgr = activeDoc?.kernelManager ?? (interactiveKernel ??= new KernelSessionManager(bridgePath));
		if (!mgr.isRunning()) {
			const wsRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
			const kernels = await discoverKernels({ workspaceRoot: wsRoot, trusted: vscode.workspace.isTrusted });
			if (kernels.length === 0) {
				throw new Error('No Python kernel found.');
			}
			await mgr.startLocal(kernels[0], wsRoot);
		}
		const res = await mgr.execute(code);
		void varExplorer.refresh();
		return res;
	});

	context.subscriptions.push(
		vscode.window.registerCustomEditorProvider('tarot.notebookEditor', provider, {
			webviewOptions: { retainContextWhenHidden: true },
		}),
		vscode.window.registerTreeDataProvider('tarotNotebook.variables', varExplorer),
		vscode.window.registerWebviewViewProvider('tarotNotebook.interactive', interactiveProvider),
		vscode.commands.registerCommand('tarot.notebook.refreshVariables', () => varExplorer.refresh()),
		vscode.commands.registerCommand('tarot.notebook.selectKernel', async () => {
			const doc = provider.getActiveDocument();
			if (doc) {
				await provider.promptAndStartKernel(doc);
			}
		}),
		vscode.commands.registerCommand('tarot.notebook.restartKernel', async () => {
			await provider.getActiveDocument()?.kernelManager.restart();
		}),
		vscode.commands.registerCommand('tarot.notebook.interruptKernel', async () => {
			await provider.getActiveDocument()?.kernelManager.interrupt();
		}),
		vscode.commands.registerCommand('tarot.notebook.connectRemoteServer', async () => {
			if (!vscode.workspace.isTrusted || isSafeModeActive()) {
				void vscode.window.showWarningMessage('Remote Jupyter connections are disabled in untrusted workspaces or Safe Mode.');
				return;
			}
			const doc = provider.getActiveDocument();
			if (!doc) {
				return;
			}
			const url = await vscode.window.showInputBox({ prompt: 'Enter Jupyter Server URL (e.g. http://localhost:8888)' });
			if (!url) {
				return;
			}
			const token = await vscode.window.showInputBox({ prompt: 'Enter Jupyter token (optional)', password: true });
			await doc.kernelManager.connectRemote(url, token || undefined);
			doc.notifyUpdated();
			void varExplorer.refresh();
		}),
		vscode.commands.registerCommand('tarot.notebook.exportPython', async () => {
			const doc = provider.getActiveDocument();
			if (!doc) {
				return;
			}
			const target = doc.uri.fsPath.replace(/\.ipynb$/i, '.py');
			await fs.writeFile(target, exportNotebookToPython(doc.model.getData()), 'utf8');
			void vscode.window.showInformationMessage(`Exported to ${path.basename(target)}`);
		}),
		vscode.commands.registerCommand('tarot.notebook.exportHtml', async () => {
			const doc = provider.getActiveDocument();
			if (!doc) {
				return;
			}
			const target = doc.uri.fsPath.replace(/\.ipynb$/i, '.html');
			await fs.writeFile(target, exportNotebookToHtml(doc.model.getData(), path.basename(doc.uri.fsPath)), 'utf8');
			void vscode.window.showInformationMessage(`Exported to ${path.basename(target)}`);
		}),
		vscode.commands.registerCommand('tarot.notebook.runPythonCell', async () => {
			const editor = vscode.window.activeTextEditor;
			if (!editor) {
				return;
			}
			const slice = extractPythonCellAtLine(editor.document.getText(), editor.selection.active.line);
			if (slice.code) {
				await vscode.commands.executeCommand('tarotNotebook.interactive.focus');
				await interactiveProvider.runAndAppend(slice.code);
			}
		}),
		vscode.commands.registerCommand('tarot.notebook.openInteractiveWindow', () =>
			vscode.commands.executeCommand('tarotNotebook.interactive.focus'),
		),
		{ dispose: () => interactiveKernel?.dispose() },
	);
}

export function deactivate(): void {}
