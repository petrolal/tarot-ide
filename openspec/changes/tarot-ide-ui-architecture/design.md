# Design: Tarot IDE Native `gpui` UI Architecture

## Context

`tarot-ui` is now running natively on `gpui` (`0.3.0`) + `gpui_platform` (`0.3.0`, Wayland + X11) and connects to `tarot-daemon` over JSON-RPC 2.0 (`--stdio` / Unix socket). See `proposal.md` for motivation and `specs/*/spec.md` for behavioral contracts.

## Goals / Non-Goals

**Goals:**
- Sustain sub-16ms (`60fps+`) frame times in `gpui` during streaming BYOA/ACP turns and large file edits.
- Keep all domain logic (`SpecCanvasState`, `ComposerState`, `HunkReviewStage`, `EditorBuffer`, `LspDiagnosticsStore`, `TerminalBuffer`) in pure, unit-testable Rust modules decoupled from `gpui` rendering.
- Enforce `tarot-security` invariants (`policyEngine`, `urlSafety`, `SafeMode`, `TrustService`) directly in the UI before dispatching actions.

**Non-Goals:**
- Implementing a custom software rasterizer (rely on `gpui` + `wgpu` + `cosmic-text`).
- Supporting VS Code `.vsix` webview/tree APIs.

## Decisions

### 1. Sub-16ms `gpui` Rendering & Virtualization Strategy
- **Choice**: Use `gpui::uniform_list` / virtualized viewport slicing for the Agent Thread, Context Editor lines, Hunk Review diff lines, and `#logs` ring buffer so only visible rows are laid out per frame.
- **Background Coalescing**: Stream `tarot-daemon` JSON-RPC notifications (`agent/chunk`, `service/logLine`, `diagnostics/updated`) on a background tokio/async task and batch `cx.notify()` updates at frame cadence (~16ms) rather than re-rendering on every byte.
- **Alternative Considered**: Immediate full-list `div().children(...)` rendering; rejected because large transcripts (>500 messages) or large files (>5k lines) would exceed the 16ms frame budget.

### 2. State Management Architecture
- **Choice**: Root `TarotWorkspaceView` entity owns sub-state structs (`ArcanaThemeTokens`, `LayoutState`, `SpecCanvasState`, `AgentThreadState`, `ComposerState`, `HunkReviewStage`, `EditorBuffer`, `LspDiagnosticsStore`, `TerminalBuffer`, `ServiceSupervisorViewState`) and a `DaemonRpcClient` handle.
- **Why**: Keeps pure state transitions testable with `cargo test -p tarot-ui` without requiring a live display server.

### 3. Tarot Arcana Token System & Typography
- **Tokens**: `ArcanaThemeTokens` maps directly to the 15 semantic tokens for **Arcana Dark (Midnight Cosmic)** and **Arcana Light (Parchment Alabaster)** (canvas, editor, elevated, hover, subtle/strong borders, primary/secondary/muted text, gold/amethyst accents, success/warning/danger/info).
- **Typography & Grid**: `Inter` (13px body, 12px meta, 11px badges) and `JetBrains Mono` (13px code/terminal/logs); all paddings/gaps use multiples of `4px` (`4`, `8`, `12`, `16`, `24`).
- **Elevation**: Tonal layering (`--bg-canvas` -> `--bg-editor` -> `--bg-elevated` -> `--bg-hover`) with `1px` `--border-subtle` / `--border-strong` dividers instead of heavy blur shadows.

### 4. Keyboard Shortcut Map
| Shortcut | Action |
| --- | --- |
| `Ctrl+P` | Toggle Command Palette |
| `Ctrl+B` | Collapse / Restore Right Contextual Stage |
| `Ctrl+Shift+B` | Maximize / Restore Right Contextual Stage |
| `Ctrl+1` / `Ctrl+2` / `Ctrl+3` / `Ctrl+4` | Switch Right Stage tab (Editor / Hunk Review / Terminal / Services & MCP) |
| `Alt+J` / `Alt+K` | Next / Previous hunk in Hunk Review Stage |
| `Alt+A` / `Alt+R` | Accept / Reject focused hunk |
| `Enter` / `Escape` | Submit composer / Close overlay |

## Risks / Trade-offs

- **Synchronous `DaemonRpcClient` blocking UI thread** → Move `DaemonRpcClient` I/O onto a background thread with `async_channel` feeding `cx.spawn(...)` so slow daemon calls never stall a `gpui` frame.
- **`gpui` API evolution across minor releases** → Keep all `gpui::*` imports isolated to `gpui_app.rs` and `gpui_*` view modules.
