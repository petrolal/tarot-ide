/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NotebookDocumentModel } from '../notebookModel';
import { exportNotebookToHtml, exportNotebookToPython, extractPythonCellAtLine } from '../notebookExport';
import { sanitizeNotebookHtml, stripAnsi } from '../outputSanitizer';

describe('tarot-notebook.outputSanitizer & export', () => {
	it('strips ANSI escapes and dangerous script/handler attributes from HTML outputs', () => {
		assert.equal(stripAnsi('\x1B[31mError:\x1B[0m boom'), 'Error: boom');
		const dirty = '<div onclick="alert(1)">ok</div><script>evil()</script><a href="javascript:void(0)">x</a>';
		const clean = sanitizeNotebookHtml(dirty);
		assert.equal(clean.includes('<script'), false);
		assert.equal(clean.includes('onclick'), false);
		assert.equal(clean.includes('javascript:'), false);
	});

	it('extracts # %% Python cells and exports .py and .html', () => {
		const py = '# %%\nx = 1\ny = 2\n# %% next\nprint(x + y)\n';
		const slice = extractPythonCellAtLine(py, 2);
		assert.equal(slice.code, 'x = 1\ny = 2');

		const model = new NotebookDocumentModel('');
		model.updateCellSource(model.getData().cells[0].id, 'print("hi")');
		model.insertCell(0, 'markdown', 'Header');

		const exportedPy = exportNotebookToPython(model.getData());
		assert.match(exportedPy, /# %% \[markdown\]/);
		assert.match(exportedPy, /# Header/);
		assert.match(exportedPy, /print\("hi"\)/);

		const exportedHtml = exportNotebookToHtml(model.getData(), 'Demo');
		assert.match(exportedHtml, /<title>Demo<\/title>/);
		assert.match(exportedHtml, /print\(&quot;hi&quot;\)/);
	});
});
