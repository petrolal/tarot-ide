/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { TerminalErrorContext } from './terminalQuickFixModel';

export const TAROT_TERMINAL_QUICK_FIX_ID = 'tarot.terminal.quickFix';
export const TAROT_TERMINAL_FIX_COMMAND = 'tarot.terminal.fixError';

/**
 * Provides a `✦ Fix with Tarot` quick fix directly on failed terminal commands (M6.19),
 * sending the command line, error output, and extracted stack-trace files to the Tarot chat.
 *
 * Strictly gated by `vscode.workspace.isTrusted` (AGENTS.md §2d).
 */
export class TarotTerminalQuickFixProvider implements vscode.TerminalQuickFixProvider {
	provideTerminalQuickFixes(
		commandMatchResult: vscode.TerminalCommandMatchResult,
		token: vscode.CancellationToken,
	): vscode.ProviderResult<vscode.Command> {
		if (token.isCancellationRequested || !vscode.workspace.isTrusted) {
			return undefined;
		}

		const payload: TerminalErrorContext = {
			commandLine: commandMatchResult.commandLine,
			outputLines: commandMatchResult.outputMatch?.outputLines ?? [],
			matchedLine: commandMatchResult.outputMatch?.regexMatch?.[0],
		};

		return {
			command: TAROT_TERMINAL_FIX_COMMAND,
			title: vscode.l10n.t('✦ Fix with Tarot'),
			arguments: [payload],
		};
	}
}
