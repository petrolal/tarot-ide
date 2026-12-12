# Proposal: Polish Tarot Notebook with Exact Google Colab Layout & Arcana Colors

## Why

While `extensions/tarot-notebook/` provides standalone `.ipynb` editing and execution, its current webview layout differs noticeably from Google Colab: Markdown cells show a separate collapse pill above headings, code outputs sit in nested bordered boxes inside a card instead of sharing one unified container, the left gutter sits inside the cell border, and there is no collapsible Table of Contents sidebar or hover `+ Code` / `+ Text` divider pills. Aligning the layout and typography with Google Colab while mapping every surface and accent to the Tarot Arcana palette delivers the exact Colab ergonomics in Tarot's visual identity.

## What Changes

- Redesign `extensions/tarot-notebook/media/notebook.css` and `extensions/tarot-notebook/media/notebook.js` to match Google Colab's exact layout geometry and typography (`14px` chrome/markdown font, `font-weight: 500` headings, `line-height: 1.5`) mapped to Tarot Arcana Dark/Light tokens.
- Unify each code cell's editor and output into **one rounded container** (`6px` radius) separated by a subtle divider, with `[ ]` / `▶` and output collapse `▾` controls in the **outer left gutter**.
- Render Markdown cells seamlessly (`transparent` border when idle, `1px` Arcana focus outline when active) with inline `▾` section collapse chevrons in the left gutter and hover `+ Code` / `+ Text` insert pills between cells.
- Add a collapsible **Table of Contents** left sidebar inside the notebook webview listing `H1`–`H3` headings with scroll-to-cell and run-section actions.

## Capabilities

### New Capabilities
- `colab-notebook-layout`: Google Colab-exact notebook layout geometry, unified code+output containers, outer gutter controls, hover cell-insert pills, and Table of Contents drawer in Tarot Arcana colors.

### Modified Capabilities
<!-- None -->

## Impact

- `extensions/tarot-notebook/media/notebook.css`
- `extensions/tarot-notebook/media/notebook.js`
- `extensions/tarot-notebook/src/extension.ts` (if `runSection` / minor state helpers are added)
- Zero `src/vs/` edits; preserves strict `nonce` CSP and safe DOM rendering (`textContent` / `createElement`, zero `innerHTML`).
