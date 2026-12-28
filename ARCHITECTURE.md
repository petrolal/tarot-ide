# Tarot IDE — Rust / `gpui` Architecture

`tarot-ide` is a native, local-first agentic IDE and AI Dev Control Plane built in Rust on `gpui` (`0.3.0`) + `tarot-daemon` (JSON-RPC 2.0).

## Workspace Crates (`rust/Cargo.toml`)

| Crate | Responsibility |
| --- | --- |
| `tarot-protocol` | Shared serde schemas for `.tarot/` artifacts (`specs`, `steering`, `hooks`, `workflows`, `mcp`, `permissions`, `sessions`, `checkpoints`, `rpc`). |
| `tarot-security` | Security invariants: `policy_engine` (`deny > ask > allow`), `shell_parser`, `path_guard`, `url_safety` (SSRF guard), `safe_mode`, `trust`. |
| `tarot-sdd` | Spec-Driven Development: EARS spec discovery, `tasks.md` parser, Kahn's dependency wave & cycle detection (`task_graph`). |
| `tarot-agents` | BYOA/ACP CLI adapters (`claude`, `codex`, `agy`, `hermes`), `mcp_client`, `process_runner`, `subagent_manager`, `turn_runner`. |
| `tarot-daemon` | JSON-RPC 2.0 `--stdio` backend orchestrating turns, checkpoints, git worktrees, diff hunks, `fileWriteReviewGate`, and dev servers. |
| `tarot-cli` | Headless CLI (`0..5` exit codes) for CI/automation. |
| `tarot-ui` | Native `gpui` desktop shell (`Wayland`/`X11`) organized around a Zed-inspired 3-dock + Center Canvas layout. |

---

## Zed-Inspired UI Layout (`crates/tarot-ui/src/`)

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Title Bar (36px): ✦ Tarot · git:<branch> · breadcrumb · Rail/Panel/Agent│
│                   Trust/Safe Mode · Ctrl+P · Arcana Dark/Light          │
├──────────────┬───────────────────────────────────────┬──────────────────┤
│ Left Rail    │ Center Canvas (flex, tabbed)          │ Right Dock       │
│ (220px,      │ [Editor Ctrl+1 | Spec Ctrl+2 |        │ (320px,          │
│ collapsible) │  Diff Ctrl+3   | Flow DAG Ctrl+4]     │ collapsible)     │
│              │                                       │                  │
│ [Files |     │ • Editor: Rope + Tree-sitter + 44px   │ • Agent Thread   │
│  Specs |     │   diff/line gutter                    │   thoughts,      │
│  Flows]      │ • Spec: EARS Stepper + Task Waves     │   tool rows,     │
│              │ • Diff: fileWriteReviewGate hunks     │   policyEngine   │
│              │ • Flow DAG: n8n-style workflow canvas │   cards          │
│              ├───────────────────────────────────────┤                  │
│              │ Bottom Dock (220px, Ctrl+`)           │ • # / Composer   │
│              │ [Terminal | Verification | MCP & Logs]│                  │
├──────────────┴───────────────────────────────────────┴──────────────────┤
│ Status Bar (24px): ● Ready · status · E:0 W:0 · Wave N: done/total      │
└─────────────────────────────────────────────────────────────────────────┘
```

### Module Responsibilities (`crates/tarot-ui/src/`)

- **`theme.rs`**: Single source of truth for **Arcana Dark (Midnight Cosmic)** (`#0A0A16` canvas, `#16141E` editor, `#1E1B2B` elevated, `#252236` subtle border, `#D4AF37` gold, `#9F7AEA` amethyst) and **Arcana Light (Parchment Alabaster)** tokens, `Inter` / `JetBrains Mono` typography, and `4px` spacing constants.
- **`app/`**:
  - `workspace_view.rs`: Root `TarotWorkspaceView` owning state, global keybindings (`Ctrl+P`, `Ctrl+B`, `Ctrl+Shift+B`, `Ctrl+\``, `Ctrl+1..4`, `Alt+J/K/A/R`), and 16ms coalesced `tarot-daemon` notification polling.
  - `title_bar.rs` (`36px`) & `status_bar.rs` (`24px`): Global chrome and status telemetry.
  - `command_palette.rs`: Subsequence fuzzy-search command overlay.
- **`layout/zed_layout.rs`**: Pure-Rust `ZedLayoutState` computing dock visibility, widths (`220px` / `320px`), `220px` Bottom Dock height, and `<1024px` narrow viewport collapse.
- **`docks/`**:
  - `left_rail.rs`: Collapsible `220px` rail with `Files` | `Specs` | `Flows` switcher.
  - `right_dock.rs`: Collapsible `320px` Agent Thread + `policyEngine` approval cards + `#`-mention / `/` slash-command composer.
  - `bottom_dock.rs`: Collapsible `Ctrl+\`` panel for `Terminal` (`portable-pty`), `Verification` (test loops + clickable LSP diagnostics), and `MCP & Logs`.
- **`canvas/`**: `center_canvas.rs`, `editor_buffer.rs` (`ropey` + `tree-sitter-rust` + `44px` gutter), and `hunk_review.rs` (`enforced` vs `advisory` `fileWriteReviewGate`).
- **`agent/`**: `thread_state.rs`, `composer.rs` (SSRF-safe `#url`, slash autocomplete), and `daemon_client.rs` (non-blocking background stdout reader).
- **`spec/`**: `spec_canvas.rs` (EARS stepper, `TaskWave`, cyclic-DAG sequential fallback).
- **`services/`**: `lsp_client.rs`, `pty_terminal.rs`, and `service_inspector.rs`.
- **`policy/gate.rs`**: UI bridge to `tarot_security::policy_engine` and `safe_mode`.

---

## Future Control Plane Extension Points

### 1. Visual DAG Workflows (`workflow-dag`)
- **Schema**: `tarot-protocol/src/workflows.rs` already defines `WorkflowInputHint`, `ParallelJoinPolicy`, `WatchHandlerKind`, and `WorkflowRunStatus`.
- **Navigation**: `docks/left_rail.rs` (`LeftRailTab::Flows`) lists `.tarot/workflows/*.workflow.{json,yaml}` definitions and selects the active graph.
- **Canvas**: `canvas/center_canvas.rs` (`CenterCanvasTab::FlowDag`, `Ctrl+4`) hosts the interactive node-graph editor/runner (n8n-style triggers, agent nodes, parallel join gates, and live execution state streamed via `tarot-daemon` notifications).

### 2. System-of-Record Objects (`object-registry`)
- **Domain Model**: A future `tarot-objects` crate (or `tarot-protocol/src/objects.rs`) defines typed schemas, relations, and audit trails (Salesforce-style custom objects, records, and views) persisted locally and/or synced via MCP connectors.
- **UI Integration**:
  - `Left Rail (Flows / Objects)` exposes object schemas alongside workflow DAGs.
  - `Center Canvas` renders object schema/record tables when inspected from `FlowDag` or `Bottom Dock -> MCP & Logs` (always gated by `policy/gate.rs` `Capability::Mcp`).
