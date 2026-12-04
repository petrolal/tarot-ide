/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { AgentStatus } from './types';

/** Non-secret environment facts shown at the top of the `tarot.doctor` report (TD-46). */
export interface DoctorReportEnvironment {
	readonly tarotVersion: string;
	readonly vscodeVersion: string;
	readonly platform: string;
	readonly arch: string;
	readonly osRelease: string;
	readonly workspaceTrusted: boolean;
	readonly uiLanguage: string;
}

/**
 * Builds the copyable `tarot.doctor` diagnostic report (TD-46) as plain Markdown.
 *
 * Pure and VS Code-free on purpose, so it can be unit tested without the extension host. Only
 * ever reads paths, versions and booleans off `AgentStatus` / `DoctorReportEnvironment` — never a
 * token, API key or other credential (AGENTS.md §2d) — so the output is always safe to paste
 * into a bug report or share with a teammate.
 */
export function buildDoctorReportMarkdown(statuses: readonly AgentStatus[], env: DoctorReportEnvironment): string {
	const lines: string[] = [
		'# Tarot IDE — Doctor Report',
		'',
		'## Environment',
		'',
		`- **Tarot IDE:** ${env.tarotVersion}`,
		`- **VS Code:** ${env.vscodeVersion}`,
		`- **Platform:** ${env.platform} ${env.arch} (${env.osRelease})`,
		`- **UI Language:** ${env.uiLanguage}`,
		`- **Workspace Trust:** ${env.workspaceTrusted ? 'trusted' : 'untrusted / restricted mode'}`,
		'',
		'## Agent CLIs',
		'',
	];

	if (statuses.length === 0) {
		lines.push('_No agent adapters registered._');
	} else {
		for (const status of statuses) {
			lines.push(`### ${status.displayName} (\`${status.id}\`)`, '');
			lines.push(`- **Status:** ${status.available ? '✅ available' : '❌ not found on PATH'}`);
			lines.push(`- **Binary:** \`${status.binary}\``);
			if (status.resolvedPath) {
				lines.push(`- **Resolved Path:** \`${status.resolvedPath}\``);
			}
			if (status.version) {
				lines.push(`- **Version:** ${status.version}`);
			}
			if (status.versionWarning) {
				lines.push(`- **⚠ Version Warning:** ${status.versionWarning}`);
			}
			if (!status.available && status.installHint) {
				lines.push(`- **Install Hint:** ${status.installHint}`);
			}
			if (status.error) {
				lines.push(`- **Error:** ${status.error}`);
			}
			lines.push('');
		}
	}

	lines.push('_This report never includes tokens, API keys, or other credentials._');
	return lines.join('\n');
}
