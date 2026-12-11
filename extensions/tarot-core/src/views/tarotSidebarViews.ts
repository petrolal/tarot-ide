/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'node:path';
import * as vscode from 'vscode';
import { AgentRuntimeManager } from '../agents/runtimeManager';
import { AgentStatus } from '../agents/types';
import { DiscoveredHookFile, TarotHookEngine } from '../hooks/hookEngine';
import { HookDefinition } from '../hooks/hookTypes';
import { McpCatalogDiscoveryResult, McpCatalogEntry, TarotMcpCatalogService } from '../mcp/mcpCatalogService';
import { McpDeferredOAuthManager, McpServerConfig, TarotMcpConfigService } from '../mcp/mcpConfigService';
import { getSddFrameworkLabel, getSddWatchGlobs } from '../interop/sddAdapter';
import { isTarotSafeModeActive } from '../permissions/safeMode';
import { TarotSpecService } from '../specs/specService';
import { SteeringDocument, TarotSteeringService } from '../steering/steeringService';

export function getWorkspaceRoot(): string | undefined {
	return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

export function arcanaIcon(extensionUri: vscode.Uri, fileName: string): { light: vscode.Uri; dark: vscode.Uri } {
	return {
		light: vscode.Uri.joinPath(extensionUri, 'icons', 'arcana', 'light', fileName),
		dark: vscode.Uri.joinPath(extensionUri, 'icons', 'arcana', fileName),
	};
}

export class SimpleTreeItem extends vscode.TreeItem {
	constructor(
		label: string,
		collapsibleState: vscode.TreeItemCollapsibleState,
		readonly resourcePath?: string,
		readonly children?: SimpleTreeItem[],
	) {
		super(label, collapsibleState);
	}
}

export abstract class BaseTarotTreeProvider implements vscode.TreeDataProvider<SimpleTreeItem>, vscode.Disposable {
	protected readonly _onDidChangeTreeData = new vscode.EventEmitter<SimpleTreeItem | undefined>();
	readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
	protected readonly disposables: vscode.Disposable[] = [];
	private refreshTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(watchGlobs: readonly string[]) {
		this.disposables.push(
			this._onDidChangeTreeData,
			vscode.workspace.onDidGrantWorkspaceTrust(() => this.refresh()),
		);
		for (const glob of watchGlobs) {
			const watcher = vscode.workspace.createFileSystemWatcher(glob);
			this.disposables.push(
				watcher,
				watcher.onDidCreate(() => this.scheduleRefresh()),
				watcher.onDidChange(() => this.scheduleRefresh()),
				watcher.onDidDelete(() => this.scheduleRefresh()),
			);
		}
	}

	private scheduleRefresh(): void {
		if (this.refreshTimer) {
			clearTimeout(this.refreshTimer);
		}
		this.refreshTimer = setTimeout(() => {
			this.refreshTimer = undefined;
			this.refresh();
		}, 200);
	}

	refresh(): void {
		this._onDidChangeTreeData.fire(undefined);
	}

	getTreeItem(element: SimpleTreeItem): vscode.TreeItem {
		return element;
	}

	abstract getChildren(element?: SimpleTreeItem): Promise<SimpleTreeItem[]>;

	dispose(): void {
		if (this.refreshTimer) {
			clearTimeout(this.refreshTimer);
			this.refreshTimer = undefined;
		}
		for (const d of this.disposables) {
			d.dispose();
		}
	}
}

export class LocalAgentsTreeProvider implements vscode.TreeDataProvider<AgentStatus>, vscode.Disposable {
	private readonly _onDidChangeTreeData = new vscode.EventEmitter<AgentStatus | undefined>();
	readonly onDidChangeTreeData = this._onDidChangeTreeData.event;
	private readonly disposables: vscode.Disposable[] = [];

	constructor(
		private readonly runtimeManager: AgentRuntimeManager,
		private readonly extensionUri: vscode.Uri,
	) {
		this.disposables.push(
			this._onDidChangeTreeData,
			this.runtimeManager.onDidChangeAgents(() => this._onDidChangeTreeData.fire(undefined)),
			this.runtimeManager.onDidChangeActiveAgent(() => this._onDidChangeTreeData.fire(undefined)),
		);
	}

	getTreeItem(status: AgentStatus): vscode.TreeItem {
		const isActive = status.id === this.runtimeManager.getActiveAgentId();
		const item = new vscode.TreeItem(status.displayName, vscode.TreeItemCollapsibleState.None);
		item.description = status.available
			? `${isActive ? vscode.l10n.t('★ Active · ') : ''}${status.version ?? vscode.l10n.t('installed')}`
			: vscode.l10n.t('Not installed');
		item.tooltip = status.available
			? `${status.displayName}\n${vscode.l10n.t('Path: {0}', status.resolvedPath ?? status.binary)}\n${vscode.l10n.t('Version: {0}', status.version ?? 'ok')}`
				+ (status.versionWarning ? `\n${vscode.l10n.t('⚠ {0}', status.versionWarning)}` : '')
			: `${vscode.l10n.t('{0} not found on PATH.', status.displayName)}\n${status.installHint ?? ''}`;
		item.iconPath = status.available
			? (status.versionWarning
				? new vscode.ThemeIcon('warning', new vscode.ThemeColor('notificationsWarningIcon.foreground'))
				: arcanaIcon(this.extensionUri, '01-the-magician.svg'))
			: new vscode.ThemeIcon('circle-slash', new vscode.ThemeColor('disabledForeground'));
		item.command = {
			command: 'tarot.agents.selectById',
			title: vscode.l10n.t('Select Agent'),
			arguments: [status.id],
		};
		return item;
	}

	getChildren(): AgentStatus[] {
		return [...this.runtimeManager.getStatuses()];
	}

	dispose(): void {
		for (const d of this.disposables) {
			d.dispose();
		}
	}
}

class HookTreeItem extends SimpleTreeItem {
	constructor(
		label: string,
		readonly hook: HookDefinition,
	) {
		super(label, vscode.TreeItemCollapsibleState.None, hook.sourceFile);
	}
}

export class HooksTreeProvider extends BaseTarotTreeProvider {
	constructor(
		private readonly hookEngine: TarotHookEngine,
		private readonly extensionUri: vscode.Uri,
	) {
		super(['**/{.tarot,.kiro}/hooks/*.{json,kiro.hook}']);
	}

	private toHookItem(file: DiscoveredHookFile, hook: HookDefinition): HookTreeItem {
		const item = new HookTreeItem(hook.name, hook);
		item.description = `${hook.trigger}${hook.enabled ? '' : vscode.l10n.t(' (disabled)')}`;
		item.iconPath = hook.enabled
			? arcanaIcon(this.extensionUri, '10-wheel-of-fortune.svg')
			: new vscode.ThemeIcon('circle-slash', new vscode.ThemeColor('disabledForeground'));
		item.tooltip = [
			`${hook.name} (${file.scope})`,
			vscode.l10n.t('Trigger: {0}', hook.trigger),
			hook.matcher ? vscode.l10n.t('Matcher: {0}', hook.matcher) : undefined,
			hook.description,
			vscode.l10n.t('Action: {0}', hook.action.type),
			vscode.l10n.t('Path: {0}', hook.sourceFile),
		].filter(Boolean).join('\n');
		item.contextValue = hook.enabled ? 'tarotHookEnabled' : 'tarotHookDisabled';
		item.command = {
			command: 'tarot.hooks.openEditor',
			title: vscode.l10n.t('Open Hook Visual Editor'),
			arguments: [hook],
		};
		return item;
	}

	async getChildren(element?: SimpleTreeItem): Promise<SimpleTreeItem[]> {
		if (element?.children) {
			return element.children;
		}
		// Never load .tarot/hooks/** content into the view until the workspace is trusted (AGENTS.md §2d).
		if (!vscode.workspace.isTrusted) {
			return [];
		}
		const root = getWorkspaceRoot();
		const files = await this.hookEngine.discoverFiles(root, true);
		if (files.length === 0) {
			return [];
		}

		const groups: SimpleTreeItem[] = [];
		for (const scope of ['workspace', 'global'] as const) {
			const scopedFiles = files.filter(f => f.scope === scope);
			const hookItems = scopedFiles.flatMap(f => f.hooks.map(h => this.toHookItem(f, h)));
			if (hookItems.length === 0) {
				continue;
			}
			const group = new SimpleTreeItem(
				scope === 'workspace' ? vscode.l10n.t('Workspace') : vscode.l10n.t('Global'),
				vscode.TreeItemCollapsibleState.Expanded,
				undefined,
				hookItems,
			);
			group.description = scope === 'workspace' ? `.tarot/hooks (${hookItems.length})` : `~/.tarot/hooks (${hookItems.length})`;
			group.iconPath = new vscode.ThemeIcon(scope === 'workspace' ? 'folder' : 'globe');
			groups.push(group);
		}
		return groups;
	}
}

export class SteeringTreeProvider extends BaseTarotTreeProvider {
	constructor(
		private readonly steeringService: TarotSteeringService,
		private readonly extensionUri: vscode.Uri,
	) {
		super([
			'**/.tarot/steering/**/*.md',
			'**/.kiro/steering/**/*.md',
			'**/AGENTS.md',
			'**/CLAUDE.md',
			'**/.cursorrules',
			'**/.windsurfrules',
			'**/.cursor/rules/*.{mdc,md}',
			'**/.github/copilot-instructions.md',
			'**/.github/instructions/*.instructions.md',
		]);
	}

	private toDocItem(doc: SteeringDocument): SimpleTreeItem {
		const item = new SimpleTreeItem(doc.fileName, vscode.TreeItemCollapsibleState.None, doc.filePath);
		const badge = doc.inclusion === 'fileMatch' && doc.fileMatchPattern
			? `fileMatch · ${doc.fileMatchPattern}`
			: doc.inclusion;
		item.description = doc.scope === 'external' && doc.externalSource
			? `${doc.externalSource} · ${badge}`
			: badge;
		item.iconPath = arcanaIcon(this.extensionUri, '02-high-priestess.svg');
		const scopeLabel = doc.scope === 'external' && doc.externalSource
			? `${doc.scope}: ${doc.externalSource}`
			: doc.scope;
		item.tooltip = [
			`${doc.fileName} (${scopeLabel})`,
			vscode.l10n.t('Inclusion: {0}', badge),
			doc.description ? vscode.l10n.t('Description: {0}', doc.description) : undefined,
			vscode.l10n.t('Path: {0}', doc.filePath),
		].filter(Boolean).join('\n');
		item.command = {
			command: 'vscode.open',
			title: vscode.l10n.t('Open Steering'),
			arguments: [vscode.Uri.file(doc.filePath)],
		};
		return item;
	}

	async getChildren(element?: SimpleTreeItem): Promise<SimpleTreeItem[]> {
		if (element?.children) {
			return element.children;
		}
		// Never load .tarot/steering/** or external rule content into the view until trusted and out of Safe Mode.
		if (!vscode.workspace.isTrusted || isTarotSafeModeActive()) {
			return [];
		}
		const root = getWorkspaceRoot();
		const docs = await this.steeringService.discover(root, { trusted: vscode.workspace.isTrusted });
		if (docs.length === 0) {
			return [];
		}

		const agentsDocs = docs.filter(d => d.scope === 'agentsMd');
		const workspaceDocs = docs.filter(d => d.scope === 'workspace');
		const globalDocs = docs.filter(d => d.scope === 'global');
		const externalDocs = docs.filter(d => d.scope === 'external');

		const groups: SimpleTreeItem[] = [];

		if (agentsDocs.length > 0) {
			const group = new SimpleTreeItem(
				'AGENTS.md',
				vscode.TreeItemCollapsibleState.Expanded,
				undefined,
				agentsDocs.map(d => this.toDocItem(d)),
			);
			group.description = vscode.l10n.t('root');
			group.iconPath = new vscode.ThemeIcon('root-folder');
			groups.push(group);
		}

		if (workspaceDocs.length > 0) {
			const group = new SimpleTreeItem(
				vscode.l10n.t('Workspace'),
				vscode.TreeItemCollapsibleState.Expanded,
				undefined,
				workspaceDocs.map(d => this.toDocItem(d)),
			);
			group.description = `.tarot/steering (${workspaceDocs.length})`;
			group.iconPath = new vscode.ThemeIcon('folder');
			groups.push(group);
		}

		if (globalDocs.length > 0) {
			const group = new SimpleTreeItem(
				vscode.l10n.t('Global'),
				vscode.TreeItemCollapsibleState.Expanded,
				undefined,
				globalDocs.map(d => this.toDocItem(d)),
			);
			group.description = `~/.tarot/steering (${globalDocs.length})`;
			group.iconPath = new vscode.ThemeIcon('globe');
			groups.push(group);
		}

		if (externalDocs.length > 0) {
			const group = new SimpleTreeItem(
				vscode.l10n.t('External'),
				vscode.TreeItemCollapsibleState.Expanded,
				undefined,
				externalDocs.map(d => this.toDocItem(d)),
			);
			group.description = vscode.l10n.t('{0} rules', externalDocs.length);
			group.iconPath = new vscode.ThemeIcon('extensions');
			groups.push(group);
		}

		return groups;
	}
}

export class SpecsTreeProvider extends BaseTarotTreeProvider {
	constructor(
		private readonly specService: TarotSpecService,
		private readonly extensionUri: vscode.Uri,
	) {
		super(getSddWatchGlobs());
	}

	async getChildren(element?: SimpleTreeItem): Promise<SimpleTreeItem[]> {
		if (element?.children) {
			return element.children;
		}
		// Never load .tarot/specs/** or external SDD content into the view when untrusted or in Safe Mode (INV-1).
		if (!vscode.workspace.isTrusted || isTarotSafeModeActive()) {
			return [];
		}
		const root = getWorkspaceRoot();
		if (!root) {
			return [];
		}

		const { specs, precedenceNotes } = await this.specService.listSpecsWithPrecedence(root, {
			trusted: vscode.workspace.isTrusted,
		});
		const notesBySlug = new Map<string, string[]>();
		for (const note of precedenceNotes) {
			const key = note.slug.toLowerCase();
			const list = notesBySlug.get(key) ?? [];
			list.push(note.message);
			notesBySlug.set(key, list);
		}
		return specs.map(spec => {
			const children = spec.files.map(fileName => {
				const fullPath = path.join(spec.dirPath, fileName);
				const child = new SimpleTreeItem(fileName, vscode.TreeItemCollapsibleState.None, fullPath);
				child.iconPath = new vscode.ThemeIcon(fileName === 'tasks.md' ? 'checklist' : 'markdown');
				if (fileName === 'tasks.md' && spec.taskSummary.total > 0) {
					child.description = `${spec.taskSummary.done}/${spec.taskSummary.total}`;
				}
				child.command = {
					command: 'vscode.open',
					title: vscode.l10n.t('Open File'),
					arguments: [vscode.Uri.file(fullPath)],
				};
				return child;
			});

			const item = new SimpleTreeItem(
				spec.slug,
				children.length > 0 ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None,
				spec.dirPath,
				children,
			);
			const progress = spec.taskSummary.total > 0
				? vscode.l10n.t('{0}/{1} tasks', spec.taskSummary.done, spec.taskSummary.total)
				: vscode.l10n.t('0 tasks');
			const frameworkId = spec.framework ?? spec.source;
			const frameworkBadge = frameworkId && frameworkId !== 'tarot'
				? (spec.frameworkLabel ?? getSddFrameworkLabel(frameworkId))
				: undefined;
			item.description = frameworkBadge
				? `${frameworkBadge} · ${spec.kind} · ${progress}`
				: `${spec.kind} · ${progress}`;
			item.iconPath = arcanaIcon(
				this.extensionUri,
				spec.kind === 'bugfix' ? '16-the-tower.svg' : '05-the-hierophant.svg',
			);
			const shadowingNotes = notesBySlug.get(spec.slug.toLowerCase()) ?? [];
			item.tooltip = [
				vscode.l10n.t('Spec: {0}', spec.slug),
				...(frameworkBadge ? [vscode.l10n.t('Framework: {0}', frameworkBadge)] : []),
				vscode.l10n.t('Type: {0}', spec.kind),
				vscode.l10n.t('Progress: {0}', progress),
				...shadowingNotes.map(n => vscode.l10n.t('Precedence: {0}', n)),
			].join('\n');
			return item;
		});
	}
}

export class McpServersTreeProvider extends BaseTarotTreeProvider {
	constructor(
		private readonly mcpService: TarotMcpConfigService,
		private readonly extensionUri: vscode.Uri,
		private readonly catalogService?: TarotMcpCatalogService,
		private readonly oauthManager?: McpDeferredOAuthManager,
	) {
		super(['**/{.tarot,.kiro}/settings/mcp.json', '**/.tarot/settings/mcp-catalog.json']);
		if (oauthManager) {
			const unsub = oauthManager.onDidChangeStatus(() => this.refresh());
			this.disposables.push(new vscode.Disposable(unsub));
		}
	}

	private toServerItem(server: McpServerConfig): SimpleTreeItem {
		const item = new SimpleTreeItem(server.name, vscode.TreeItemCollapsibleState.None, server.sourceFile);
		const authStatus = this.oauthManager
			? this.oauthManager.getStatus(server)
			: (server.oauth?.required ? 'pending-sign-in' : 'none');

		if (!server.enabled) {
			item.description = `${server.transport}${vscode.l10n.t(' (disabled)')}`;
			item.iconPath = new vscode.ThemeIcon('circle-slash', new vscode.ThemeColor('disabledForeground'));
		} else if (authStatus === 'pending-sign-in') {
			item.description = vscode.l10n.t('⏳ Pending Sign-In · {0}', server.transport);
			item.iconPath = new vscode.ThemeIcon('clock', new vscode.ThemeColor('editorWarning.foreground'));
		} else if (authStatus === 'expired') {
			item.description = vscode.l10n.t('⚠ Auth Expired · {0}', server.transport);
			item.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('editorWarning.foreground'));
		} else if (authStatus === 'authenticated') {
			item.description = vscode.l10n.t('✓ Signed In · {0}', server.transport);
			item.iconPath = arcanaIcon(this.extensionUri, '02-high-priestess.svg');
		} else {
			item.description = server.transport;
			item.iconPath = arcanaIcon(this.extensionUri, '02-high-priestess.svg');
		}

		item.tooltip = [
			`${server.name} (${server.scope})`,
			vscode.l10n.t('Transport: {0}', server.transport),
			authStatus === 'pending-sign-in'
				? vscode.l10n.t('OAuth: ⏳ Pending Sign-In (non-blocking — click to sign in)')
				: authStatus === 'expired'
					? vscode.l10n.t('OAuth: ⚠ Session Expired (click to re-authenticate)')
					: authStatus === 'authenticated'
						? vscode.l10n.t('OAuth: ✓ Signed In (token stored in OS Keychain / SecretStorage)')
						: undefined,
			server.transport === 'remote'
				? vscode.l10n.t('URL: {0}', server.url ?? '')
				: vscode.l10n.t('Command: {0}', `${server.command ?? ''} ${(server.args ?? []).join(' ')}`.trim()),
			vscode.l10n.t('Path: {0}', server.sourceFile),
		].filter(Boolean).join('\n');

		item.command = (server.enabled && (authStatus === 'pending-sign-in' || authStatus === 'expired'))
			? {
				command: 'tarot.mcp.oauthSignIn',
				title: vscode.l10n.t('Complete MCP OAuth Sign-In'),
				arguments: [server.name],
			}
			: {
				command: 'vscode.open',
				title: vscode.l10n.t('Open MCP Config'),
				arguments: [vscode.Uri.file(server.sourceFile)],
			};
		return item;
	}

	private toCatalogItem(entry: McpCatalogEntry, installed: boolean): SimpleTreeItem {
		const item = new SimpleTreeItem(entry.name, vscode.TreeItemCollapsibleState.None);
		item.description = installed
			? vscode.l10n.t('installed · {0}', entry.transport)
			: vscode.l10n.t('catalog (opt-in) · {0}', entry.transport);
		item.iconPath = installed
			? new vscode.ThemeIcon('pass', new vscode.ThemeColor('testing.iconPassed'))
			: new vscode.ThemeIcon('cloud-download');
		item.tooltip = [
			`${entry.name} (${entry.id})`,
			entry.description,
			entry.approvedBy ? vscode.l10n.t('Approved by: {0}', entry.approvedBy) : undefined,
			entry.transport === 'remote'
				? vscode.l10n.t('URL: {0}', entry.url ?? '')
				: vscode.l10n.t('Command: {0}', `${entry.command ?? ''} ${(entry.args ?? []).join(' ')}`.trim()),
			installed
				? vscode.l10n.t('Already installed in your MCP config.')
				: vscode.l10n.t('Click to install this approved team MCP server (opt-in).'),
		].filter(Boolean).join('\n');
		if (!installed) {
			item.command = {
				command: 'tarot.mcp.installFromCatalog',
				title: vscode.l10n.t('Install Team MCP Server'),
				arguments: [entry.id],
			};
		}
		return item;
	}

	async getChildren(element?: SimpleTreeItem): Promise<SimpleTreeItem[]> {
		if (element?.children) {
			return element.children;
		}
		// Never load .tarot/settings/mcp*.json until the workspace is trusted (AGENTS.md §2d).
		if (!vscode.workspace.isTrusted) {
			return [];
		}
		const root = getWorkspaceRoot();
		const [{ servers }, catalog] = await Promise.all([
			this.mcpService.discover(root, vscode.workspace.isTrusted),
			this.catalogService
				? this.catalogService.discoverCatalog(root, vscode.workspace.isTrusted)
				: Promise.resolve<McpCatalogDiscoveryResult>({ exists: false, entries: [], errors: [] }),
		]);

		const groups: SimpleTreeItem[] = [];
		for (const scope of ['workspace', 'global'] as const) {
			const scoped = servers.filter(s => s.scope === scope);
			if (scoped.length === 0) {
				continue;
			}
			const group = new SimpleTreeItem(
				scope === 'workspace' ? vscode.l10n.t('Workspace') : vscode.l10n.t('Global'),
				vscode.TreeItemCollapsibleState.Expanded,
				undefined,
				scoped.map(s => this.toServerItem(s)),
			);
			group.description = scope === 'workspace' ? `.tarot/settings/mcp.json (${scoped.length})` : `~/.tarot/settings/mcp.json (${scoped.length})`;
			group.iconPath = new vscode.ThemeIcon(scope === 'workspace' ? 'folder' : 'globe');
			groups.push(group);
		}

		if (catalog.entries.length > 0) {
			const installedIds = new Set(servers.map(s => s.name.toLowerCase()));
			const catalogGroup = new SimpleTreeItem(
				catalog.team ? vscode.l10n.t('Team Catalog ({0})', catalog.team) : vscode.l10n.t('Team Catalog'),
				vscode.TreeItemCollapsibleState.Expanded,
				catalog.catalogPath,
				catalog.entries.map(e => this.toCatalogItem(e, installedIds.has(e.id.toLowerCase()))),
			);
			catalogGroup.description = `.tarot/settings/mcp-catalog.json (${catalog.entries.length})`;
			catalogGroup.iconPath = new vscode.ThemeIcon('extensions');
			groups.push(catalogGroup);
		}
		return groups;
	}
}
