/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { KernelSessionManager, KernelVariable } from './kernelManager';

class VariableTreeItem extends vscode.TreeItem {
	constructor(variable: KernelVariable) {
		super(variable.name, vscode.TreeItemCollapsibleState.None);
		this.description = `${variable.type}: ${variable.value}`;
		this.tooltip = `${variable.name} (${variable.type})\n${variable.value}`;
		this.iconPath = new vscode.ThemeIcon('symbol-variable');
	}
}

export class VariableExplorerProvider implements vscode.TreeDataProvider<VariableTreeItem> {
	private readonly _onDidChangeTreeData = new vscode.EventEmitter<VariableTreeItem | undefined>();
	readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
	private variables: KernelVariable[] = [];

	constructor(private readonly getActiveKernelManager: () => KernelSessionManager | undefined) {}

	async refresh(): Promise<void> {
		const mgr = this.getActiveKernelManager();
		if (!mgr || !mgr.isRunning()) {
			this.variables = [];
		} else {
			try {
				this.variables = await mgr.listVariables();
			} catch {
				this.variables = [];
			}
		}
		this._onDidChangeTreeData.fire(undefined);
	}

	getTreeItem(element: VariableTreeItem): vscode.TreeItem {
		return element;
	}

	getChildren(): VariableTreeItem[] {
		return this.variables.map(v => new VariableTreeItem(v));
	}
}
