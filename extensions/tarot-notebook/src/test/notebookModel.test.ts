/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NotebookDocumentModel, parseNotebookJson, serializeNotebookJson } from '../notebookModel';

describe('tarot-notebook.notebookModel', () => {
	it('preserves nbformat v4 metadata, cell IDs, and extra fields on round-trip', () => {
		const raw = JSON.stringify({
			nbformat: 4,
			nbformat_minor: 5,
			custom_top: 'keep-me',
			metadata: {
				kernelspec: { name: 'python3', display_name: 'Python 3' },
				language_info: { name: 'python' },
			},
			cells: [
				{
					id: 'cell-md-1',
					cell_type: 'markdown',
					metadata: { collapsed: true },
					attachments: { 'img.png': { 'image/png': 'abc' } },
					source: ['# Title\n', 'Body'],
				},
				{
					id: 'cell-code-1',
					cell_type: 'code',
					execution_count: 3,
					metadata: {},
					source: ['x = 1\n', 'print(x)'],
					outputs: [{ output_type: 'stream', name: 'stdout', text: ['1\n'] }],
				},
			],
		});

		const parsed = parseNotebookJson(raw);
		assert.equal(parsed.nbformat, 4);
		assert.equal(parsed.nbformat_minor, 5);
		assert.equal(parsed.extra?.custom_top, 'keep-me');
		assert.equal(parsed.cells[0].source, '# Title\nBody');
		assert.ok(parsed.cells[0].extra?.attachments);
		assert.equal(parsed.cells[1].execution_count, 3);
		assert.equal((parsed.cells[1].outputs?.[0] as { text?: string }).text, '1\n');

		const reserialized = JSON.parse(serializeNotebookJson(parsed)) as Record<string, unknown>;
		assert.equal(reserialized.custom_top, 'keep-me');
		const cells = reserialized.cells as Array<Record<string, unknown>>;
		assert.equal(cells[0].id, 'cell-md-1');
		assert.deepEqual(cells[0].source, ['# Title\n', 'Body']);
		assert.deepEqual(cells[0].attachments, { 'img.png': { 'image/png': 'abc' } });
	});

	it('supports cell CRUD, undo snapshot restoration, and clearAllOutputs', () => {
		const model = new NotebookDocumentModel('');
		assert.equal(model.getData().cells.length, 1);

		const { cell: added, prev: beforeInsert } = model.insertCell(1, 'markdown', '# Notes');
		assert.equal(model.getData().cells.length, 2);
		assert.equal(model.getData().cells[1].cell_type, 'markdown');

		const { moved } = model.moveCell(added.id, -1);
		assert.equal(moved, true);
		assert.equal(model.getData().cells[0].id, added.id);

		model.updateCellExecution(model.getData().cells[1].id, 1, [
			{ output_type: 'stream', name: 'stdout', text: 'ok\n' },
		]);
		const { cleared } = model.clearAllOutputs();
		assert.equal(cleared, true);
		assert.equal(model.getData().cells[1].execution_count, null);
		assert.deepEqual(model.getData().cells[1].outputs, []);

		model.replaceData(beforeInsert);
		assert.equal(model.getData().cells.length, 1);
	});
});
