/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as os from 'node:os';
import * as path from 'node:path';
import { isTarotSafeModeActive } from '../permissions/safeMode';

let kiroInteropEnabled = true;

/**
 * KI-01 — Updates the process-wide `tarot.interop.kiro.enabled` setting mirror so pure Node.js
 * discovery services (zero `vscode` runtime imports) and the headless CLI share one toggle.
 */
export function setKiroInteropEnabled(enabled: boolean): void {
	kiroInteropEnabled = enabled;
}

/**
 * Returns `true` when Kiro interoperability (`.kiro/` + `~/.kiro/` discovery) is enabled and
 * Safe Mode is not active. Safe Mode always wins (AGENTS.md §2d / M6.33).
 */
export function isKiroInteropEnabled(): boolean {
	if (isTarotSafeModeActive()) {
		return false;
	}
	return kiroInteropEnabled;
}

/** Defense-in-depth gate for reading workspace `.kiro/` artifacts (requires Workspace Trust + Safe Mode off). */
export function canReadWorkspaceKiro(workspaceRoot: string | undefined, trusted: boolean): workspaceRoot is string {
	return Boolean(workspaceRoot && trusted && isKiroInteropEnabled());
}

/** Gate for reading global `~/.kiro/` artifacts (respects `tarot.interop.kiro.enabled` and Safe Mode). */
export function canReadGlobalKiro(): boolean {
	return isKiroInteropEnabled();
}

export function getGlobalKiroDir(homeDir = os.homedir()): string {
	return path.join(homeDir, '.kiro');
}

export function getWorkspaceKiroDir(workspaceRoot: string): string {
	return path.join(workspaceRoot, '.kiro');
}
