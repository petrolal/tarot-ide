# Proposal

## Why

The native Rust `tarot-ui` shell (`gpui`) has moved past initial windowing bring-up and now adopts a **Zed-inspired 3-dock + Center Canvas architecture** (`Title Bar` + collapsible `Left Rail`, `Center Canvas`, `Right Dock`, `Bottom Dock`, and `Status Bar`) that supports both our current spec-first IDE foundation and future expansion into an AI Dev Control Plane (visual DAG workflows + system-of-record objects).

## What Changes

- Define the complete **Tarot IDE** native `gpui` UI/UX architecture across five cohesive capabilities:
  - **Macro Layout & Global Chrome (`workspace-layout`)**: Zed-inspired layout with a `36px` Title Bar (`✦ Tarot`, git branch, active spec/flow breadcrumb, `Ctrl+P`, Trust/Safe Mode pill, theme toggle), collapsible `220px` Left Rail (`Files | Specs | Flows`, `Ctrl+B`), flexible tabbed Center Canvas, collapsible `320px` Right Dock (`Ctrl+Shift+B`), collapsible `220px` Bottom Dock (`Ctrl+\``), and `24px` Status Bar.
  - **EARS Spec Stepper & Live Agent Thread (`agent-conversation`)**: Pinned `44px` EARS Spec Stepper (`Requirements -> Design -> Task List / Waves`) with DAG cycle fallback badge in Center Canvas (`Spec`), plus virtualized BYOA/ACP streaming thread (`claude`, `codex`, `agy`, `hermes`) in the Right Dock with collapsible thoughts, `tool_start`/`tool_end` rows, Verification Loop cards (in Bottom Dock), and inline `policyEngine` approval cards (`deny > ask > allow`).
  - **Structured Composer & Slash Commands (`composer-input`)**: Context `#`-mention chips (`#spec`, `#diff`, `#diagnostics`, `#terminal`, `#logs`, `#url` with HTTPS-only SSRF enforcement), slash command autocomplete (`/rewind`, `/spec`, `/review`, `/clear`, `/compact`), and Agent/Mode/Autonomy footer controls inside the Right Dock.
  - **Center Canvas & Bottom Dock (`contextual-stage`)**: Tabbed Center Canvas (`Ctrl+1..4`) for `Editor` (`ropey` + Tree-sitter + `44px` diff/line gutter), `Spec`, `Diff / Hunk Review` (`fileWriteReviewGate` `enforced` vs `advisory`, `Alt+J`/`K`/`A`/`R`, `/rewind`), and `Flow DAG` (control-plane extension point); plus collapsible Bottom Dock (`Ctrl+\``) for `Terminal` (`portable-pty` + `Capture #terminal Tail`), `Verification`, and `MCP & Logs`.
  - **Tarot Arcana Design System (`theme-arcana`)**: Complete **Arcana Dark (Midnight Cosmic)** and **Arcana Light (Parchment Alabaster)** color token system, `Inter` / `JetBrains Mono` typography scale, `4px` spacing grid, and tonal elevation rules.

## Impact

- **Rust Crates**: `rust/crates/tarot-ui/src/{app,layout,docks,canvas,agent,spec,services,policy,theme.rs}` and root `ARCHITECTURE.md`.
- **Non-Goals**: VS Code `.vsix` extension host compatibility, Electron/Chromium webview fallbacks, and arbitrary plain-HTTP `#url` fetching.
