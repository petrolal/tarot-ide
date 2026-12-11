# Tasks

## 1. Tarot Arcana Dark Theme Tokens

- [x] 1.1 Add `notebook.*` surface, border, focus, insertion-indicator, and execution-status tokens to `extensions/tarot-core/themes/tarot-dark-color-theme.json` and verify valid JSON (`node -e "JSON.parse(require('fs').readFileSync('extensions/tarot-core/themes/tarot-dark-color-theme.json','utf8'))"`)
- [x] 1.2 Add `textCodeBlock.background`, `textPreformat.foreground`, `textPreformat.background`, `textBlockQuote.background`, and `textBlockQuote.border` (plus `textSeparator.foreground`) to `extensions/tarot-core/themes/tarot-dark-color-theme.json` and verify valid JSON

## 2. Tarot Arcana Light Theme Tokens

- [x] 2.1 Add matching `notebook.*` surface, border, focus, insertion-indicator, and execution-status tokens plus `textPreformat.*` / `textBlockQuote.*` alignment to `extensions/tarot-core/themes/tarot-light-color-theme.json` and verify valid JSON (`node -e "JSON.parse(require('fs').readFileSync('extensions/tarot-core/themes/tarot-light-color-theme.json','utf8'))"`)

## 3. Verification

- [x] 3.1 Run `tarot-core` compilation, bundle, and test suite (`pnpm exec gulp compile-extension:tarot-core && node extensions/tarot-core/esbuild.mts && node --test "extensions/tarot-core/out/test/**/*.test.js"`) and confirm zero `src/vs/` edits (`git diff --stat -- src/`)
- [ ] 3.2 Visually inspect a `.ipynb` notebook with Markdown tables, inline code, blockquotes, and code cells in Tarot Arcana Dark/Light to confirm soft borders and clear active-cell hierarchy
