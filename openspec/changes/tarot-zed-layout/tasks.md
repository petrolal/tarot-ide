# Tasks

## Wave 1: Arcana Theme & 6-Zone Zed Shell (`theme-arcana`, `workspace-layout`)

- [x] 1.1 Verify `tarot-ui/src/theme.rs` single-source-of-truth Arcana Dark/Light tokens, `Inter` / `JetBrains Mono` fonts, `4px` grid constants, and add WCAG AA+ contrast ratio unit tests.
- [x] 1.2 Refine the `36px` Title Bar (`✦ Tarot`, branch, breadcrumb, centered `Ctrl+P` search pill, `Safe Mode` shield pill, `☾`/`☀` theme toggle) and `24px` Status Bar (`● Ready`, theme, `Wave N (done/total)`, errors/warnings, `gpui · 60fps`).
- [x] 1.3 Add interactive dock splitter resizing (`180px` Left Rail min, `360px` Center min, `260px` Right Dock min, `140px` Bottom Dock min) and `<1024px` auto-collapse in `tarot-ui/src/layout/zed_layout.rs`.

## Wave 2: Left Rail, DAG Workflow Canvas & Agent Right Dock (`dag-workflow`, `agent-dock`)

- [x] 2.1 Upgrade the `220px` Left Rail (`Files | Specs | Flows`) in `tarot-ui/src/docks/left_rail.rs` to render `.tarot/specs/`, `.tarot/flows/`, and `src/` trees and open items as Center Workspace tabs.
- [x] 2.2 Implement `WorkflowDagState` and the n8n-style `DAG Canvas` (`Trigger`, `Agent`, `Loop` with bounded retry back-edge, `Gate`, `Notify`, dotted-grid `--bg-editor`, curved bezier edges, and unbounded-cycle rejection tests) in `tarot-ui/src/canvas/`.
- [x] 2.3 Upgrade `tarot-ui/src/docks/right_dock.rs` (`Agent | Run Log` `32px` header, `> Thought` collapsible blocks, `tool_start`/`tool_end` rows, LSP warning banner, `Policy: ask` card with `[Deny]` / `[Allow]`, and pinned composer with `[Send ↵]` and SSRF-safe `#url`).

## Wave 3: Bottom Dock & End-to-End Verification (`bottom-dock`)

- [x] 3.1 Upgrade `tarot-ui/src/docks/bottom_dock.rs` (`32px` tab bar: `Terminal`, `Verification / Tests`, `MCP & Logs`) with persistent `portable-pty` streaming, `Capture #terminal Tail`, and `policyEngine`-gated MCP inspection.
- [x] 3.2 Run `cargo fmt --check`, `cargo check --workspace --all-targets`, `cargo clippy -p tarot-ui --all-targets --no-deps -- -D warnings`, `cargo test --workspace`, and live `1440×900` `gpui` verification.
