# Design: Built-in Tarot Notebook Extension

## Context

See `proposal.md` for motivation. Tarot IDE needs a Google Colab-inspired notebook experience that is 100% independent of `ms-toolsai.jupyter` and avoids `src/vs/` edits (`AGENTS.md` policy: keep 90%+ of features in `extensions/tarot-*`).

## Goals / Non-Goals

**Goals:**
- Self-contained `extensions/tarot-notebook/` extension with zero dependency on `ms-toolsai.jupyter`.
- Google Colab-inspired Arcana UI (rounded cell cards, circular play-button gutter, collapsible H1/H2 sections, sticky toolbar, clean Markdown/DataFrame/chart rendering).
- Safe kernel execution respecting Workspace Trust, Safe Mode, `spawn(..., { shell: false })`, process-group kill (`SIGTERM` -> `SIGKILL`), and strict `nonce` CSP.

**Non-Goals:**
- Modifying `src/vs/workbench/contrib/notebook/` or `ms-toolsai.jupyter`.
- Shipping native C++ `zeromq` `.node` prebuilds across platforms.

## Decisions

- **CustomEditor Webview over Host Notebook Shell:** Using `vscode.window.registerCustomEditorProvider` (`tarot.notebookEditor`) for `*.ipynb` gives complete control over Colab-style cell cards, margins, typography, play-button gutter, and collapsible sections without touching `src/vs/`. Users retain an optional "Reopen Editor With..." fallback to the built-in notebook editor.
- **Kernel Transport (`jupyter_client` stdio bridge + Jupyter Server WS):** A small bundled Python helper (`bin/tarot_kernel_bridge.py`) invoked via `spawn(pythonBin, [bridgePath, ...], { shell: false })` uses `jupyter_client.KernelManager` to manage local `ipykernel` processes over ZeroMQ and exchange newline-delimited JSON messages with the extension host over stdio. Remote Jupyter servers connect via standard Jupyter REST + WebSocket. This avoids compiling/distributing native Node `zeromq` addons.
- **3-Phase Delivery:** Phase 1 delivers the `CustomEditor` + `.ipynb` model + Colab Arcana UI + local `jupyter_client` execution; Phase 2 adds completions/hover, rich outputs (DataFrames, Plotly/SVG/LaTeX), and Tarot Agent cell actions; Phase 3 adds Variable Explorer, `# %%` Interactive Window, remote servers, and `.py`/`.html` export.

## Risks / Trade-offs

- **Missing `jupyter_client` / `ipykernel` in target `.venv`:** Mitigation: detect missing packages during kernel discovery and surface a clear one-click install command (`pip install ipykernel jupyter_client`) without auto-installing without user consent.
- **Large cell outputs / webview memory:** Mitigation: cap/truncate oversized `stdout` streams and batch output DOM updates via `requestAnimationFrame`.
