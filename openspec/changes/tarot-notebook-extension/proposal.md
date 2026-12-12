# Proposal: Built-in Tarot Notebook Extension (Colab-Inspired UI & Independent Kernel Runtime)

## Why

Tarot IDE currently relies on the host Notebook Editor and external `ms-toolsai.jupyter` extension for `.ipynb` execution, limiting layout control and tying Jupyter workflows to a third-party extension. Building a standalone `extensions/tarot-notebook/` extension delivers a cohesive Google Colab-inspired notebook experience in Tarot Arcana styling with independent kernel discovery, execution, rich outputs, and Tarot Agent integration.

## What Changes

- Introduce a new built-in sibling extension `extensions/tarot-notebook/` (zero `src/vs/` edits, zero dependency on `ms-toolsai.jupyter`).
- **Phase 1 (Core Colab UI + Local Kernel Execution):** Register a `CustomEditor` (`tarot.notebookEditor`) for `*.ipynb` with `.ipynb` v4 read/write, undo/redo, Colab-inspired Arcana webview (rounded cell cards, circular play-button gutter, collapsible headings, Markdown/table/code rendering), and Python `.venv`/conda/kernelspec discovery with a `jupyter_client` stdio execution bridge.
- **Phase 2 (Editor Intelligence, Rich Outputs & Tarot Agent):** Add code cell completions/inspection (`complete_request`/`inspect_request`), LaTeX/Plotly/SVG/DataFrame outputs, and inline Tarot Agent cell actions ("Explain error", "Fix cell", "Generate cell").
- **Phase 3 (Power Features):** Add Variable Explorer, `# %%` Interactive Python Window, remote Jupyter Server WebSocket support, and `.py` / `.html` export.

## Capabilities

### New Capabilities
- `tarot-notebook`: Standalone `.ipynb` notebook editor with Google Colab-inspired Arcana UI, local/remote Jupyter kernel management, rich output rendering, and Tarot Agent cell integration.

### Modified Capabilities
<!-- None -->

## Impact

- New built-in extension under `extensions/tarot-notebook/` (`package.json`, `esbuild.mts`, `src/`, `media/`, `bin/`, `test/`).
- Build integration in `gulpfile.mjs` / `pnpm-workspace.yaml` if needed for built-in extension packaging.
- Zero `src/vs/` modifications; preserves Workspace Trust, Safe Mode, `spawn(..., { shell: false })`, and strict `nonce` CSP + safe DOM rendering invariants.
