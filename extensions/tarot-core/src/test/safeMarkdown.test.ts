/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';

interface MockNode {
	readonly nodeType: 'element' | 'text' | 'fragment';
	readonly tagName?: string;
	className: string;
	dataset: Record<string, string>;
	textContent: string;
	children: MockNode[];
	appendChild(child: MockNode): MockNode;
	replaceChildren(...nodes: MockNode[]): void;
}

function createMockNode(nodeType: MockNode['nodeType'], tagName?: string, text = ''): MockNode {
	const node: MockNode = {
		nodeType,
		tagName,
		className: '',
		dataset: {},
		textContent: text,
		children: [],
		appendChild(child: MockNode) {
			if (child.nodeType === 'fragment') {
				this.children.push(...child.children);
				child.children = [];
			} else {
				this.children.push(child);
			}
			return child;
		},
		replaceChildren(...nodes: MockNode[]) {
			this.children = [];
			for (const n of nodes) {
				this.appendChild(n);
			}
		},
	};
	return node;
}

function collectText(node: MockNode): string {
	if (node.nodeType === 'text') {
		return node.textContent;
	}
	if (node.children.length === 0) {
		return node.textContent;
	}
	return node.children.map(collectText).join('');
}

function loadSafeMarkdown(): (container: MockNode, rawText: string) => void {
	const scriptPath = path.resolve(__dirname, '..', '..', 'media', 'webview', 'safeMarkdown.js');
	const code = fs.readFileSync(scriptPath, 'utf8');
	const mockDocument = {
		createDocumentFragment: () => createMockNode('fragment'),
		createElement: (tag: string) => createMockNode('element', tag.toLowerCase()),
		createTextNode: (text: string) => createMockNode('text', undefined, text),
	};
	const sandbox: Record<string, unknown> = {
		document: mockDocument,
		window: {},
	};
	vm.runInNewContext(code, sandbox, { timeout: 1000, filename: 'safeMarkdown.js' });
	const api = (sandbox.window as { TarotSafeMarkdown?: { render: (c: MockNode, s: string) => void } }).TarotSafeMarkdown;
	assert.ok(api && typeof api.render === 'function', 'TarotSafeMarkdown.render should be registered');
	return (container: MockNode, rawText: string) => {
		// Execute render under a tight VM timeout so any infinite loop fails immediately instead of hanging.
		(sandbox as { __c?: MockNode; __s?: string }).__c = container;
		(sandbox as { __c?: MockNode; __s?: string }).__s = rawText;
		vm.runInNewContext('window.TarotSafeMarkdown.render(__c, __s)', sandbox, { timeout: 500 });
	};
}

describe('safeMarkdown.js', () => {
	it('terminates and renders level 5 & 6 headings without hanging', () => {
		const render = loadSafeMarkdown();
		const root = createMockNode('element', 'div');
		const md = [
			'#### 3. Plano de Ação Ordenado',
			'',
			'##### Passo 1 — Validar fechamento completo',
			'- **Ação:** Verificar execução.',
			'',
			'###### Subdetalhe nível 6',
			'Texto normal.',
		].join('\n');

		render(root, md);

		const tags = root.children.map(c => c.tagName);
		assert.deepEqual(tags, ['h5', 'h6', 'ul', 'h6', 'p']);
		assert.equal(collectText(root.children[1]), 'Passo 1 — Validar fechamento completo');
		assert.equal(collectText(root.children[3]), 'Subdetalhe nível 6');
	});

	it('never enters an infinite loop on non-heading # lines, malformed SEND_MESSAGE, or weird markdown', () => {
		const render = loadSafeMarkdown();
		const trickyInputs = [
			'#',
			'##',
			'####### seven hashes',
			'#hashtag without space',
			'#include <stdio.h>',
			'[SEND_MESSAGE: invalid spaces]',
			'[SEND_MESSAGE:]',
			'[SEND_MESSAGE:',
			'---',
			'***',
			'___',
			'| a | b |\n| --- | --- |\n#not-a-heading | c |',
			'```ts\nconst x = 1;',
			'Line 1\n#not-a-heading\nLine 2',
		];

		for (const input of trickyInputs) {
			const root = createMockNode('element', 'div');
			render(root, input);
			assert.ok(root.children.length >= 1, `Expected rendered node(s) for input: ${JSON.stringify(input)}`);
		}
	});

	it('renders SEND_MESSAGE banners, horizontal rules, tables, code blocks, and lists', () => {
		const render = loadSafeMarkdown();
		const root = createMockNode('element', 'div');
		const md = [
			'### Summary',
			'',
			'---',
			'',
			'| Area | Status |',
			'| :--- | :--- |',
			'| Core | OK |',
			'',
			'[SEND_MESSAGE:success] All checks passed.',
		].join('\n');

		render(root, md);

		assert.deepEqual(root.children.map(c => c.tagName), ['h4', 'hr', 'table', 'div']);
		assert.equal(root.children[3].className, 'tmd-banner tmd-banner-success');
	});
});
