# Tasks

## 1. Wave 1: Arcana Design System & Zed-Inspired Macro Layout (`theme-arcana`, `workspace-layout`)

- [x] 1.1 Consolidate `tarot-ui/src/theme.rs` as the single source of truth with all 15 Arcana Dark (Midnight Cosmic) and Arcana Light (Parchment Alabaster) tokens, `Inter` / `JetBrains Mono` font defaults, and `4px` spacing constants; verify via unit tests checking exact hex values for both modes.
- [x] 1.2 Implement the `36px` Title Bar (`✦ Tarot`, git branch, active spec/flow breadcrumb, `Ctrl+P`, Trust/Safe Mode badge, dock toggles, theme toggle) and `24px` Status Bar (`● Ready`, theme, `E:x W:y`, `Wave N: done/total`) in `tarot-ui/src/app/{title_bar,status_bar}.rs`.
- [x] 1.3 Implement `ZedLayoutState` (`220px` collapsible Left Rail `Ctrl+B`, flexible Center Canvas, `320px` collapsible Right Dock `Ctrl+Shift+B`, `220px` collapsible Bottom Dock `Ctrl+\``) and `<1024px` narrow collapse in `tarot-ui/src/layout/zed_layout.rs`.

## 2. Wave 2: Left Rail, Agent Right Dock & Composer (`agent-conversation`, `composer-input`)

- [x] 2.1 Implement the `220px` Left Rail (`Files | Specs | Flows`) in `tarot-ui/src/docks/left_rail.rs` and EARS Spec Stepper / TaskWave / cyclic-DAG fallback in `tarot-ui/src/spec/spec_canvas.rs`.
- [x] 2.2 Implement async background `DaemonRpcClient` streaming into `AgentThreadState` and Right Dock rendering (`tarot-ui/src/docks/right_dock.rs`) for collapsible `--accent-amethyst` thoughts, expandable `tool_start`/`tool_end` rows, and inline `policyEngine` approval cards (`deny > ask > allow`).
- [x] 2.3 Upgrade `ComposerState` and footer controls in `tarot-ui/src/agent/composer.rs` and `docks/right_dock.rs` with `#`-mention chips (SSRF-validated HTTPS-only `#url`), slash-command autocomplete (`/rewind`, `/spec`, `/review`, `/clear`, `/compact`), and Agent/Mode/Autonomy selectors.

## 3. Wave 3: Center Canvas & Bottom Dock (`contextual-stage`)

- [x] 3.1 Implement the tabbed Center Canvas (`Ctrl+1..4`: `Editor`, `Spec`, `Diff / Hunk Review`, `Flow DAG`) in `tarot-ui/src/canvas/center_canvas.rs` with `44px` diff/line gutter and Tree-sitter parsing.
- [x] 3.2 Upgrade Hunk Review (`Ctrl+3`) with `enforced` vs `advisory` `fileWriteReviewGate` badges, `[Accept]`/`[Reject]`/`[Accept All]`/`[Reject All]`, `/rewind`, and `Alt+J`/`K`/`A`/`R` keyboard navigation.
- [x] 3.3 Implement the collapsible Bottom Dock (`Ctrl+\``) in `tarot-ui/src/docks/bottom_dock.rs` with `Terminal` (`portable-pty` + `Capture #terminal Tail`), `Verification` (clickable diagnostic jumps), and `MCP & Logs` (`policyEngine`-gated).

## 4. Wave 4: Architecture Documentation & Verification

- [x] 4.1 Write `ARCHITECTURE.md` at the repo root, adapt OpenSpec artifacts, and verify `cargo fmt`, `cargo check --workspace --all-targets`, `cargo clippy -p tarot-ui --all-targets --no-deps -- -D warnings`, and `cargo test --workspace`.
