/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

// Safe DOM Markdown, plain-text accessibility conversion, tool cards & disclosures for Agent Panel (TD-17).
(function () {
	'use strict';

	function toAccessiblePlainText(markdown) {
		const normalized = String(markdown || '').replace(/\r\n/g, '\n');
		if (!normalized.trim()) {
			return '';
		}
		const lines = normalized.split('\n');
		const out = [];
		let inFence = false;
		for (const line of lines) {
			const fenceMatch = line.match(/^```([a-zA-Z0-9_+-]*)\s*$/);
			if (fenceMatch) {
				if (!inFence) {
					inFence = true;
					out.push(fenceMatch[1] ? `--- Code (${fenceMatch[1]}) ---` : '--- Code ---');
				} else {
					inFence = false;
					out.push('--- End Code ---');
				}
				continue;
			}
			if (inFence) {
				out.push(line);
				continue;
			}
			if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
				out.push('---');
				continue;
			}
			let text = line;
			const headingMatch = text.match(/^#{1,6}\s+(.*)$/);
			if (headingMatch) {
				text = `${headingMatch[1].trim()}:`;
			} else {
				text = text.replace(/^\s*>\s?/, 'Quote: ');
				text = text.replace(/^\s*[-*+]\s+/, '- ');
			}
			text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)');
			text = text.replace(/`([^`]+)`/g, '$1');
			text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
			text = text.replace(/__([^_]+)__/g, '$1');
			text = text.replace(/~~([^~]+)~~/g, '$1');
			text = text.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1$2');
			text = text.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, '$1$2');
			out.push(text);
		}
		if (inFence) {
			out.push('--- End Code ---');
		}
		return out.join('\n').trim();
	}

	function renderPlainTextContent(container, text) {
		container.textContent = '';
		const pre = document.createElement('pre');
		pre.className = 'plain-text-body';
		pre.textContent = toAccessiblePlainText(text);
		container.appendChild(pre);
	}

	function appendInlineSegments(parent, text, onOpenLink) {
		const inlineRegex = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\((?:file:\/\/|https?:\/\/)[^)\s\n]+\))/g;
		let last = 0;
		let m;
		while ((m = inlineRegex.exec(text)) !== null) {
			if (m.index > last) {
				parent.appendChild(document.createTextNode(text.slice(last, m.index)));
			}
			const token = m[0];
			if (token.startsWith('`')) {
				const code = document.createElement('code');
				code.className = 'inline-code';
				code.textContent = token.slice(1, -1);
				parent.appendChild(code);
			} else if (token.startsWith('**')) {
				const strong = document.createElement('strong');
				strong.textContent = token.slice(2, -2);
				parent.appendChild(strong);
			} else {
				const linkMatch = /^\[([^\]\n]+)\]\(((?:file:\/\/|https?:\/\/)[^)\s\n]+)\)$/.exec(token);
				if (linkMatch) {
					const linkBtn = document.createElement('button');
					linkBtn.type = 'button';
					linkBtn.className = 'transcript-link';
					linkBtn.textContent = linkMatch[1];
					linkBtn.title = linkMatch[2];
					const targetUrl = linkMatch[2];
					linkBtn.addEventListener('click', () => {
						if (typeof onOpenLink === 'function') {
							onOpenLink(targetUrl);
						}
					});
					parent.appendChild(linkBtn);
				} else {
					parent.appendChild(document.createTextNode(token));
				}
			}
			last = inlineRegex.lastIndex;
		}
		if (last < text.length) {
			parent.appendChild(document.createTextNode(text.slice(last)));
		}
	}

	function appendTextBlocks(container, text, onOpenLink) {
		const lines = text.split('\n');
		let plainBuf = [];
		const flushPlain = () => {
			if (plainBuf.length === 0) { return; }
			const span = document.createElement('span');
			appendInlineSegments(span, plainBuf.join('\n'), onOpenLink);
			container.appendChild(span);
			plainBuf = [];
		};
		for (let i = 0; i < lines.length; i++) {
			const hm = lines[i].match(/^(#{1,4})\s+(.+)$/);
			if (hm) {
				flushPlain();
				const h = document.createElement('div');
				h.className = `msg-md-h msg-md-h${hm[1].length}`;
				appendInlineSegments(h, hm[2], onOpenLink);
				container.appendChild(h);
			} else {
				plainBuf.push(lines[i]);
			}
		}
		flushPlain();
	}

	function renderFormattedContent(container, rawText, options) {
		const translate = (options && typeof options.t === 'function') ? options.t : (k => k);
		const onOpenLink = options && options.onOpenLink;
		container.textContent = '';
		const fenceRegex = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
		let lastIndex = 0;
		let match;

		while ((match = fenceRegex.exec(rawText)) !== null) {
			if (match.index > lastIndex) {
				appendTextBlocks(container, rawText.slice(lastIndex, match.index), onOpenLink);
			}

			const lang = match[1] || 'code';
			const codeText = match[2];

			const block = document.createElement('div');
			block.className = 'code-block';

			const header = document.createElement('div');
			header.className = 'code-block-header';

			const langEl = document.createElement('span');
			langEl.textContent = lang;
			header.appendChild(langEl);

			const copyBtn = document.createElement('button');
			copyBtn.className = 'code-copy-btn';
			copyBtn.type = 'button';
			copyBtn.textContent = translate('copy');
			copyBtn.addEventListener('click', () => {
				if (navigator.clipboard) {
					navigator.clipboard.writeText(codeText).then(() => {
						copyBtn.textContent = translate('copied');
						setTimeout(() => { copyBtn.textContent = translate('copy'); }, 1200);
					}).catch(() => {});
				}
			});
			header.appendChild(copyBtn);
			block.appendChild(header);

			const pre = document.createElement('pre');
			pre.textContent = codeText;
			block.appendChild(pre);
			container.appendChild(block);

			lastIndex = fenceRegex.lastIndex;
		}

		if (lastIndex < rawText.length) {
			appendTextBlocks(container, rawText.slice(lastIndex), onOpenLink);
		}
	}

	function createToolCallCard(tool) {
		const row = document.createElement('div');
		row.className = 'tool-call-card';
		const icon = document.createElement('span');
		icon.className = 'tool-call-icon';
		const raw = String(tool || '');
		const lower = raw.toLowerCase();
		icon.textContent = lower.includes('write') || lower.includes('edit') || lower.includes('replace')
			? '✎'
			: lower.includes('bash') || lower.includes('shell') || lower.includes('run')
				? '⌘'
				: '◈';
		const labelSpan = document.createElement('span');
		labelSpan.className = 'tool-call-name';
		const parts = raw.split(/\s+(?=[./\w-]+\.\w+)/);
		labelSpan.textContent = parts[0] || raw;
		row.appendChild(icon);
		row.appendChild(labelSpan);
		if (parts.length > 1) {
			const chip = document.createElement('span');
			chip.className = 'tool-call-file-chip';
			chip.textContent = parts.slice(1).join(' ');
			row.appendChild(chip);
		}
		const check = document.createElement('span');
		check.className = 'tool-call-check';
		check.textContent = '✓';
		row.appendChild(check);
		return row;
	}

	function createDisclosure(label, itemsOrText) {
		const details = document.createElement('details');
		details.className = 'msg-disclosure';
		const summary = document.createElement('summary');
		summary.textContent = label;
		details.appendChild(summary);
		const body = document.createElement('div');
		body.className = 'disclosure-body';
		if (Array.isArray(itemsOrText)) {
			for (const tool of itemsOrText) {
				body.appendChild(createToolCallCard(tool));
			}
		} else {
			body.textContent = itemsOrText || '';
		}
		details.appendChild(body);
		return { details, summary, body };
	}

	window.TarotPanelMarkdown = {
		toAccessiblePlainText,
		renderPlainTextContent,
		renderFormattedContent,
		createToolCallCard,
		createDisclosure,
	};
})();
