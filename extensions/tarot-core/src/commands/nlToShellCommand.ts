/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { AgentRuntimeManager } from '../agents/runtimeManager';
import { TarotPermissionsService } from '../permissions/permissionsService';
import {
	buildNlToShellPrompt,
	extractShellCommandFromOutput,
} from './nlToShellHelpers';

export interface NlToShellCommandDeps {
	readonly runtimeManager: AgentRuntimeManager;
	readonly permissionsService: TarotPermissionsService;
	readonly outputChannel: vscode.OutputChannel;
}

/**
 * Registers `tarot.terminal.nlToShell` (`Ctrl+Shift+K` in terminal or Command Palette) (M6.6):
 * translates natural language into a shell command via the active BYOA CLI, validates it
 * through `permissionsService.evaluateShellCommand` (blocking `deny` commands before they
 * reach the terminal), and asks for explicit confirmation (`Run in Terminal` / `Copy` / `Cancel`).
 */
export function registerNlToShellCommand(deps: NlToShellCommandDeps): vscode.Disposable {
	return vscode.commands.registerCommand('tarot.terminal.nlToShell', async () => {
		if (!vscode.workspace.isTrusted) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Trust this workspace before using Natural Language to Shell.'));
			return;
		}

		const intent = (await vscode.window.showInputBox({
			title: vscode.l10n.t('Tarot: Natural Language to Shell'),
			prompt: vscode.l10n.t('Describe what you want to run in the terminal'),
			placeHolder: vscode.l10n.t('e.g., Find all TypeScript files modified in the last 24 hours'),
			ignoreFocusOut: true,
		}))?.trim();

		if (!intent) {
			return;
		}

		const adapter = deps.runtimeManager.getAdapter(deps.runtimeManager.getActiveAgentId());
		if (!adapter) {
			void vscode.window.showErrorMessage(vscode.l10n.t('No local Tarot agent CLI is available. Install claude, codex, or agy first.'));
			return;
		}

		const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
		const shellHint = vscode.env.shell || undefined;

		let collected = '';
		let runError: string | undefined;

		await vscode.window.withProgress(
			{
				location: vscode.ProgressLocation.Notification,
				title: vscode.l10n.t('Tarot is translating to shell command...'),
				cancellable: true,
			},
			async (_progress, token) => {
				try {
					await adapter.run(
						{
							prompt: buildNlToShellPrompt(intent, process.platform, shellHint),
							mode: 'plan',
							autonomy: 'supervised',
							cwd,
							timeoutMs: 60_000,
						},
						event => {
							if (event.type === 'text' && event.content) {
								collected += event.content;
							} else if (event.type === 'error' && event.content) {
								runError = event.content;
							}
						},
						token,
					);
				} catch (err) {
					runError = err instanceof Error ? err.message : String(err);
				}
			},
		);

		if (runError) {
			deps.outputChannel.appendLine(`[NL-to-Shell] ${adapter.displayName} error: ${runError}`);
			void vscode.window.showErrorMessage(vscode.l10n.t('Failed to generate shell command: {0}', runError));
			return;
		}

		const command = extractShellCommandFromOutput(collected);
		if (!command) {
			void vscode.window.showWarningMessage(vscode.l10n.t('Tarot did not return a valid shell command.'));
			return;
		}

		// Gate through Tarot's permissions policy BEFORE offering to execute in terminal
		const evalResult = await deps.permissionsService.evaluateShellCommand(command);
		if (evalResult.decision.effect === 'deny') {
			deps.outputChannel.appendLine(`[NL-to-Shell] Blocked by permissions policy: ${command} (${evalResult.decision.reason ?? 'deny'})`);
			void vscode.window.showErrorMessage(
				vscode.l10n.t(
					'Blocked by Tarot permissions policy: "{0}" ({1})',
					command,
					evalResult.decision.reason ?? 'deny',
				),
			);
			return;
		}

		const runLabel = vscode.l10n.t('Run in Terminal');
		const copyLabel = vscode.l10n.t('Copy');
		const cancelLabel = vscode.l10n.t('Cancel');

		const policyNote = evalResult.decision.effect === 'allow'
			? vscode.l10n.t('Policy: allowed')
			: vscode.l10n.t('Policy: requires confirmation');

		const choice = await vscode.window.showInformationMessage(
			vscode.l10n.t('Generated shell command ({0}): {1}', policyNote, command),
			{ modal: true },
			runLabel,
			copyLabel,
			cancelLabel,
		);

		if (choice === runLabel) {
			const terminal = vscode.window.activeTerminal ?? vscode.window.createTerminal({ name: 'Tarot Shell', cwd });
			terminal.show(true);
			terminal.sendText(command, true);
		} else if (choice === copyLabel) {
			await vscode.env.clipboard.writeText(command);
			void vscode.window.showInformationMessage(vscode.l10n.t('Copied command to clipboard.'));
		}
	});
}
