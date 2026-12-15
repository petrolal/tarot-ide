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

function cssVar(name: string, fallback: string): string {
	const value = getComputedStyle(document.body).getPropertyValue(name).trim();
	return value || fallback;
}

/**
 * Maps mermaid's 'base' theme onto the notebook's own Tarot palette (`media/notebook.css`'s
 * `--nb-*` custom properties, themselves backed by `--vscode-*` theme colors) instead of
 * mermaid's generic built-in dark/default themes, so diagrams match the rest of the notebook UI
 * and follow the user's VS Code color theme. Values are resolved to literal colors here (rather
 * than passed as `var(...)` references) because mermaid derives unset variables from these via
 * khroma color math, which needs real color strings, not CSS custom-property references.
 *
 * Borders use `--nb-muted` rather than the notebook chrome's own `--nb-border`: that one is a
 * translucent ~14%-alpha white meant for subtle static dividers, which all but disappears on
 * diagram node/cluster outlines on dimmer or lower-contrast displays. `--nb-muted` is solid and
 * reads clearly without the saturated glow a full accent color (e.g. `--nb-lavender`) gives a
 * border drawn around every node and cluster in the diagram.
 */
function buildThemeVariables(): Record<string, string> {
	const fg = cssVar('--nb-fg', '#F2EFE9');
	const muted = cssVar('--nb-muted', '#9A90B0');
	const border = muted;
	const card = cssVar('--nb-card', '#1E1B2B');
	const canvas = cssVar('--nb-canvas', '#16141E');
	const shell = cssVar('--nb-shell', '#100F17');
	const output = cssVar('--nb-output', '#13111C');
	const danger = cssVar('--nb-danger', '#F87171');
	const fontFamily = cssVar('--vscode-font-family', 'system-ui, sans-serif');
	return {
		background: output,
		primaryColor: card,
		primaryTextColor: fg,
		primaryBorderColor: border,
		secondaryColor: output,
		secondaryTextColor: fg,
		secondaryBorderColor: border,
		tertiaryColor: shell,
		tertiaryTextColor: fg,
		tertiaryBorderColor: border,
		lineColor: muted,
		textColor: fg,
		mainBkg: card,
		nodeBorder: border,
		nodeTextColor: fg,
		clusterBkg: shell,
		clusterBorder: border,
		edgeLabelBackground: canvas,
		titleColor: fg,
		noteBkgColor: output,
		noteTextColor: fg,
		noteBorderColor: border,
		errorBkgColor: card,
		errorTextColor: danger,
		fontFamily,
	};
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
			mermaid.initialize({
				startOnLoad: false,
				securityLevel: 'strict',
				theme: 'base',
				// Mermaid's 'neo' look (its default since v12) bakes a fixed light-gray
				// drop-shadow filter into every node/cluster rect, independent of theme
				// colors — it reads as a glow against a dark background. 'classic' has no
				// such filter.
				look: 'classic',
				themeVariables: buildThemeVariables(),
			});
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
