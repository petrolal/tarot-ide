/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

(function () {
	'use strict';

	function appendInline(parent, text) {
		// Supports `code`, **bold**, and *italic* via safe DOM text nodes only.
		const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
		let lastIndex = 0;
		let match;
		while ((match = pattern.exec(text)) !== null) {
			if (match.index > lastIndex) {
				parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
			}
			const token = match[0];
			if (token.startsWith('`')) {
				const code = document.createElement('code');
				code.className = 'tmd-inline-code';
				code.textContent = token.slice(1, -1);
				parent.appendChild(code);
			} else if (token.startsWith('**')) {
				const strong = document.createElement('strong');
				strong.textContent = token.slice(2, -2);
				parent.appendChild(strong);
			} else if (token.startsWith('*')) {
				const em = document.createElement('em');
				em.textContent = token.slice(1, -1);
				parent.appendChild(em);
			}
			lastIndex = pattern.lastIndex;
		}
		if (lastIndex < text.length) {
			parent.appendChild(document.createTextNode(text.slice(lastIndex)));
		}
	}

	const SEND_MESSAGE_RE = /^\[SEND_MESSAGE:([a-zA-Z0-9_-]+)\]\s*(.*)$/;
	const HEADING_RE = /^(#{1,6})\s+(.+)$/;
	const HR_RE = /^(?:---+|\*\*\*+|___+)$/;
	const UL_RE = /^\s*[-*]\s+/;
	const OL_RE = /^\s*\d+\.\s+/;

	function parseTableRow(line) {
		return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
	}

	function isTableSeparator(line) {
		return /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(line);
	}

	function isTableStart(lines, idx) {
		return idx + 1 < lines.length && lines[idx].trim().includes('|') && isTableSeparator(lines[idx + 1]);
	}

	function isBlockStart(lines, idx) {
		const line = lines[idx];
		const trimmed = line.trim();
		if (!trimmed) {
			return true;
		}
		return SEND_MESSAGE_RE.test(trimmed)
			|| trimmed.startsWith('```')
			|| HEADING_RE.test(trimmed)
			|| HR_RE.test(trimmed)
			|| isTableStart(lines, idx)
			|| UL_RE.test(line)
			|| OL_RE.test(line);
	}

	function renderMarkdown(container, rawText) {
		const frag = document.createDocumentFragment();
		const text = String(rawText || '').replace(/\r\n/g, '\n');
		if (!text.trim()) {
			container.replaceChildren(frag);
			return;
		}

		const lines = text.split('\n');
		let i = 0;

		while (i < lines.length) {
			const loopStart = i;
			const line = lines[i];
			const trimmed = line.trim();

			if (!trimmed) {
				i++;
				continue;
			}

			// Special Tarot workflow [SEND_MESSAGE:level] banner
			const sendMsg = trimmed.match(SEND_MESSAGE_RE);
			if (sendMsg) {
				const level = sendMsg[1].toLowerCase();
				const banner = document.createElement('div');
				banner.className = `tmd-banner tmd-banner-${level}`;
				const tag = document.createElement('span');
				tag.className = 'tmd-banner-tag';
				tag.textContent = level.toUpperCase();
				banner.appendChild(tag);
				const body = document.createElement('div');
				body.className = 'tmd-banner-body';
				appendInline(body, sendMsg[2]);
				banner.appendChild(body);
				frag.appendChild(banner);
				i++;
				continue;
			}

			// Fenced code block
			if (trimmed.startsWith('```')) {
				const lang = trimmed.slice(3).trim();
				const codeLines = [];
				i++;
				while (i < lines.length && !lines[i].trim().startsWith('```')) {
					codeLines.push(lines[i]);
					i++;
				}
				if (i < lines.length) {
					i++;
				}
				const pre = document.createElement('pre');
				pre.className = 'tmd-code-block';
				if (lang) {
					pre.dataset.lang = lang;
				}
				const code = document.createElement('code');
				code.textContent = codeLines.join('\n');
				pre.appendChild(code);
				frag.appendChild(pre);
				continue;
			}

			// Headings # .. ######
			const heading = trimmed.match(HEADING_RE);
			if (heading) {
				const rawLevel = heading[1].length;
				const tagLevel = Math.min(6, rawLevel + 1);
				const styleLevel = Math.min(4, rawLevel);
				const h = document.createElement(`h${tagLevel}`);
				h.className = `tmd-h tmd-h${styleLevel}`;
				appendInline(h, heading[2]);
				frag.appendChild(h);
				i++;
				continue;
			}

			// Horizontal rule
			if (HR_RE.test(trimmed)) {
				const hr = document.createElement('hr');
				hr.className = 'tmd-hr';
				frag.appendChild(hr);
				i++;
				continue;
			}

			// GFM Table
			if (isTableStart(lines, i)) {
				const headers = parseTableRow(lines[i]);
				i += 2;
				const table = document.createElement('table');
				table.className = 'tmd-table';
				const thead = document.createElement('thead');
				const trH = document.createElement('tr');
				for (const cell of headers) {
					const th = document.createElement('th');
					appendInline(th, cell);
					trH.appendChild(th);
				}
				thead.appendChild(trH);
				table.appendChild(thead);

				const tbody = document.createElement('tbody');
				while (i < lines.length && lines[i].trim().includes('|') && !HEADING_RE.test(lines[i].trim())) {
					const cells = parseTableRow(lines[i]);
					const tr = document.createElement('tr');
					for (const cell of cells) {
						const td = document.createElement('td');
						appendInline(td, cell);
						tr.appendChild(td);
					}
					tbody.appendChild(tr);
					i++;
				}
				table.appendChild(tbody);
				frag.appendChild(table);
				continue;
			}

			// Unordered list
			if (UL_RE.test(line)) {
				const ul = document.createElement('ul');
				ul.className = 'tmd-list';
				while (i < lines.length && UL_RE.test(lines[i])) {
					const li = document.createElement('li');
					appendInline(li, lines[i].replace(UL_RE, ''));
					ul.appendChild(li);
					i++;
				}
				frag.appendChild(ul);
				continue;
			}

			// Ordered list
			if (OL_RE.test(line)) {
				const ol = document.createElement('ol');
				ol.className = 'tmd-list';
				while (i < lines.length && OL_RE.test(lines[i])) {
					const li = document.createElement('li');
					appendInline(li, lines[i].replace(OL_RE, ''));
					ol.appendChild(li);
					i++;
				}
				frag.appendChild(ol);
				continue;
			}

			// Paragraph (collect consecutive plain lines; guaranteed to consume at least 1 line)
			const pLines = [];
			while (i < lines.length && !isBlockStart(lines, i)) {
				pLines.push(lines[i].trim());
				i++;
			}
			if (pLines.length === 0) {
				pLines.push(trimmed);
				i++;
			}
			const p = document.createElement('p');
			p.className = 'tmd-p';
			appendInline(p, pLines.join(' '));
			frag.appendChild(p);

			// Safety guard: guarantee forward progress on every iteration
			if (i <= loopStart) {
				i = loopStart + 1;
			}
		}

		container.replaceChildren(frag);
	}

	window.TarotSafeMarkdown = { render: renderMarkdown };
})();
