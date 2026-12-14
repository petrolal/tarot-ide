/*---------------------------------------------------------------------------------------------
 *  Copyright (c) 2026 Lucas Petrola — Tarot IDE. All rights reserved.
 *  Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE and NOTICE.md.
 *--------------------------------------------------------------------------------------------*/

import mermaid from 'mermaid';

/**
 * Native Mermaid rendering for the Tarot Notebook webview (`media/notebook.js`'s
 * `renderSafeMarkdown`). Deliberately standalone from `extensions/mermaid-markdown-features`:
 * Tarot Notebook is a `CustomEditorProvider` webview, not a native `NotebookDocument`, so the
 * `vscode.markdown-it-renderer` extension point that extension's own notebook renderer plugs
 * into can never reach it — there is no bridge to share. Keeping this self-contained also means
 * a future upstream sync of the (Microsoft-owned) mermaid-markdown-features extension can never
 * break Tarot Notebook's own rendering, and vice versa.
 *
 * `securityLevel: 'strict'` matters here specifically because Mermaid is always invoked here,
 * one call per diagram, including diagrams whose source may have been written or edited by an
 * agent CLI via the "✦ AI" cell-fix action — it sanitizes diagram text (strips script-like
 * content from labels) the same way `mermaid-markdown-features`'s own notebook renderer relies
 * on Mermaid itself to do.
 */

type MermaidTheme = 'dark' | 'default';

function resolveMermaidTheme(): MermaidTheme {
	const body = document.body;
	return body.classList.contains('vscode-dark') || body.classList.contains('vscode-high-contrast')
		? 'dark'
		: 'default';
}

let renderSeq = 0;
let initializedTheme: MermaidTheme | undefined;

/**
 * Renders one Mermaid diagram into `container`. `mermaid.render()` returns an SVG *string* by
 * design (there is no DOM-construction API for it) — the only HTML Tarot Notebook ever assigns
 * via `innerHTML` is this, Mermaid's own sanitized output, never the raw diagram source text.
 *
 * `mermaid.initialize()` resets Mermaid's own internal id/counter state, which a notebook with
 * more than one diagram block made visible: calling it before every render (as this used to)
 * corrupted every diagram after the first, since their marker/style ids were handed out by a
 * counter that had just been reset back to the first diagram's values. Mermaid itself only
 * needs (re-)initializing when the resolved theme actually changes, e.g. a dark/light toggle.
 */
async function renderMermaidBlock(source: string, container: HTMLElement): Promise<void> {
	const id = `tarot-mermaid-${++renderSeq}`;
	try {
		const theme = resolveMermaidTheme();
		if (theme !== initializedTheme) {
			mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme });
			initializedTheme = theme;
		}
		const { svg } = await mermaid.render(id, source);
		container.innerHTML = svg;
		container.classList.remove('tarot-mermaid-error');
	} catch (err) {
		container.textContent = `Mermaid: ${err instanceof Error ? err.message : String(err)}`;
		container.classList.add('tarot-mermaid-error');
	}
}

declare global {
	interface Window {
		__tarotMermaid?: { readonly render: typeof renderMermaidBlock };
	}
}

window.__tarotMermaid = { render: renderMermaidBlock };
