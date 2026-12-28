/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/
(function () {
	'use strict';

	const vscode = acquireVsCodeApi();
	const root = document.getElementById('app');

	let state = {
		cells: [],
		activeCellId: null,
		editingMarkdownIds: new Set(),
		collapsedHeadingIds: new Set(),
		collapsedOutputIds: new Set(),
		showToc: true,
		runningCellIds: new Set(),
		kernel: null,
		trusted: true,
		safeMode: false,
		// Set by a preview block's dblclick so the textarea that replaces it on the next
		// render can land the caret near what was actually clicked, instead of at offset 0.
		pendingCaretCellId: null,
		pendingCaretOffset: 0,
	};

	const PY_KEYWORDS = new Set([
		'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break',
		'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally',
		'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal',
		'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
	]);
	const PY_BUILTINS = new Set([
		'self', 'cls', 'print', 'len', 'range', 'str', 'int', 'float', 'bool',
		'list', 'dict', 'set', 'tuple', 'enumerate', 'zip', 'map', 'filter',
		'isinstance', 'type', 'Exception', 'ValueError', 'TypeError', 'NotImplementedError',
	]);

	let renderQueued = false;
	function scheduleRender() {
		if (renderQueued) {
			return;
		}
		renderQueued = true;
		requestAnimationFrame(() => {
			renderQueued = false;
			render();
		});
	}

	const TAB_INDENT = '    ';
	const DEAD_KEY_QUOTE_MAP = {
		'\u00a8': '"', // diaeresis (¨) -> double quote
		'\u00b4': "'", // acute accent (´) -> single quote
	};

	/**
	 * Replaces non-ASCII dead-key diacritics (¨, ´) with ASCII quotes when committed
	 * outside an active IME composition (e.g. Linux/Electron webview dead-key fallback).
	 */
	function normalizeDeadKeyQuote(ta, inputEvent) {
		if (!inputEvent || inputEvent.isComposing || !inputEvent.data) {
			return;
		}
		const replacement = DEAD_KEY_QUOTE_MAP[inputEvent.data];
		if (!replacement) {
			return;
		}
		const pos = ta.selectionStart;
		if (typeof pos !== 'number' || pos < 1 || ta.value[pos - 1] !== inputEvent.data) {
			return;
		}
		const end = ta.selectionEnd;
		ta.value = ta.value.slice(0, pos - 1) + replacement + ta.value.slice(pos);
		ta.setSelectionRange(pos, typeof end === 'number' ? end : pos);
	}

	/**
	 * Indents or outdents the current selection inside a cell textarea using 4 spaces
	 * so pressing Tab inserts indentation instead of moving focus to the next control.
	 */
	function applyTabIndent(ta, shiftKey) {
		const start = ta.selectionStart ?? 0;
		const end = ta.selectionEnd ?? 0;
		const val = ta.value;

		if (!shiftKey) {
			const hasMultilineSelection = start !== end && val.slice(start, end).includes('\n');
			if (!hasMultilineSelection) {
				ta.value = val.slice(0, start) + TAB_INDENT + val.slice(end);
				const nextPos = start + TAB_INDENT.length;
				ta.setSelectionRange(nextPos, nextPos);
				return;
			}
			const lineStart = start === 0 ? 0 : val.lastIndexOf('\n', start - 1) + 1;
			const effectiveEnd = end > start && val[end - 1] === '\n' ? end - 1 : end;
			const block = val.slice(lineStart, effectiveEnd);
			const lines = block.split('\n');
			const indented = lines.map(line => TAB_INDENT + line).join('\n');
			ta.value = val.slice(0, lineStart) + indented + val.slice(effectiveEnd);
			ta.setSelectionRange(start + TAB_INDENT.length, end + TAB_INDENT.length * lines.length);
			return;
		}

		const lineStart = start === 0 ? 0 : val.lastIndexOf('\n', start - 1) + 1;
		const effectiveEnd = end > start && val[end - 1] === '\n' ? end - 1 : end;
		const nextNl = val.indexOf('\n', effectiveEnd);
		const lineEnd = nextNl === -1 ? val.length : nextNl;
		const block = val.slice(lineStart, lineEnd);
		const lines = block.split('\n');

		let firstRemoved = 0;
		let totalRemoved = 0;
		let lastLineOrigStart = lineStart;
		let lastLineRemoved = 0;
		const outdented = lines.map((line, idx) => {
			let removed = 0;
			if (line.startsWith('\t')) {
				removed = 1;
			} else {
				while (removed < TAB_INDENT.length && removed < line.length && line[removed] === ' ') {
					removed++;
				}
			}
			if (idx === 0) {
				firstRemoved = removed;
			}
			if (idx === lines.length - 1) {
				lastLineRemoved = removed;
			} else {
				lastLineOrigStart += line.length + 1;
			}
			totalRemoved += removed;
			return line.slice(removed);
		}).join('\n');

		if (totalRemoved === 0) {
			return;
		}
		ta.value = val.slice(0, lineStart) + outdented + val.slice(lineEnd);
		const newStart = Math.max(lineStart, start - firstRemoved);
		if (start === end) {
			ta.setSelectionRange(newStart, newStart);
		} else {
			const lastLineNewStart = lastLineOrigStart - (totalRemoved - lastLineRemoved);
			const newEnd = Math.max(newStart, lastLineNewStart, end - totalRemoved);
			ta.setSelectionRange(newStart, newEnd);
		}
	}

	// `rows` only counts literal newlines, not the visual lines `white-space: pre-wrap`
	// wraps long ones into, so it undersizes the textarea for wrapped prose and clips it
	// (the box has `overflow: hidden`, no scrollbar, by design — see .nb-textarea-md).
	// Must run after `ta` is attached to the document: `scrollHeight` needs real layout.
	function autoSizeMarkdownTextarea(ta) {
		ta.style.height = 'auto';
		ta.style.height = `${ta.scrollHeight}px`;
	}

	// `lines` must be the same `source.split(/\r?\n/)` array a `data-src-line` index was
	// captured against — the two always agree on where line boundaries fall.
	function lineIndexToOffset(lines, lineIdx) {
		let offset = 0;
		for (let k = 0; k < lineIdx && k < lines.length; k++) {
			offset += lines[k].length + 1;
		}
		return offset;
	}

	function el(tag, className, text) {
		const node = document.createElement(tag);
		if (className) {
			node.className = className;
		}
		if (text !== undefined) {
			node.textContent = text;
		}
		return node;
	}

	function post(type, payload) {
		vscode.postMessage({ type, ...(payload || {}) });
	}

	function renderPythonTokens(preNode, code) {
		preNode.textContent = '';
		const src = String(code || '') + (String(code || '').endsWith('\n') ? ' ' : '');
		const tokenRe = /(#[^\n]*|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
		let lastIdx = 0;
		let match;
		while ((match = tokenRe.exec(src)) !== null) {
			if (match.index > lastIdx) {
				preNode.appendChild(document.createTextNode(src.slice(lastIdx, match.index)));
			}
			const tok = match[0];
			let cls = '';
			if (tok.startsWith('#')) {
				cls = 'tok-cmt';
			} else if (tok.startsWith('"') || tok.startsWith("'")) {
				cls = 'tok-str';
			} else if (/^\d/.test(tok)) {
				cls = 'tok-num';
			} else if (PY_KEYWORDS.has(tok)) {
				cls = 'tok-kw';
			} else if (PY_BUILTINS.has(tok)) {
				cls = 'tok-bi';
			}
			if (cls) {
				preNode.appendChild(el('span', cls, tok));
			} else {
				preNode.appendChild(document.createTextNode(tok));
			}
			lastIdx = tokenRe.lastIndex;
		}
		if (lastIdx < src.length) {
			preNode.appendChild(document.createTextNode(src.slice(lastIdx)));
		}
	}

	function appendInlineFormatted(parent, text) {
		const parts = String(text).split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g);
		for (const part of parts) {
			if (!part) {
				continue;
			}
			if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
				parent.appendChild(el('code', '', part.slice(1, -1)));
			} else if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
				parent.appendChild(el('strong', '', part.slice(2, -2)));
			} else if (part.startsWith('*') && part.endsWith('*') && part.length >= 2) {
				parent.appendChild(el('em', '', part.slice(1, -1)));
			} else {
				parent.appendChild(document.createTextNode(part));
			}
		}
	}

	function extractMarkdownHeadings(source) {
		const headings = [];
		const lines = String(source || '').split(/\r?\n/);
		let inFence = false;
		for (const line of lines) {
			if (/^\s*```/.test(line)) {
				inFence = !inFence;
				continue;
			}
			if (inFence) {
				continue;
			}
			const m = line.trim().match(/^(#{1,3})\s+(.+)$/);
			if (m) {
				headings.push({ level: m[1].length, text: m[2].trim() });
			}
		}
		return headings;
	}

	function renderSafeMarkdown(container, source, cellId) {
		const lines = String(source || '').split(/\r?\n/);
		let i = 0;
		let headingIdx = 0;
		while (i < lines.length) {
			const line = lines[i];
			const trimmed = line.trim();
			if (!trimmed) {
				i++;
				continue;
			}
			const blockStartLine = i;
			const fence = trimmed.match(/^```\s*([A-Za-z0-9_+-]*)\s*$/);
			if (fence) {
				const lang = fence[1].toLowerCase();
				i++;
				const codeLines = [];
				while (i < lines.length && !/^\s*```/.test(lines[i])) {
					codeLines.push(lines[i]);
					i++;
				}
				if (i < lines.length) {
					i++; // Skip the closing fence.
				}
				const code = codeLines.join('\n');
				if (lang === 'mermaid') {
					const mermaidContainer = el('div', 'nb-mermaid');
					mermaidContainer.dataset.srcLine = String(blockStartLine);
					container.appendChild(mermaidContainer);
					if (window.__tarotMermaid) {
						window.__tarotMermaid.render(code, mermaidContainer);
					} else {
						mermaidContainer.textContent = code;
					}
				} else {
					const pre = el('pre', 'nb-md-code');
					pre.dataset.srcLine = String(blockStartLine);
					pre.appendChild(el('code', '', code));
					container.appendChild(pre);
				}
				continue;
			}
			const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
			if (heading) {
				const h = el('h' + heading[1].length);
				h.id = `nb-h-${cellId}-${headingIdx++}`;
				h.dataset.srcLine = String(blockStartLine);
				appendInlineFormatted(h, heading[2]);
				container.appendChild(h);
				i++;
				continue;
			}
			if (trimmed.startsWith('>')) {
				const bqLines = [];
				while (i < lines.length && lines[i].trim() && (lines[i].trim().startsWith('>') || !/^(#{1,3}\s|[-*]\s|\d+\.\s|\|)/.test(lines[i].trim()))) {
					bqLines.push(lines[i].trim().replace(/^>\s?/, ''));
					i++;
					if (i < lines.length && !lines[i].trim()) {
						break;
					}
				}
				const bq = el('blockquote');
				bq.dataset.srcLine = String(blockStartLine);
				appendInlineFormatted(bq, bqLines.join(' '));
				container.appendChild(bq);
				continue;
			}
			if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?\s*[-:]+/.test(lines[i + 1])) {
				const table = el('table');
				table.dataset.srcLine = String(blockStartLine);
				const thead = el('thead');
				const headerRow = el('tr');
				const headers = trimmed.replace(/^\||\|$/g, '').split('|').map(s => s.trim());
				for (const hText of headers) {
					const th = el('th');
					appendInlineFormatted(th, hText);
					headerRow.appendChild(th);
				}
				thead.appendChild(headerRow);
				table.appendChild(thead);
				i += 2;
				const tbody = el('tbody');
				while (i < lines.length && lines[i].trim().includes('|')) {
					const row = el('tr');
					const cols = lines[i].trim().replace(/^\||\|$/g, '').split('|').map(s => s.trim());
					for (const col of cols) {
						const td = el('td');
						appendInlineFormatted(td, col);
						row.appendChild(td);
					}
					tbody.appendChild(row);
					i++;
				}
				table.appendChild(tbody);
				container.appendChild(table);
				continue;
			}
			if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
				const isOrdered = /^\d+\.\s+/.test(trimmed);
				const list = el(isOrdered ? 'ol' : 'ul');
				list.dataset.srcLine = String(blockStartLine);
				while (i < lines.length) {
					const cur = lines[i].trim();
					if (!cur) {
						i++;
						if (i < lines.length && (isOrdered ? /^\d+\.\s+/ : /^[-*]\s+/).test(lines[i].trim())) {
							continue;
						}
						break;
					}
					if ((isOrdered ? /^\d+\.\s+/ : /^[-*]\s+/).test(cur)) {
						const itemLines = [cur.replace(/^([-*]|\d+\.)\s+/, '')];
						i++;
						while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|[-*]\s|\d+\.\s|>|\|)/.test(lines[i].trim())) {
							itemLines.push(lines[i].trim());
							i++;
						}
						const li = el('li');
						appendInlineFormatted(li, itemLines.join(' '));
						list.appendChild(li);
					} else {
						break;
					}
				}
				container.appendChild(list);
				continue;
			}
			const pLines = [trimmed];
			i++;
			while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|[-*]\s|\d+\.\s|>|\|)/.test(lines[i].trim())) {
				pLines.push(lines[i].trim());
				i++;
			}
			const p = el('p');
			p.dataset.srcLine = String(blockStartLine);
			appendInlineFormatted(p, pLines.join(' '));
			container.appendChild(p);
		}
	}

	function renderOutputs(container, outputs) {
		const box = el('div', 'nb-outputs');
		for (const out of outputs) {
			if (out.output_type === 'stream') {
				const cls = out.name === 'stderr' ? 'nb-out-stream nb-out-stderr' : 'nb-out-stream';
				box.appendChild(el('pre', cls, out.cleanText ?? out.text ?? ''));
				continue;
			}
			if (out.output_type === 'error') {
				const tb = out.cleanTraceback || `${out.ename || 'Error'}: ${out.evalue || ''}`;
				box.appendChild(el('pre', 'nb-out-error', tb));
				continue;
			}
			const data = out.data || {};
			if (typeof data['image/png'] === 'string') {
				const img = el('img', 'nb-out-img');
				img.src = `data:image/png;base64,${data['image/png']}`;
				img.alt = 'Cell output';
				box.appendChild(img);
				continue;
			}
			if (typeof data['text/html'] === 'string') {
				const frame = el('iframe', 'nb-out-html-frame');
				frame.setAttribute('sandbox', '');
				frame.srcdoc = data['text/html'];
				box.appendChild(frame);
				continue;
			}
			if (typeof data['text/plain'] === 'string') {
				box.appendChild(el('pre', 'nb-out-stream', data['text/plain']));
			}
		}
		container.appendChild(box);
	}

	function computeHiddenCells(cells) {
		const hidden = new Set();
		let collapsedLevel = null;
		for (const c of cells) {
			let headingLevel = null;
			if (c.cell_type === 'markdown') {
				const m = String(c.source || '').trim().match(/^(#{1,3})\s+/);
				if (m) {
					headingLevel = m[1].length;
				}
			}
			if (collapsedLevel !== null) {
				if (headingLevel !== null && headingLevel <= collapsedLevel) {
					collapsedLevel = null;
				} else {
					hidden.add(c.id);
					continue;
				}
			}
			if (headingLevel !== null && state.collapsedHeadingIds.has(c.id)) {
				collapsedLevel = headingLevel;
			}
		}
		return hidden;
	}

	function createDivider(insertIndex) {
		const div = el('div', 'nb-divider');
		const codePill = el('button', 'nb-divider-pill', '+ Code');
		codePill.onclick = () => post('insertCell', { index: insertIndex, cellType: 'code' });
		const textPill = el('button', 'nb-divider-pill', '+ Text');
		textPill.onclick = () => post('insertCell', { index: insertIndex, cellType: 'markdown' });
		div.append(codePill, textPill);
		return div;
	}

	function render() {
		if (!root) {
			return;
		}
		const activeEl = document.activeElement;
		const focusedCellId = activeEl && activeEl.dataset ? activeEl.dataset.cellId : null;
		const selStart = activeEl && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;

		root.textContent = '';

		// Toolbar
		const toolbar = el('div', 'nb-toolbar');
		const left = el('div', 'nb-toolbar-group');
		const tocBtn = el('button', 'nb-btn', '☰ Contents');
		tocBtn.onclick = () => { state.showToc = !state.showToc; scheduleRender(); };
		const addCodeBtn = el('button', 'nb-btn', '+ Code');
		addCodeBtn.onclick = () => post('insertCell', { index: state.cells.length, cellType: 'code' });
		const addMdBtn = el('button', 'nb-btn', '+ Text');
		addMdBtn.onclick = () => post('insertCell', { index: state.cells.length, cellType: 'markdown' });
		const runAllBtn = el('button', 'nb-btn nb-btn-primary', '▶ Run all');
		runAllBtn.onclick = () => post('runAll');
		const clearBtn = el('button', 'nb-btn', 'Clear');
		clearBtn.onclick = () => post('clearAllOutputs');
		const restartBtn = el('button', 'nb-btn', 'Restart');
		restartBtn.onclick = () => post('restartKernel');
		const interruptBtn = el('button', 'nb-btn', 'Interrupt');
		interruptBtn.onclick = () => post('interruptKernel');
		left.append(tocBtn, addCodeBtn, addMdBtn, runAllBtn, clearBtn, restartBtn, interruptBtn);

		const right = el('div', 'nb-toolbar-group');
		const kernelBtn = el('button', 'nb-kernel-pill');
		const dot = el('span', state.kernel ? 'nb-kernel-dot connected' : 'nb-kernel-dot');
		kernelBtn.append(dot, el('span', '', state.kernel ? state.kernel.label : 'Connect'));
		kernelBtn.onclick = () => post('selectKernel');
		const exportPyBtn = el('button', 'nb-btn', 'Export .py');
		exportPyBtn.onclick = () => post('exportPython');
		right.append(kernelBtn, exportPyBtn);
		toolbar.append(left, right);
		root.appendChild(toolbar);

		// Workspace (ToC + main cells)
		const workspace = el('div', 'nb-workspace');
		const toc = el('aside', state.showToc && window.innerWidth >= 720 ? 'nb-toc' : 'nb-toc hidden');
		toc.appendChild(el('div', 'nb-toc-title', 'Table of contents'));
		for (const c of state.cells) {
			if (c.cell_type !== 'markdown') {
				continue;
			}
			const headings = extractMarkdownHeadings(c.source);
			headings.forEach((h, hIdx) => {
				const tocItem = el('button', `nb-toc-item lvl-${h.level}`, h.text);
				tocItem.onclick = () => {
					state.activeCellId = c.id;
					state.collapsedHeadingIds.delete(c.id);
					scheduleRender();
					requestAnimationFrame(() => {
						const headingEl = document.getElementById(`nb-h-${c.id}-${hIdx}`);
						const target = headingEl || root.querySelector(`[data-row-id="${c.id}"]`);
						target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
					});
				};
				toc.appendChild(tocItem);
			});
		}
		workspace.appendChild(toc);

		const mainScroll = el('div', 'nb-main-scroll');
		if (!state.trusted || state.safeMode) {
			mainScroll.appendChild(el(
				'div',
				'nb-trust-banner',
				state.safeMode
					? 'Tarot Safe Mode is active: kernel execution and rich HTML outputs are disabled.'
					: 'Workspace is untrusted: trust this workspace to discover local environments and run cells.',
			));
		}

		const list = el('div', 'nb-cells');
		const hidden = computeHiddenCells(state.cells);
		list.appendChild(createDivider(0));

		state.cells.forEach((cell, idx) => {
			if (hidden.has(cell.id)) {
				return;
			}
			const isMd = cell.cell_type === 'markdown';
			const isActive = state.activeCellId === cell.id;
			const isRunning = state.runningCellIds.has(cell.id);
			const hasOutputs = !isMd && Array.isArray(cell.outputs) && cell.outputs.length > 0;
			const headingMatch = isMd ? String(cell.source || '').trim().match(/^(#{1,3})\s+(.+)$/) : null;

			const row = el('div', `nb-row${isMd ? ' is-md' : ''}${isActive ? ' active' : ''}`);
			row.dataset.rowId = cell.id;
			row.onclick = () => {
				if (state.activeCellId !== cell.id) {
					state.activeCellId = cell.id;
					scheduleRender();
				}
			};

			// Outer left gutter
			const gutter = el('div', 'nb-gutter');
			if (isMd && headingMatch) {
				const isCollapsed = state.collapsedHeadingIds.has(cell.id);
				const colBtn = el('button', 'nb-gutter-chevron', isCollapsed ? '▸' : '▾');
				colBtn.title = isCollapsed ? 'Expand section' : 'Collapse section';
				colBtn.onclick = e => {
					e.stopPropagation();
					if (isCollapsed) {
						state.collapsedHeadingIds.delete(cell.id);
					} else {
						state.collapsedHeadingIds.add(cell.id);
					}
					scheduleRender();
				};
				gutter.appendChild(colBtn);
			} else if (!isMd) {
				const playBtn = el('button', `nb-play-btn${isRunning ? ' running' : ''}`, isRunning ? '■' : '▶');
				playBtn.title = isRunning ? 'Interrupt' : 'Run Cell (Shift+Enter)';
				playBtn.onclick = e => {
					e.stopPropagation();
					post(isRunning ? 'interruptKernel' : 'runCell', { cellId: cell.id });
				};
				gutter.appendChild(playBtn);
				const ecLabel = cell.execution_count !== null && cell.execution_count !== undefined
					? `[${cell.execution_count}]`
					: '[ ]';
				gutter.appendChild(el('span', 'nb-exec-count', ecLabel));

				if (hasOutputs) {
					const outCol = state.collapsedOutputIds.has(cell.id);
					const outBtn = el('button', 'nb-gutter-chevron', outCol ? '▸' : '▾');
					outBtn.title = outCol ? 'Show output' : 'Hide output';
					outBtn.onclick = e => {
						e.stopPropagation();
						if (outCol) {
							state.collapsedOutputIds.delete(cell.id);
						} else {
							state.collapsedOutputIds.add(cell.id);
						}
						scheduleRender();
					};
					gutter.appendChild(outBtn);
				}
			}
			row.appendChild(gutter);

			// Unified cell box
			const box = el('div', 'nb-cell-box');
			const actions = el('div', 'nb-cell-actions');
			const upBtn = el('button', 'nb-icon-btn', '↑');
			upBtn.onclick = e => { e.stopPropagation(); post('moveCell', { cellId: cell.id, delta: -1 }); };
			const downBtn = el('button', 'nb-icon-btn', '↓');
			downBtn.onclick = e => { e.stopPropagation(); post('moveCell', { cellId: cell.id, delta: 1 }); };
			const editBtn = el('button', 'nb-icon-btn', '✎');
			editBtn.title = 'Edit Cell';
			editBtn.onclick = e => {
				e.stopPropagation();
				if (isMd) {
					state.editingMarkdownIds.add(cell.id);
					scheduleRender();
				}
			};
			const agentFixBtn = el('button', 'nb-icon-btn', '✦ AI');
			agentFixBtn.onclick = e => { e.stopPropagation(); post('agentAction', { cellId: cell.id, action: 'fix' }); };
			const delBtn = el('button', 'nb-icon-btn', '✕');
			delBtn.onclick = e => { e.stopPropagation(); post('deleteCell', { cellId: cell.id }); };
			actions.append(upBtn, downBtn);
			if (isMd) {
				actions.appendChild(editBtn);
			}
			actions.append(agentFixBtn, delBtn);
			box.appendChild(actions);

			if (isMd && !state.editingMarkdownIds.has(cell.id)) {
				const preview = el('div', 'nb-md-preview');
				renderSafeMarkdown(preview, cell.source || '*Double-click to edit Markdown*', cell.id);
				preview.ondblclick = e => {
					state.editingMarkdownIds.add(cell.id);
					state.pendingCaretCellId = cell.id;
					const source = String(cell.source || '');
					const blockEl = e.target.closest('[data-src-line]');
					state.pendingCaretOffset = blockEl
						? lineIndexToOffset(source.split(/\r?\n/), Number(blockEl.dataset.srcLine))
						: source.length;
					scheduleRender();
				};
				box.appendChild(preview);
			} else if (isMd) {
				const ta = el('textarea', 'nb-textarea nb-textarea-md');
				ta.value = cell.source || '';
				ta.dataset.cellId = cell.id;
				const syncMarkdown = () => {
					cell.source = ta.value;
					autoSizeMarkdownTextarea(ta);
					post('updateCellSource', { cellId: cell.id, source: ta.value });
				};
				ta.oninput = syncMarkdown;
				ta.onkeydown = e => {
					if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
						e.preventDefault();
						applyTabIndent(ta, e.shiftKey);
						syncMarkdown();
					} else if (e.key === 'Enter' && e.shiftKey) {
						e.preventDefault();
						state.editingMarkdownIds.delete(cell.id);
						scheduleRender();
					}
				};
				box.appendChild(ta);
			} else {
				const codeWrap = el('div', 'nb-code-wrap');
				const pre = el('pre', 'nb-code-highlight');
				renderPythonTokens(pre, cell.source || '');

				const ta = el('textarea', 'nb-textarea nb-textarea-code');
				ta.value = cell.source || '';
				ta.dataset.cellId = cell.id;
				ta.spellcheck = false;
				const syncCode = e => {
					normalizeDeadKeyQuote(ta, e);
					cell.source = ta.value;
					renderPythonTokens(pre, ta.value);
					post('updateCellSource', { cellId: cell.id, source: ta.value });
				};
				ta.oninput = syncCode;
				ta.onkeydown = e => {
					if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
						e.preventDefault();
						applyTabIndent(ta, e.shiftKey);
						syncCode();
					} else if (e.key === 'Enter' && e.shiftKey) {
						e.preventDefault();
						post('runCell', { cellId: cell.id, advance: true });
					} else if (e.key === ' ' && e.ctrlKey) {
						e.preventDefault();
						post('complete', { cellId: cell.id, code: ta.value, cursorPos: ta.selectionStart });
					}
				};
				codeWrap.append(pre, ta);
				box.appendChild(codeWrap);
			}

			if (hasOutputs && !state.collapsedOutputIds.has(cell.id)) {
				renderOutputs(box, cell.outputs);
			}

			row.appendChild(box);
			list.appendChild(row);
			list.appendChild(createDivider(idx + 1));
		});

		mainScroll.appendChild(list);
		workspace.appendChild(mainScroll);
		root.appendChild(workspace);

		for (const ta of root.querySelectorAll('.nb-textarea-md')) {
			autoSizeMarkdownTextarea(ta);
		}

		if (focusedCellId) {
			const target = root.querySelector(`textarea[data-cell-id="${focusedCellId}"]`);
			if (target) {
				target.focus();
				if (selStart !== null) {
					target.setSelectionRange(selStart, selStart);
				}
			}
		} else if (state.pendingCaretCellId) {
			const target = root.querySelector(`textarea[data-cell-id="${state.pendingCaretCellId}"]`);
			if (target) {
				target.focus();
				const offset = Math.min(state.pendingCaretOffset, target.value.length);
				target.setSelectionRange(offset, offset);
			}
			state.pendingCaretCellId = null;
		}
	}

	window.addEventListener('message', event => {
		const msg = event.data;
		if (!msg || typeof msg !== 'object') {
			return;
		}
		if (msg.type === 'state') {
			state.cells = Array.isArray(msg.cells) ? msg.cells : [];
			state.kernel = msg.kernel || null;
			state.trusted = Boolean(msg.trusted);
			state.safeMode = Boolean(msg.safeMode);
			if (Array.isArray(msg.runningCellIds)) {
				state.runningCellIds = new Set(msg.runningCellIds);
			}
			if (!state.activeCellId && state.cells.length > 0) {
				state.activeCellId = state.cells[0].id;
			}
			scheduleRender();
		} else if (msg.type === 'completeResult' && Array.isArray(msg.matches) && msg.matches.length > 0) {
			const ta = root.querySelector(`textarea[data-cell-id="${msg.cellId}"]`);
			if (!ta) {
				return;
			}
			const existing = root.querySelector('.nb-completions');
			if (existing) {
				existing.remove();
			}
			const menu = el('div', 'nb-completions');
			for (const match of msg.matches.slice(0, 12)) {
				const item = el('div', 'nb-comp-item', match);
				item.onclick = () => {
					const before = ta.value.slice(0, msg.cursorStart);
					const after = ta.value.slice(msg.cursorEnd);
					ta.value = before + match + after;
					post('updateCellSource', { cellId: msg.cellId, source: ta.value });
					menu.remove();
					ta.focus();
				};
				menu.appendChild(item);
			}
			ta.parentElement.appendChild(menu);
		}
	});

	post('ready');
})();
