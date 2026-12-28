# Proposal

## Why

**Tarot IDE** is evolving from a two-pane prototype into a minimalist, **Zed-inspired** native Rust (`gpui`) editor and **AI Dev Control Plane**. The current shell (`tarot-ui`) needs a formal, implementation-ready specification covering all 6 workspace zones, the n8n-style `DAG Canvas`, the `policyEngine`-gated `Agent` Right Dock, the `portable-pty` Bottom Dock, and the unified Tarot Arcana Dark/Light design system.

## What Changes

- Define the complete **Tarot IDE** Zed-inspired `gpui` layout and AI Dev Control Plane specification across five capabilities:
  - **6-Zone Workspace Layout (`workspace-layout`)**: `36px` fixed Title Bar, `220px` collapsible Left Rail (`Files | Specs | Flows`), flexible tabbed Center Workspace (`32px` tab bar), `320px` collapsible Right Dock (`32px` header), collapsible Bottom Dock (`Ctrl+\`` anchored beneath Center Workspace only), and `24px` fixed Status Bar.
  - **n8n-Style DAG Workflow Canvas (`dag-workflow`)**: Dotted-grid Center Workspace canvas with typed workflow nodes (`Trigger`, `Agent`, `Loop`, `Gate`, `Notify`), curved bezier edges, bounded retry cycles (rejecting unbounded cycles), and deterministic node state transitions (`pending` -> `running` -> `awaiting_approval` -> `passed` / `failed`).
  - **Agent & Run Log Right Dock (`agent-dock`)**: Streaming BYOA/ACP thread (`claude`, `codex`, `agy`, `hermes`) with collapsible `--accent-amethyst` thoughts, compact `tool_start`/`tool_end` rows, LSP warning banners, inline `policyEngine` approval cards (`deny > ask > allow`), and pinned `#`-mention / `/` slash-command composer (`#spec`, `#diff`, `#diagnostics`, `#terminal`, `#logs`, SSRF-validated HTTPS-only `#url`).
  - **Bottom Dock (`bottom-dock`)**: Collapsible `Ctrl+\`` panel anchored under the Center Workspace with `Terminal` (`portable-pty`), `Verification / Tests`, and `MCP & Logs` ring-buffer tabs.
  - **Tarot Arcana Design System (`theme-arcana`)**: Single-source-of-truth semantic token system for **Arcana Dark (Midnight Cosmic)** and **Arcana Light (Parchment Alabaster)**, `Inter` / `JetBrains Mono` typography, and `4px` spacing grid with WCAG AA+ contrast.

## Non-Goals

- Electron / Chromium webview fallbacks or VS Code `.vsix` extension-host compatibility.
- Unbounded / arbitrary cyclic DAG execution without explicit retry bounds.
- Plain `http://` or private/loopback `#url` fetching.

## Impact

- **Rust Crates**: `rust/crates/tarot-ui/` (`theme.rs`, `app/`, `layout/`, `docks/`, `canvas/`, `agent/`, `spec/`, `services/`, `policy/`), `rust/crates/tarot-protocol/` (`workflows.rs`), and `rust/crates/tarot-daemon/`.
