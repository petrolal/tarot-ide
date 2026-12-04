/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

// Plain `require` on purpose — see `vscodeTestShim.ts` for why `import * as nodeModule` breaks
// `Module._load` patching (TS's `__importStar` freezes the module into getter-only properties).
import nodeModule = require('node:module');

/**
 * TD-45: a fuller `vscode` stub than `vscodeTestShim.ts`'s (which only covers `l10n.t` for the
 * adapters), sufficient to construct and `dispose()` the TreeDataProvider / service classes in
 * `views/*.ts` and `permissions/permissionsService.ts` under plain `node --test`, outside the
 * extension host. It intentionally implements only what those constructors/dispose() paths
 * touch — not a faithful full API surface — and tracks every `FileSystemWatcher` and
 * `Disposable` it hands out so dispose tests can assert they were actually disposed, and every
 * `setTimeout`/`setInterval` handle so tests can assert timers were actually cleared.
 */

export interface TrackedDisposable {
	dispose(): void;
	readonly disposed: boolean;
}

export const trackedDisposables: TrackedDisposable[] = [];
export const trackedWatchers: FakeFileSystemWatcher[] = [];

export function resetVscodeMockTracking(): void {
	trackedDisposables.length = 0;
	trackedWatchers.length = 0;
}

function makeTrackedDisposable(onDispose?: () => void): TrackedDisposable {
	let disposed = false;
	const d: TrackedDisposable = {
		dispose() {
			if (!disposed) {
				disposed = true;
				onDispose?.();
			}
		},
		get disposed() {
			return disposed;
		},
	};
	trackedDisposables.push(d);
	return d;
}

class FakeEventEmitter<T> {
	private readonly listeners = new Set<(value: T) => void>();
	readonly event = (listener: (value: T) => void): TrackedDisposable => {
		this.listeners.add(listener);
		return makeTrackedDisposable(() => this.listeners.delete(listener));
	};
	fire(value: T): void {
		for (const listener of [...this.listeners]) {
			listener(value);
		}
	}
	dispose(): void {
		this.listeners.clear();
	}
}

class FakeDisposable {
	private disposed = false;
	constructor(private readonly callback?: () => void) { }
	dispose(): void {
		if (!this.disposed) {
			this.disposed = true;
			this.callback?.();
		}
	}
	static from(...disposables: Array<{ dispose(): void }>): FakeDisposable {
		return new FakeDisposable(() => { for (const d of disposables) { d.dispose(); } });
	}
}

export interface FakeFileSystemWatcher extends TrackedDisposable {
	onDidCreate(listener: (uri: unknown) => void): TrackedDisposable;
	onDidChange(listener: (uri: unknown) => void): TrackedDisposable;
	onDidDelete(listener: (uri: unknown) => void): TrackedDisposable;
}

function makeFakeWatcher(): FakeFileSystemWatcher {
	let disposed = false;
	const watcher: FakeFileSystemWatcher = {
		onDidCreate: () => makeTrackedDisposable(),
		onDidChange: () => makeTrackedDisposable(),
		onDidDelete: () => makeTrackedDisposable(),
		dispose() {
			disposed = true;
		},
		get disposed() {
			return disposed;
		},
	};
	trackedWatchers.push(watcher);
	return watcher;
}

class FakeTreeItem {
	description: unknown;
	tooltip: unknown;
	iconPath: unknown;
	command: unknown;
	contextValue: unknown;
	constructor(public label: unknown, public collapsibleState: unknown) { }
}

class FakeThemeIcon {
	constructor(public id: string, public color?: unknown) { }
}

class FakeThemeColor {
	constructor(public id: string) { }
}

class FakeRelativePattern {
	constructor(public base: unknown, public pattern: string) { }
}

const FakeUri = {
	file(fsPath: string) {
		return { fsPath, scheme: 'file', toString: () => fsPath };
	},
	joinPath(base: { fsPath: string }, ...parts: string[]) {
		return { fsPath: [base.fsPath, ...parts].join('/'), scheme: 'file', toString: () => [base.fsPath, ...parts].join('/') };
	},
};

class FakeCancellationTokenSource {
	private readonly emitter = new FakeEventEmitter<void>();
	readonly token = {
		isCancellationRequested: false,
		onCancellationRequested: this.emitter.event,
	};
	cancel(): void {
		this.token.isCancellationRequested = true;
		this.emitter.fire();
	}
	dispose(): void {
		this.emitter.dispose();
	}
}

export function makeFakeWebviewPanel() {
	let disposed = false;
	const disposeCallbacks: Array<() => void> = [];
	return {
		title: '',
		iconPath: undefined as unknown,
		webview: {
			html: '',
			cspSource: 'self',
			options: {},
			onDidReceiveMessage: () => makeTrackedDisposable(),
			postMessage: async () => true,
			asWebviewUri: (uri: unknown) => uri,
		},
		onDidDispose(cb: () => void) {
			disposeCallbacks.push(cb);
			return makeTrackedDisposable();
		},
		reveal() { /* no-op */ },
		dispose() {
			if (disposed) {
				return;
			}
			disposed = true;
			for (const cb of [...disposeCallbacks]) {
				cb();
			}
		},
		get disposed() {
			return disposed;
		},
	};
}

export function makeFakeWebviewView() {
	let disposed = false;
	const disposeCallbacks: Array<() => void> = [];
	const messageListeners: Array<(msg: unknown) => void> = [];
	return {
		webview: {
			options: {},
			html: '',
			onDidReceiveMessage(cb: (msg: unknown) => void) {
				messageListeners.push(cb);
				return makeTrackedDisposable(() => {
					const i = messageListeners.indexOf(cb);
					if (i >= 0) { messageListeners.splice(i, 1); }
				});
			},
			postMessage: async () => true,
			asWebviewUri: (uri: unknown) => uri,
		},
		onDidDispose(cb: () => void) {
			disposeCallbacks.push(cb);
			return makeTrackedDisposable();
		},
		visible: true,
		/** Simulates VS Code tearing down the view (e.g. the sidebar panel closing). */
		fireDispose() {
			if (!disposed) {
				disposed = true;
				for (const cb of [...disposeCallbacks]) {
					cb();
				}
			}
		},
		get disposed() {
			return disposed;
		},
	};
}

function formatL10n(message: string, ...args: unknown[]): string {
	return message.replace(/\{(\d+)\}/g, (match, index) => {
		const value = args[Number(index)];
		return value === undefined ? match : String(value);
	});
}

const sharedEmitters = {
	grantWorkspaceTrust: new FakeEventEmitter<void>(),
	changeConfiguration: new FakeEventEmitter<unknown>(),
	changeWorkspaceFolders: new FakeEventEmitter<unknown>(),
	saveTextDocument: new FakeEventEmitter<unknown>(),
	changeActiveTextEditor: new FakeEventEmitter<unknown>(),
	changeTextEditorSelection: new FakeEventEmitter<unknown>(),
};

export const vscodeMock = {
	EventEmitter: FakeEventEmitter,
	Disposable: FakeDisposable,
	TreeItem: FakeTreeItem,
	TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
	ThemeIcon: FakeThemeIcon,
	ThemeColor: FakeThemeColor,
	RelativePattern: FakeRelativePattern,
	Uri: FakeUri,
	ViewColumn: { Active: -1 },
	CancellationTokenSource: FakeCancellationTokenSource,
	l10n: { t: formatL10n },
	env: { language: 'en' },
	workspace: {
		workspaceFolders: undefined as unknown,
		isTrusted: true,
		createFileSystemWatcher: () => makeFakeWatcher(),
		onDidGrantWorkspaceTrust: sharedEmitters.grantWorkspaceTrust.event,
		onDidChangeConfiguration: sharedEmitters.changeConfiguration.event,
		onDidChangeWorkspaceFolders: sharedEmitters.changeWorkspaceFolders.event,
		onDidSaveTextDocument: sharedEmitters.saveTextDocument.event,
		getConfiguration: () => ({ get: (_key: string, def?: unknown) => def }),
		openTextDocument: async () => ({}),
	},
	window: {
		activeTextEditor: undefined as unknown,
		visibleTextEditors: [] as unknown[],
		showInformationMessage: async () => undefined,
		showWarningMessage: async () => undefined,
		onDidChangeActiveTextEditor: sharedEmitters.changeActiveTextEditor.event,
		onDidChangeTextEditorSelection: sharedEmitters.changeTextEditorSelection.event,
		createWebviewPanel: () => makeFakeWebviewPanel(),
		createOutputChannel: () => ({ appendLine() { /* no-op */ } }),
		registerWebviewViewProvider: () => makeTrackedDisposable(),
		registerTreeDataProvider: () => makeTrackedDisposable(),
	},
	commands: {
		registerCommand: () => makeTrackedDisposable(),
		executeCommand: async () => undefined,
	},
};

interface LegacyModuleLoader {
	_load(request: string, parent: unknown, isMain: boolean): unknown;
}

const moduleLoader = nodeModule as unknown as LegacyModuleLoader;
if (moduleLoader._load.name !== 'tarotVscodeViewShimLoad') {
	const originalLoad = moduleLoader._load;
	function tarotVscodeViewShimLoad(request: string, parent: unknown, isMain: boolean): unknown {
		if (request === 'vscode') {
			return vscodeMock;
		}
		return originalLoad.call(moduleLoader, request, parent, isMain);
	}
	moduleLoader._load = tarotVscodeViewShimLoad;
}
