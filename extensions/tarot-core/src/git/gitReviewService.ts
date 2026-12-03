/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { execSimple, resolveBinaryPath } from '../agents/processRunner';
import { AgentRuntimeManager } from '../agents/runtimeManager';
import { getTarotConfig } from '../config/tarotConfig';
import { GitEventSnapshot } from '../hooks/hookEngine';
import { computeDiffHunks } from '../review/diffHunkEngine';
import { ReviewFileHunkContext } from '../review/prReviewAgent';

export interface ChangedFileInfo {
	readonly relativePath: string;
	readonly status: 'M' | 'A' | 'D' | 'U';
	readonly added: number;
	readonly removed: number;
}

export const TAROT_GIT_HEAD_SCHEME = 'tarot-git-head';

export class TarotGitHeadContentProvider implements vscode.TextDocumentContentProvider {
	async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
		const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
		if (!cwd) {
			return '';
		}
		const gitBin = await resolveBinaryPath('git');
		if (!gitBin) {
			return '';
		}
		const relPath = uri.path.replace(/^\/+/, '');
		const res = await execSimple(gitBin, ['-C', cwd, 'show', `HEAD:${relPath}`], 8000);
		return res.exitCode === 0 ? res.stdout : '';
	}
}

export class TarotGitReviewService {
	/** Returns `true` when `cwd` is inside a valid Git working tree (safe `spawn` with `shell: false`). */
	async isGitRepository(cwd: string): Promise<boolean> {
		const gitBin = await resolveBinaryPath('git');
		if (!gitBin) {
			return false;
		}
		const res = await execSimple(gitBin, ['-C', cwd, 'rev-parse', '--is-inside-work-tree'], 4000).catch(() => undefined);
		return res?.exitCode === 0 && res.stdout.trim() === 'true';
	}

	/**
	 * Collects current Git branch, HEAD SHA, upstream ref/SHA, staged files, and changed files
	 * for M6.26 Git/PR automation hooks. Returns `undefined` outside a Git repository.
	 */
	async getGitEventSnapshot(cwd: string, extras?: { readonly prNumber?: number; readonly prBaseBranch?: string }): Promise<GitEventSnapshot | undefined> {
		const gitBin = await resolveBinaryPath('git');
		if (!gitBin) {
			return undefined;
		}
		const insideRes = await execSimple(gitBin, ['-C', cwd, 'rev-parse', '--is-inside-work-tree'], 4000).catch(() => undefined);
		if (insideRes?.exitCode !== 0 || insideRes.stdout.trim() !== 'true') {
			return undefined;
		}

		const [branchRes, headRes, upstreamRes, upstreamShaRes, stagedRes, changed] = await Promise.all([
			execSimple(gitBin, ['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], 4000).catch(() => undefined),
			execSimple(gitBin, ['-C', cwd, 'rev-parse', 'HEAD'], 4000).catch(() => undefined),
			execSimple(gitBin, ['-C', cwd, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], 4000).catch(() => undefined),
			execSimple(gitBin, ['-C', cwd, 'rev-parse', '@{u}'], 4000).catch(() => undefined),
			execSimple(gitBin, ['-C', cwd, 'diff', '--cached', '--name-only'], 6000).catch(() => undefined),
			this.getChangedFiles(cwd).catch(() => []),
		]);

		const stagedFiles = stagedRes?.exitCode === 0
			? stagedRes.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
			: [];
		const changedFiles = Array.from(new Set([...stagedFiles, ...changed.map(f => f.relativePath)]));

		return {
			branch: branchRes?.exitCode === 0 ? branchRes.stdout.trim() : '',
			headSha: headRes?.exitCode === 0 ? headRes.stdout.trim() : '',
			upstream: upstreamRes?.exitCode === 0 && upstreamRes.stdout.trim() ? upstreamRes.stdout.trim() : undefined,
			upstreamSha: upstreamShaRes?.exitCode === 0 && upstreamShaRes.stdout.trim() ? upstreamShaRes.stdout.trim() : undefined,
			changedFiles,
			stagedFiles,
			prNumber: extras?.prNumber,
			prBaseBranch: extras?.prBaseBranch,
		};
	}

	async getChangedFiles(cwd: string): Promise<ChangedFileInfo[]> {
		const gitBin = await resolveBinaryPath('git');
		if (!gitBin) {
			return [];
		}

		const statusRes = await execSimple(gitBin, ['-C', cwd, 'status', '--porcelain', '-uall'], 6000);
		if (statusRes.exitCode !== 0 || !statusRes.stdout.trim()) {
			return [];
		}

		const numstatMap = new Map<string, { added: number; removed: number }>();
		for (const args of [['-C', cwd, 'diff', '--numstat'], ['-C', cwd, 'diff', '--cached', '--numstat']]) {
			const res = await execSimple(gitBin, args, 6000);
			if (res.exitCode !== 0) {
				continue;
			}
			for (const line of res.stdout.split(/\r?\n/)) {
				const parts = line.split('\t');
				if (parts.length < 3) {
					continue;
				}
				const added = Number.parseInt(parts[0], 10) || 0;
				const removed = Number.parseInt(parts[1], 10) || 0;
				const file = parts[2].trim();
				const prev = numstatMap.get(file) ?? { added: 0, removed: 0 };
				numstatMap.set(file, { added: prev.added + added, removed: prev.removed + removed });
			}
		}

		const files: ChangedFileInfo[] = [];
		for (const line of statusRes.stdout.split(/\r?\n/)) {
			if (line.length < 4) {
				continue;
			}
			const code = line.slice(0, 2);
			let rel = line.slice(3).trim();
			if (rel.includes(' -> ')) {
				rel = rel.split(' -> ').pop()!.trim();
			}
			// Skip internal .tarot session/checkpoint noise
			if (rel.startsWith('.tarot/sessions/') || rel.startsWith('.tarot/checkpoints/')) {
				continue;
			}

			let status: ChangedFileInfo['status'] = 'M';
			if (code === '??') {
				status = 'U';
			} else if (code.includes('A')) {
				status = 'A';
			} else if (code.includes('D')) {
				status = 'D';
			}

			const stats = numstatMap.get(rel) ?? { added: 0, removed: 0 };
			files.push({
				relativePath: rel,
				status,
				added: stats.added,
				removed: stats.removed,
			});
		}

		return files.slice(0, 50);
	}

	async openFileDiff(cwd: string, relativePath: string, status: ChangedFileInfo['status']): Promise<void> {
		const workingUri = vscode.Uri.file(path.join(cwd, relativePath));
		let isGitRepo = false;
		try {
			await fs.access(path.join(cwd, '.git'));
			isGitRepo = true;
		} catch {
			isGitRepo = false;
		}
		if (status === 'U' || status === 'A' || !isGitRepo) {
			const doc = await vscode.workspace.openTextDocument(workingUri);
			await vscode.window.showTextDocument(doc, { preview: true });
			return;
		}
		const headUri = vscode.Uri.from({
			scheme: TAROT_GIT_HEAD_SCHEME,
			path: `/${relativePath}`,
		});
		await vscode.commands.executeCommand(
			'vscode.diff',
			headUri,
			workingUri,
			`${relativePath} (HEAD ↔ Working Tree)`,
		);
	}

	async revertFile(cwd: string, relativePath: string, status: ChangedFileInfo['status']): Promise<boolean> {
		const revertLabel = vscode.l10n.t('Revert');
		const answer = await vscode.window.showWarningMessage(
			vscode.l10n.t('Revert all changes in "{0}"?', relativePath),
			{ modal: true },
			revertLabel,
		);
		if (answer !== revertLabel) {
			return false;
		}

		if (status === 'U') {
			await fs.rm(path.join(cwd, relativePath), { force: true });
			return true;
		}

		const gitBin = await resolveBinaryPath('git');
		if (!gitBin) {
			return false;
		}
		const res = await execSimple(gitBin, ['-C', cwd, 'checkout', '--', relativePath], 8000);
		if (res.exitCode !== 0) {
			vscode.window.showErrorMessage(vscode.l10n.t('Could not revert {0}: {1}', relativePath, res.stderr.trim()));
			return false;
		}
		return true;
	}

	/** Full unified diff text for the working tree: staged changes if any, else unstaged. Empty string if there is no Git or no change. */
	async getFullDiffText(cwd: string): Promise<string> {
		const gitBin = await resolveBinaryPath('git');
		if (!gitBin) {
			return '';
		}
		let res = await execSimple(gitBin, ['-C', cwd, 'diff', '--cached'], 8000);
		let text = res.stdout.trim();
		if (!text) {
			res = await execSimple(gitBin, ['-C', cwd, 'diff'], 8000);
			text = res.stdout.trim();
		}
		return text;
	}

	/**
	 * Builds per-file hunk context for the PR Review Agent (`M6.24`) from the same `DiffHunk`
	 * engine the Inline Diff Review (`M6.1`) uses — `HEAD:<path>` as "before", the current
	 * working-tree file as "after". Skips untracked files (no `HEAD` blob to diff against) and
	 * deleted/unreadable ones; caps at the first 20 changed files to keep the review prompt bounded.
	 */
	async buildLocalReviewContext(cwd: string, changedFiles: readonly ChangedFileInfo[]): Promise<ReviewFileHunkContext[]> {
		const gitBin = await resolveBinaryPath('git');
		const contexts: ReviewFileHunkContext[] = [];
		for (const file of changedFiles.slice(0, 20)) {
			if (file.status === 'U' || !gitBin) {
				continue;
			}
			const beforeRes = await execSimple(gitBin, ['-C', cwd, 'show', `HEAD:${file.relativePath}`], 8000);
			const before = beforeRes.exitCode === 0 ? beforeRes.stdout : '';
			let after: string;
			try {
				after = await fs.readFile(path.join(cwd, file.relativePath), 'utf8');
			} catch {
				continue;
			}
			const hunks = computeDiffHunks(before, after);
			if (hunks.length > 0) {
				contexts.push({ relativePath: file.relativePath, hunks });
			}
		}
		return contexts;
	}

	/** `gh pr diff <prNumber>` — read-only, but still gated by the caller behind an explicit confirmation (AGENTS.md: never run `gh` without one). Returns `undefined` when `gh` is missing or the call fails. */
	async getRemotePrDiffText(cwd: string, prNumber: number): Promise<string | undefined> {
		const ghBin = await resolveBinaryPath('gh');
		if (!ghBin) {
			return undefined;
		}
		const res = await execSimple(ghBin, ['-C', cwd, 'pr', 'diff', String(prNumber)], 20000);
		return res.exitCode === 0 ? res.stdout.trim() : undefined;
	}

	async generateAiCommitMessage(
		cwd: string,
		runtimeManager: AgentRuntimeManager,
		outputChannel: vscode.OutputChannel,
	): Promise<void> {
		const gitBin = await resolveBinaryPath('git');
		if (!gitBin) {
			vscode.window.showWarningMessage(vscode.l10n.t('Git not found on PATH.'));
			return;
		}

		const diffText = await this.getFullDiffText(cwd);
		if (!diffText) {
			vscode.window.showInformationMessage(vscode.l10n.t('No Git change found to generate a commit message.'));
			return;
		}

		const agentId = runtimeManager.getActiveAgentId();
		const adapter = runtimeManager.getAdapter(agentId);
		if (!adapter) {
			vscode.window.showWarningMessage(vscode.l10n.t('No local agent installed (claude, agy, codex) to generate a commit message.'));
			return;
		}

		await vscode.window.withProgress(
			{
				location: vscode.ProgressLocation.SourceControl,
				title: vscode.l10n.t('Tarot IDE: generating commit message with {0}...', adapter.displayName),
				cancellable: true,
			},
			async (_progress, token) => {
				let generated = '';
				const truncatedDiff = diffText.slice(0, 14_000);
				const prompt =
					`Generate a single concise Conventional Commit message (e.g. "feat(scope): summary", subject <= 72 chars) for the git diff below.\n` +
					`Return ONLY the raw commit message text with no markdown code fences or extra commentary.\n\n` +
					`${truncatedDiff}`;

				outputChannel.appendLine(`[GitReview] Generating commit message with ${adapter.id}`);
				await adapter.run(
					{
						prompt,
						mode: 'plan',
						autonomy: 'supervised',
						cwd,
						timeoutMs: Math.min(getTarotConfig().timeoutMs, 60_000),
					},
					event => {
						if (event.type === 'text' && event.content) {
							generated += event.content;
						}
					},
					token,
				);

				const cleaned = generated
					.trim()
					.replace(/^```[a-z]*\r?\n?/i, '')
					.replace(/\r?\n?```$/i, '')
					.trim();

				if (!cleaned) {
					vscode.window.showWarningMessage(vscode.l10n.t('The agent did not return a commit message.'));
					return;
				}

				const gitExt = vscode.extensions.getExtension<{ getAPI(version: number): { repositories: Array<{ inputBox: { value: string } }> } }>('vscode.git');
				const repo = gitExt?.isActive ? gitExt.exports.getAPI(1).repositories[0] : undefined;
				if (repo) {
					repo.inputBox.value = cleaned;
				} else {
					await vscode.env.clipboard.writeText(cleaned);
					vscode.window.showInformationMessage(vscode.l10n.t('Commit message copied to the clipboard: "{0}"', cleaned.split('\n')[0]));
				}
			},
		);
	}
}
