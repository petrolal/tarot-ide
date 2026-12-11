# Design: Polish Jupyter Notebook Arcana UX

## Context

See `proposal.md` for motivation. Both `extensions/tarot-core/themes/tarot-dark-color-theme.json` and `extensions/tarot-core/themes/tarot-light-color-theme.json` currently omit all `notebook.*` tokens, and the dark theme omits `textCodeBlock.*` / `textPreformat.*` / `textBlockQuote.*` tokens. Because the host Notebook Editor (`src/vs/workbench/contrib/notebook/`) reads standard VS Code theme tokens, adding them in `extensions/tarot-core/themes/` fixes notebook cell surfaces, borders, focus rings, execution status icons, and Markdown code/blockquote styling without touching `src/vs/`.

## Goals / Non-Goals

**Goals:**
- Provide complete, low-glare Arcana Dark and Arcana Light `notebook.*` token coverage matching `openspec/specs/ux-system/DESIGN.md`.
- Soften Markdown cell inline code, fenced code, and blockquote contrast in `Tarot Arcana Dark` and `Tarot Arcana Light`.
- Keep all edits strictly inside `extensions/tarot-core/themes/`.

**Non-Goals:**
- Modifying `src/vs/workbench/contrib/notebook/` CSS or renderer code.
- Modifying `ms-toolsai.jupyter` extension files.

## Decisions

- **Theme-token-first approach over `src/vs/` CSS overrides:** Defining `notebook.*`, `textCodeBlock.*`, `textPreformat.*`, and `textBlockQuote.*` in `extensions/tarot-core/themes/` obeys the `AGENTS.md` policy of keeping 90%+ of changes in `extensions/tarot-core/` with zero `src/vs/` upstream sync conflicts. Alternative (custom notebook CSS in `src/vs/`) is deferred unless theme tokens alone leave table borders or heading weights visibly broken.
- **Arcana token mapping:**
  - Dark: `notebook.editorBackground` `#12111A`, `notebook.cellEditorBackground` `#16141E`, `notebook.outputContainerBackgroundColor` `#100F17`, `notebook.cellBorderColor` `#FFFFFF14`, `notebook.focusedCellBorder` `#8B5CF6`, `notebook.selectedCellBackground` `#6D28D91F`, `notebook.cellHoverBackground` `#FFFFFF06`, `notebook.cellInsertionIndicator` `#D4AF37`, `notebookStatusSuccessIcon.foreground` `#4FD1C5`, `notebookStatusRunningIcon.foreground` `#D4AF37`, `notebookStatusErrorIcon.foreground` `#F87171`.
  - Light: `notebook.editorBackground` `#FAF9FD`, `notebook.cellEditorBackground` `#FFFFFF`, `notebook.outputContainerBackgroundColor` `#F4F1FA`, `notebook.cellBorderColor` `#DDD6EC`, `notebook.focusedCellBorder` `#4B0082`, `notebook.selectedCellBackground` `#4B008214`, `notebook.cellHoverBackground` `#1D113506`, `notebook.cellInsertionIndicator` `#8F6B0A`, `notebookStatusSuccessIcon.foreground` `#0D7377`, `notebookStatusRunningIcon.foreground` `#8F6B0A`, `notebookStatusErrorIcon.foreground` `#8B0000`.

## Risks / Trade-offs

- **Table border styling inside Markdown cells:** VS Code's built-in notebook Markdown renderer derives table borders from `--vscode-textSeparator-foreground` / `panel.border` / CSS defaults rather than a dedicated `notebook.tableBorder` token. → Mitigation: verify `textSeparator.foreground` and visually inspect a rendered `.ipynb` after applying theme tokens; only open a small follow-up if table borders remain harsh.
