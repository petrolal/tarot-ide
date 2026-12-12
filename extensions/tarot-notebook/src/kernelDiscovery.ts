/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

export type KernelSourceKind = 'workspace-venv' | 'conda' | 'kernelspec' | 'system' | 'remote';

export interface DiscoveredKernel {
	readonly id: string;
	readonly label: string;
	readonly pythonPath?: string;
	readonly kernelName?: string;
	readonly source: KernelSourceKind;
	readonly detail: string;
	readonly remoteUrl?: string;
}

export interface DiscoverKernelsOptions {
	readonly workspaceRoot?: string;
	readonly trusted: boolean;
	readonly safeMode?: boolean;
	readonly homeDir?: string;
}

async function fileExists(targetPath: string): Promise<boolean> {
	try {
		await fs.access(targetPath);
		return true;
	} catch {
		return false;
	}
}

function pythonBinInEnv(envDir: string): string {
	return process.platform === 'win32'
		? path.join(envDir, 'Scripts', 'python.exe')
		: path.join(envDir, 'bin', 'python');
}

async function readKernelspecsFromDir(kernelsDir: string, source: KernelSourceKind): Promise<DiscoveredKernel[]> {
	const results: DiscoveredKernel[] = [];
	try {
		const entries = await fs.readdir(kernelsDir, { withFileTypes: true });
		for (const entry of entries) {
			if (!entry.isDirectory() && !entry.isSymbolicLink()) {
				continue;
			}
			const specPath = path.join(kernelsDir, entry.name, 'kernel.json');
			try {
				const raw = await fs.readFile(specPath, 'utf8');
				const parsed = JSON.parse(raw) as { display_name?: string; argv?: string[]; language?: string };
				const argv0 = Array.isArray(parsed.argv) && typeof parsed.argv[0] === 'string' ? parsed.argv[0] : undefined;
				results.push({
					id: `kernelspec:${entry.name}:${specPath}`,
					label: parsed.display_name || entry.name,
					pythonPath: argv0,
					kernelName: entry.name,
					source,
					detail: specPath,
				});
			} catch {
				// Ignore invalid kernel.json
			}
		}
	} catch {
		// Directory does not exist
	}
	return results;
}

export async function discoverKernels(options: DiscoverKernelsOptions): Promise<DiscoveredKernel[]> {
	if (options.safeMode) {
		return [];
	}

	const homeDir = options.homeDir ?? os.homedir();
	const found: DiscoveredKernel[] = [];
	const seenPython = new Set<string>();

	const pushUnique = (k: DiscoveredKernel): void => {
		if (k.pythonPath) {
			const norm = path.resolve(k.pythonPath);
			if (seenPython.has(norm)) {
				return;
			}
			seenPython.add(norm);
		}
		found.push(k);
	};

	// 1. Workspace virtual environments (strictly gated by Workspace Trust)
	if (options.workspaceRoot && options.trusted) {
		for (const folder of ['.venv', 'venv', '.conda', 'env']) {
			const envDir = path.join(options.workspaceRoot, folder);
			const py = pythonBinInEnv(envDir);
			if (await fileExists(py)) {
				pushUnique({
					id: `venv:${py}`,
					label: `Python (${folder})`,
					pythonPath: py,
					source: 'workspace-venv',
					detail: py,
				});
			}
			const venvKernels = await readKernelspecsFromDir(path.join(envDir, 'share', 'jupyter', 'kernels'), 'workspace-venv');
			for (const k of venvKernels) {
				pushUnique(k);
			}
		}
	}

	// 2. Conda environments
	const condaRoots = [
		path.join(homeDir, 'miniconda3', 'envs'),
		path.join(homeDir, 'anaconda3', 'envs'),
		path.join(homeDir, 'mambaforge', 'envs'),
		path.join(homeDir, '.conda', 'envs'),
	];
	for (const envsDir of condaRoots) {
		try {
			const entries = await fs.readdir(envsDir, { withFileTypes: true });
			for (const entry of entries) {
				if (!entry.isDirectory()) {
					continue;
				}
				const py = pythonBinInEnv(path.join(envsDir, entry.name));
				if (await fileExists(py)) {
					pushUnique({
						id: `conda:${entry.name}:${py}`,
						label: `Conda (${entry.name})`,
						pythonPath: py,
						source: 'conda',
						detail: py,
					});
				}
			}
		} catch {
			// Skip absent conda root
		}
	}

	// 3. User & system Jupyter kernelspecs
	const specDirs = [
		path.join(homeDir, '.local', 'share', 'jupyter', 'kernels'),
		path.join(homeDir, 'Library', 'Jupyter', 'kernels'),
		'/usr/local/share/jupyter/kernels',
		'/usr/share/jupyter/kernels',
	];
	for (const dir of specDirs) {
		const specs = await readKernelspecsFromDir(dir, 'kernelspec');
		for (const s of specs) {
			pushUnique(s);
		}
	}

	// 4. System Python fallbacks
	const sysCandidates = process.platform === 'win32'
		? ['python.exe']
		: ['/usr/bin/python3', '/usr/local/bin/python3', '/usr/bin/python'];
	for (const candidate of sysCandidates) {
		if (path.isAbsolute(candidate) && await fileExists(candidate)) {
			pushUnique({
				id: `system:${candidate}`,
				label: `System Python (${path.basename(candidate)})`,
				pythonPath: candidate,
				source: 'system',
				detail: candidate,
			});
		}
	}

	return found;
}
