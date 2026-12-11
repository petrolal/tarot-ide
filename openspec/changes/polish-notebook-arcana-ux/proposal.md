# Proposal: Polish Jupyter Notebook Arcana UX

## Why

Jupyter notebooks opened in Tarot IDE (using `ms-toolsai.jupyter` on top of the host Notebook Editor) look visually unpolished because `Tarot Arcana Dark` and `Tarot Arcana Light` define zero `notebook.*` color tokens, and `Tarot Arcana Dark` is also missing Markdown `textCodeBlock.*`, `textPreformat.*`, and `textBlockQuote.*` tokens. As a result, cells sit flat without tonal stepping, active/selected cell borders are weak, and Markdown tables and inline code blocks fall back to harsh high-contrast defaults.

## What Changes

- Add the complete `notebook.*` surface, border, focus, insertion-indicator, and execution-status color tokens to `extensions/tarot-core/themes/tarot-dark-color-theme.json` and `extensions/tarot-core/themes/tarot-light-color-theme.json` aligned with the `Tarot Arcana` palette (`DESIGN.md`).
- Add `textCodeBlock.background`, `textPreformat.foreground`, `textPreformat.background`, `textBlockQuote.background`, and `textBlockQuote.border` to `tarot-dark-color-theme.json` (and align any missing `textPreformat.*` / `textBlockQuote.*` tokens in `tarot-light-color-theme.json`) so Markdown cells, tables, inline code pills, and callouts render cleanly.
- Keep all changes in `extensions/tarot-core/themes/` without modifying `src/vs/` unless theme tokens prove insufficient in a follow-up.

## Capabilities

### New Capabilities
<!-- None -->

### Modified Capabilities
- `ux-system`: Add notebook editor, cell surface, Markdown block, and execution status token coverage under the Tarot Arcana Design System.

## Impact

- `extensions/tarot-core/themes/tarot-dark-color-theme.json`
- `extensions/tarot-core/themes/tarot-light-color-theme.json`
- Zero `src/vs/` edits; zero runtime extension code changes; validated via JSON syntax check and `tarot-core` build/test checks.
