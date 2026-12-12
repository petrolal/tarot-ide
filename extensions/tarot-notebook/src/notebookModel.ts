/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'node:crypto';

export type NotebookCellType = 'code' | 'markdown' | 'raw';

export interface NotebookStreamOutput {
	readonly output_type: 'stream';
	readonly name: 'stdout' | 'stderr';
	readonly text: string;
}

export interface NotebookDisplayOutput {
	readonly output_type: 'execute_result' | 'display_data';
	readonly data: Record<string, unknown>;
	readonly metadata?: Record<string, unknown>;
	readonly execution_count?: number | null;
}

export interface NotebookErrorOutput {
	readonly output_type: 'error';
	readonly ename: string;
	readonly evalue: string;
	readonly traceback: readonly string[];
}

export type NotebookOutput =
	| NotebookStreamOutput
	| NotebookDisplayOutput
	| NotebookErrorOutput
	| Record<string, unknown>;

export interface NotebookCell {
	readonly id: string;
	readonly cell_type: NotebookCellType;
	readonly source: string;
	readonly metadata: Record<string, unknown>;
	readonly execution_count?: number | null;
	readonly outputs?: NotebookOutput[];
	readonly extra?: Record<string, unknown>;
}

export interface NotebookDocumentData {
	readonly nbformat: number;
	readonly nbformat_minor: number;
	readonly metadata: Record<string, unknown>;
	readonly cells: NotebookCell[];
	readonly extra?: Record<string, unknown>;
}

function normalizeSource(raw: unknown): string {
	if (typeof raw === 'string') {
		return raw;
	}
	if (Array.isArray(raw)) {
		return raw.map(line => (typeof line === 'string' ? line : String(line ?? ''))).join('');
	}
	return '';
}

function splitSourceLines(source: string): string[] {
	if (source.length === 0) {
		return [];
	}
	const lines = source.split('\n');
	return lines.map((line, idx) => (idx < lines.length - 1 ? `${line}\n` : line));
}

function normalizeOutputs(raw: unknown): NotebookOutput[] {
	if (!Array.isArray(raw)) {
		return [];
	}
	return raw.map(item => {
		if (!item || typeof item !== 'object') {
			return { output_type: 'stream', name: 'stdout', text: String(item ?? '') };
		}
		const obj = item as Record<string, unknown>;
		if (obj.output_type === 'stream') {
			return {
				...obj,
				output_type: 'stream',
				name: obj.name === 'stderr' ? 'stderr' : 'stdout',
				text: normalizeSource(obj.text),
			};
		}
		return obj;
	});
}

function cloneRecord(rec: Record<string, unknown> | undefined): Record<string, unknown> {
	return rec ? JSON.parse(JSON.stringify(rec)) as Record<string, unknown> : {};
}

export function createCellId(): string {
	return crypto.randomUUID().slice(0, 8);
}

export function createEmptyCell(type: NotebookCellType = 'code', source = ''): NotebookCell {
	const base: NotebookCell = {
		id: createCellId(),
		cell_type: type,
		source,
		metadata: {},
	};
	if (type === 'code') {
		return { ...base, execution_count: null, outputs: [] };
	}
	return base;
}

export function parseNotebookJson(rawText: string): NotebookDocumentData {
	const trimmed = rawText.trim();
	if (!trimmed) {
		return {
			nbformat: 4,
			nbformat_minor: 5,
			metadata: {},
			cells: [createEmptyCell('code', '')],
		};
	}

	const parsed = JSON.parse(trimmed) as Record<string, unknown>;
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new Error('Invalid notebook JSON: root must be an object.');
	}

	const knownTopKeys = new Set(['nbformat', 'nbformat_minor', 'metadata', 'cells']);
	const topExtra: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(parsed)) {
		if (!knownTopKeys.has(k)) {
			topExtra[k] = v;
		}
	}

	const rawCells = Array.isArray(parsed.cells) ? parsed.cells : [];
	const cells: NotebookCell[] = rawCells.map(rawCell => {
		const c = (rawCell && typeof rawCell === 'object' ? rawCell : {}) as Record<string, unknown>;
		const cellType: NotebookCellType =
			c.cell_type === 'markdown' || c.cell_type === 'raw' ? c.cell_type : 'code';
		const knownCellKeys = new Set(['id', 'cell_type', 'source', 'metadata', 'execution_count', 'outputs']);
		const cellExtra: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(c)) {
			if (!knownCellKeys.has(k)) {
				cellExtra[k] = v;
			}
		}
		const cell: NotebookCell = {
			id: typeof c.id === 'string' && c.id.trim() ? c.id.trim() : createCellId(),
			cell_type: cellType,
			source: normalizeSource(c.source),
			metadata: c.metadata && typeof c.metadata === 'object' && !Array.isArray(c.metadata)
				? cloneRecord(c.metadata as Record<string, unknown>)
				: {},
			...(Object.keys(cellExtra).length > 0 ? { extra: cellExtra } : {}),
		};
		if (cellType === 'code') {
			return {
				...cell,
				execution_count: typeof c.execution_count === 'number' ? c.execution_count : null,
				outputs: normalizeOutputs(c.outputs),
			};
		}
		return cell;
	});

	return {
		nbformat: typeof parsed.nbformat === 'number' ? parsed.nbformat : 4,
		nbformat_minor: typeof parsed.nbformat_minor === 'number' ? parsed.nbformat_minor : 5,
		metadata: parsed.metadata && typeof parsed.metadata === 'object' && !Array.isArray(parsed.metadata)
			? cloneRecord(parsed.metadata as Record<string, unknown>)
			: {},
		cells,
		...(Object.keys(topExtra).length > 0 ? { extra: topExtra } : {}),
	};
}

export function serializeNotebookJson(doc: NotebookDocumentData): string {
	const serializedCells = doc.cells.map(cell => {
		const out: Record<string, unknown> = {
			...(cell.extra ?? {}),
			cell_type: cell.cell_type,
			id: cell.id,
			metadata: cell.metadata,
			source: splitSourceLines(cell.source),
		};
		if (cell.cell_type === 'code') {
			out.execution_count = cell.execution_count ?? null;
			out.outputs = cell.outputs ?? [];
		}
		return out;
	});

	const root: Record<string, unknown> = {
		...(doc.extra ?? {}),
		cells: serializedCells,
		metadata: doc.metadata,
		nbformat: doc.nbformat,
		nbformat_minor: doc.nbformat_minor,
	};
	return `${JSON.stringify(root, null, 1)}\n`;
}

export function cloneNotebookData(doc: NotebookDocumentData): NotebookDocumentData {
	return JSON.parse(JSON.stringify(doc)) as NotebookDocumentData;
}

export class NotebookDocumentModel {
	private data: NotebookDocumentData;

	constructor(rawText: string) {
		this.data = parseNotebookJson(rawText);
	}

	getData(): NotebookDocumentData {
		return this.data;
	}

	replaceData(next: NotebookDocumentData): void {
		this.data = cloneNotebookData(next);
	}

	toJsonString(): string {
		return serializeNotebookJson(this.data);
	}

	insertCell(index: number, type: NotebookCellType = 'code', source = ''): { cell: NotebookCell; prev: NotebookDocumentData } {
		const prev = cloneNotebookData(this.data);
		const clamped = Math.max(0, Math.min(index, this.data.cells.length));
		const cell = createEmptyCell(type, source);
		const cells = [...this.data.cells];
		cells.splice(clamped, 0, cell);
		this.data = { ...this.data, cells };
		return { cell, prev };
	}

	deleteCell(cellId: string): { deleted: boolean; prev: NotebookDocumentData } {
		const prev = cloneNotebookData(this.data);
		const idx = this.data.cells.findIndex(c => c.id === cellId);
		if (idx < 0) {
			return { deleted: false, prev };
		}
		const cells = [...this.data.cells];
		cells.splice(idx, 1);
		if (cells.length === 0) {
			cells.push(createEmptyCell('code', ''));
		}
		this.data = { ...this.data, cells };
		return { deleted: true, prev };
	}

	moveCell(cellId: string, delta: -1 | 1): { moved: boolean; prev: NotebookDocumentData } {
		const prev = cloneNotebookData(this.data);
		const idx = this.data.cells.findIndex(c => c.id === cellId);
		const nextIdx = idx + delta;
		if (idx < 0 || nextIdx < 0 || nextIdx >= this.data.cells.length) {
			return { moved: false, prev };
		}
		const cells = [...this.data.cells];
		const [item] = cells.splice(idx, 1);
		cells.splice(nextIdx, 0, item);
		this.data = { ...this.data, cells };
		return { moved: true, prev };
	}

	updateCellSource(cellId: string, source: string): { updated: boolean; prev: NotebookDocumentData } {
		const prev = cloneNotebookData(this.data);
		const idx = this.data.cells.findIndex(c => c.id === cellId);
		if (idx < 0 || this.data.cells[idx].source === source) {
			return { updated: false, prev };
		}
		const cells = [...this.data.cells];
		cells[idx] = { ...cells[idx], source };
		this.data = { ...this.data, cells };
		return { updated: true, prev };
	}

	setCellType(cellId: string, cellType: NotebookCellType): { updated: boolean; prev: NotebookDocumentData } {
		const prev = cloneNotebookData(this.data);
		const idx = this.data.cells.findIndex(c => c.id === cellId);
		if (idx < 0 || this.data.cells[idx].cell_type === cellType) {
			return { updated: false, prev };
		}
		const cells = [...this.data.cells];
		const target = cells[idx];
		if (cellType === 'code') {
			cells[idx] = { ...target, cell_type: 'code', execution_count: null, outputs: [] };
		} else {
			const { execution_count: _ec, outputs: _out, ...rest } = target;
			cells[idx] = { ...rest, cell_type: cellType };
		}
		this.data = { ...this.data, cells };
		return { updated: true, prev };
	}

	updateCellExecution(
		cellId: string,
		executionCount: number | null,
		outputs: NotebookOutput[],
	): void {
		const idx = this.data.cells.findIndex(c => c.id === cellId);
		if (idx < 0 || this.data.cells[idx].cell_type !== 'code') {
			return;
		}
		const cells = [...this.data.cells];
		cells[idx] = {
			...cells[idx],
			execution_count: executionCount,
			outputs,
		};
		this.data = { ...this.data, cells };
	}

	clearAllOutputs(): { cleared: boolean; prev: NotebookDocumentData } {
		const prev = cloneNotebookData(this.data);
		let changed = false;
		const cells = this.data.cells.map(cell => {
			if (cell.cell_type !== 'code') {
				return cell;
			}
			if ((cell.outputs && cell.outputs.length > 0) || cell.execution_count !== null) {
				changed = true;
				return { ...cell, execution_count: null, outputs: [] };
			}
			return cell;
		});
		if (changed) {
			this.data = { ...this.data, cells };
		}
		return { cleared: changed, prev };
	}
}
