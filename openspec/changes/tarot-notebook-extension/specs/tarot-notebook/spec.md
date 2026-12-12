# Spec Delta: tarot-notebook

## Purpose

Provide a standalone, zero-external-dependency `.ipynb` notebook extension (`extensions/tarot-notebook/`) featuring a Google Colab-inspired Tarot Arcana UI, local and remote Jupyter kernel execution, rich outputs, Variable Explorer, and Tarot Agent integration.

## ADDED Requirements

### Requirement: Standalone .ipynb CustomEditor and Document Model
`tarot-notebook` SHALL register a `CustomEditor` (`tarot.notebookEditor`) for `*.ipynb` files that parses and serializes nbformat v4 JSON with full undo/redo and dirty-state tracking without requiring `ms-toolsai.jupyter`.

#### Scenario: Opening and editing a notebook
- **WHEN** a user opens an `.ipynb` file in Tarot IDE
- **THEN** `tarot-notebook` renders all code and Markdown cells in the Colab-style Arcana editor and preserves nbformat v4 metadata on save

### Requirement: Google Colab-Inspired Arcana Cell UI
`tarot-notebook` SHALL render cells as rounded cards with a circular play-button gutter, collapsible heading sections, floating cell actions, and Tarot Arcana Dark/Light token inheritance under a strict `nonce` CSP.

#### Scenario: Rendering code, Markdown, and table outputs safely
- **WHEN** a notebook renders Markdown headings, tables, blockquotes, or HTML/image/traceback outputs
- **THEN** the webview renders them inside sanitized/safe DOM containers using `--vscode-*` and Arcana tokens without `innerHTML` on untrusted LLM output

### Requirement: Independent Python and Jupyter Kernel Discovery and Execution
`tarot-notebook` SHALL discover `.venv`, conda, system Python, and Jupyter kernelspecs, and execute, interrupt, and restart kernels via `spawn(bin, args, { shell: false })` using a bundled `jupyter_client` stdio bridge or remote Jupyter Server WebSocket.

#### Scenario: Executing a cell in a trusted workspace
- **WHEN** a user runs a code cell in a trusted workspace with a selected Python kernel
- **THEN** `tarot-notebook` streams `stdout`, `stderr`, rich MIME outputs, and tracebacks into the cell output card in real time

#### Scenario: Blocking kernel execution in untrusted or Safe Mode workspaces
- **WHEN** the workspace is untrusted or Tarot Safe Mode is active
- **THEN** `tarot-notebook` blocks automatic or manual kernel spawning and displays a clear trust/Safe Mode notice

### Requirement: Rich Outputs, Variable Explorer, and Interactive Window
`tarot-notebook` SHALL support kernel code completions/inspection, interactive DataFrame tables, Plotly/SVG/LaTeX outputs, a Variable Explorer view, `# %%` Interactive Python Window execution, and `.py` / `.html` export.

#### Scenario: Inspecting variables and running `# %%` cells
- **WHEN** a user executes a cell or runs a `# %%` block from a Python file
- **THEN** `tarot-notebook` updates the Variable Explorer and displays execution outputs in the Interactive Window or notebook cell
