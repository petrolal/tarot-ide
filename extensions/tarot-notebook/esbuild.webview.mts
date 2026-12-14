/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/
import path from 'path';
import { run } from '../esbuild-webview-common.mts';

const rootDir = import.meta.dirname;
const previewSrcDir = path.join(rootDir, 'preview-src');

await run({
	entryPoints: {
		'mermaid': path.join(previewSrcDir, 'mermaid', 'index.ts'),
	},
	srcDir: previewSrcDir,
	outdir: path.join(rootDir, 'webview-out'),
}, process.argv);
