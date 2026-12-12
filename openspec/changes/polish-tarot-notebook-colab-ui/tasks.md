# Tasks

## 1. Colab Layout & Arcana Token Mapping

- [x] 1.1 Update `extensions/tarot-notebook/media/notebook.css` with outer `44px` gutter, unified code+output box (`6px` radius, horizontal divider), seamless idle Markdown cells, hover `+ Code` / `+ Text` divider pills, ToC drawer, and Tarot Arcana color mapping
- [x] 1.2 Update `extensions/tarot-notebook/media/notebook.js` to render the unified code+output box, outer gutter controls (including inline heading `▾` and output `▾` collapse chevrons), hover insert pills, and collapsible Table of Contents drawer using safe DOM APIs only

## 2. Verification

- [x] 2.1 Verify `tarot-notebook` compiles, bundles, passes all unit tests (`node --test "extensions/tarot-notebook/out/test/**/*.test.js"`), and has 0 `innerHTML` / `shell: true` matches
