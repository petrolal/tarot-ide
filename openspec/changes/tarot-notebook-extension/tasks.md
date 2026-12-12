# Tasks

## 1. Extension Scaffold & `.ipynb` Document Model (Phase 1)

- [x] 1.1 Scaffold `extensions/tarot-notebook/` (`package.json`, `tsconfig.json`, `esbuild.mts`, `src/extension.ts`) with `CustomEditor` registration (`tarot.notebookEditor` for `*.ipynb`) and verify it compiles cleanly
- [x] 1.2 Implement nbformat v4 parser/serializer (`src/notebookModel.ts`) with cell CRUD, undo/redo edits, and unit tests verifying round-trip metadata preservation

## 2. Kernel Discovery & Execution Bridge (Phase 1)

- [x] 2.1 Implement Python `.venv`, conda, system Python, and Jupyter kernelspec discovery (`src/kernelDiscovery.ts`) with unit tests for environment detection and Workspace Trust / Safe Mode gating
- [x] 2.2 Implement `bin/tarot_kernel_bridge.py` (`jupyter_client.KernelManager` stdio JSON-RPC) and `src/kernelManager.ts` (`spawn(..., { shell: false })`, process-group kill, run/interrupt/restart) with unit tests

## 3. Colab-Inspired Arcana Webview UI (Phase 1)

- [x] 3.1 Build the `nonce`-CSP webview UI (`media/notebook.js`, `media/notebook.css`) with rounded Colab cell cards, circular play-button gutter, collapsible heading sections, Arcana Dark/Light tokens, and safe DOM rendering
- [x] 3.2 Wire streaming `stdout`, `stderr`, ANSI traceback, `image/png`, and sanitized `text/html` output rendering with `requestAnimationFrame` batching and unit tests

## 4. Editor Intelligence, Rich Outputs & Tarot Agent (Phase 2)

- [x] 4.1 Add code cell editor completions and hover inspection via kernel `complete_request` / `inspect_request` and verify with unit/integration tests
- [x] 4.2 Add interactive DataFrame table rendering, Plotly/SVG/LaTeX output support, and inline Tarot Agent cell actions ("Explain error", "Fix cell", "Generate cell")

## 5. Variable Explorer, Interactive Window & Export (Phase 3)

- [x] 5.1 Implement Variable Explorer sidebar view and remote Jupyter Server WebSocket connection with Workspace Trust checks
- [x] 5.2 Implement `# %%` Interactive Python Window runner and `.py` / `.html` notebook export, then run full `tarot-notebook` compile, bundle, security grep, and test suite
