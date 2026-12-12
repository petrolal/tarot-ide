/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { NotebookDocumentData } from './notebookModel';
import { escapeHtml, sanitizeNotebookHtml, stripAnsi } from './outputSanitizer';

export interface PythonCellSlice {
	readonly startLine: number;
	readonly endLine: number;
	readonly code: string;
}

const CELL_MARKER_RE = /^\s*#\s*%%(?:\s+(.*))?$/;

export function extractPythonCellAtLine(sourceText: string, cursorLine: number): PythonCellSlice {
	const lines = sourceText.split(/\r?\n/);
	let startLine = 0;
	for (let i = Math.min(cursorLine, lines.length - 1); i >= 0; i--) {
		if (CELL_MARKER_RE.test(lines[i])) {
			startLine = i;
			break;
		}
	}
	let endLine = lines.length - 1;
	for (let i = Math.max(startLine + 1, cursorLine + 1); i < lines.length; i++) {
		if (CELL_MARKER_RE.test(lines[i])) {
			endLine = i - 1;
			break;
		}
	}
	const bodyLines = lines.slice(startLine, endLine + 1).filter(l => !CELL_MARKER_RE.test(l));
	return {
		startLine,
		endLine,
		code: bodyLines.join('\n').trim(),
	};
}

export function exportNotebookToPython(doc: NotebookDocumentData): string {
	const chunks: string[] = [];
	for (const cell of doc.cells) {
		if (cell.cell_type === 'markdown') {
			chunks.push('# %% [markdown]');
			for (const line of cell.source.split('\n')) {
				chunks.push(line ? `# ${line}` : '#');
			}
		} else if (cell.cell_type === 'code') {
			chunks.push('# %%');
			chunks.push(cell.source);
		}
	}
	return `${chunks.join('\n\n')}\n`;
}

export function exportNotebookToHtml(doc: NotebookDocumentData, title = 'Tarot Notebook'): string {
	const cellBlocks = doc.cells.map(cell => {
		if (cell.cell_type === 'markdown') {
			return `<section class="cell md"><pre>${escapeHtml(cell.source)}</pre></section>`;
		}
		if (cell.cell_type === 'raw') {
			return `<section class="cell raw"><pre>${escapeHtml(cell.source)}</pre></section>`;
		}
		const outputsHtml = (cell.outputs ?? []).map(out => {
			const rec = out as Record<string, unknown>;
			if (rec.output_type === 'stream') {
				return `<pre class="out stream">${escapeHtml(stripAnsi(String(rec.text ?? '')))}</pre>`;
			}
			if (rec.output_type === 'error') {
				const tb = Array.isArray(rec.traceback) ? rec.traceback.map(String).join('\n') : '';
				return `<pre class="out error">${escapeHtml(stripAnsi(tb || `${rec.ename}: ${rec.evalue}`))}</pre>`;
			}
			const data = (rec.data as Record<string, unknown>) ?? {};
			if (typeof data['text/html'] === 'string') {
				return `<div class="out html">${sanitizeNotebookHtml(data['text/html'])}</div>`;
			}
			if (typeof data['image/png'] === 'string') {
				return `<div class="out img"><img alt="output" src="data:image/png;base64,${escapeHtml(data['image/png'])}"/></div>`;
			}
			if (typeof data['text/plain'] === 'string') {
				return `<pre class="out plain">${escapeHtml(data['text/plain'])}</pre>`;
			}
			return '';
		}).join('\n');
		return `<section class="cell code"><pre><code>${escapeHtml(cell.source)}</code></pre>${outputsHtml}</section>`;
	}).join('\n');

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>${escapeHtml(title)}</title>
<style>
body { font-family: system-ui, sans-serif; background: #0E0D16; color: #E6E2F0; max-width: 960px; margin: 24px auto; padding: 0 16px; }
.cell { background: #1B1928; border: 1px solid rgba(255,255,255,0.14); border-radius: 8px; padding: 14px 16px; margin-bottom: 14px; }
pre { white-space: pre-wrap; margin: 0; font-family: monospace; }
.out { margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.1); }
.error { color: #F87171; }
</style>
</head>
<body>
${cellBlocks}
</body>
</html>
`;
}
