# Design: Polish Tarot Notebook with Exact Google Colab Layout & Arcana Colors

## Context

See `proposal.md`. `extensions/tarot-notebook/media/notebook.css` and `notebook.js` currently render a two-column grid where `.nb-gutter` sits inside `.nb-cell` and `.nb-outputs` has its own inner border.

## Goals / Non-Goals

**Goals:**
- Match Google Colab's visual hierarchy: outer `44px` gutter, unified code+output box (`6px` radius), seamless Markdown flow, hover `+ Code` / `+ Text` divider pills, and collapsible Table of Contents drawer.
- Map every Colab token (`--colab-surface-container-low-color`, `--colab-primary-surface-color`, `--colab-border-color`, `--colab-primary-color`, etc.) to Tarot Arcana `--vscode-*` variables.
- Keep zero `innerHTML` and strict `nonce` CSP.

**Non-Goals:**
- Changing kernel protocol, `tarot_kernel_bridge.py`, or `src/vs/`.

## Decisions

- **Outer Gutter Grid Layout:** Move `.nb-cell-box` (unified code + `.nb-outputs` divider) into column 2 (`1fr`) while column 1 (`44px`) holds `.nb-gutter` (`▶` / `[n]` and output `▾` chevron, or Markdown heading `▾` chevron). Thus borders wrap only column 2, matching Colab's screenshots.
- **Colab-to-Arcana Token Mapping:**
  - Outer shell / ToC: `--nb-shell` (`var(--vscode-sideBar-background, #100F17)`)
  - Notebook surface: `--nb-canvas` (`var(--vscode-notebook-editorBackground, #16141E)`)
  - Code / input box: `--nb-card` (`var(--vscode-notebook-cellEditorBackground, #1E1B2B)`)
  - Border / divider: `--nb-border` (`var(--vscode-notebook-cellBorderColor, rgba(255,255,255,0.14))`)
  - Active focus ring: `--nb-focus` (`var(--vscode-notebook-focusedCellBorder, #8B5CF6)`)
- **Table of Contents Drawer:** Rendered client-side in `notebook.js` from `state.cells` (`H1`–`H3`), toggled via a toolbar `ToC` button (`240px` left drawer on desktop, collapsible).

## Risks / Trade-offs

- **Narrow editor widths:** When the editor pane is `< 720px`, a `240px` ToC drawer squeezes cells. → Mitigation: auto-collapse ToC by default when `window.innerWidth < 820` or toggleable via the toolbar button.
