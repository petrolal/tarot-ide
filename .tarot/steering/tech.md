# Tech Steering — Tarot IDE

## Rendering & Performance Invariants (`gpui`)

- **Frame Budget**: Sustain `<16ms` (`60fps`) frame times. Never perform blocking I/O or synchronous child-process `read_line` on the `gpui` UI thread.
- **Background Coalescing**: `agent/daemon_client.rs` reads `tarot-daemon` stdout on a dedicated OS thread into `mpsc` channels; `app/workspace_view.rs` drains notifications every `16ms` and calls `cx.notify()` only when new events arrive.
- **Virtualization**: Use `gpui::uniform_list` / bounded ring buffers for editor lines, PTY terminal output (`1000` lines), and service `#logs` (`200` lines).

## Core Editor, PTY & Protocol Stack

- **Text & Syntax**: `ropey` (`EditorBuffer`) + `tree-sitter` / `tree-sitter-rust` incremental parsing + `44px` diff/line gutter + `lsp-types` diagnostics store.
- **Terminal**: `portable-pty` (`services/pty_terminal.rs`) with `#terminal` tail capture into `ComposerState`.
- **Daemon & BYOA/ACP Transport**: `tarot-daemon --stdio` JSON-RPC 2.0 server (`tarot-protocol::rpc`) orchestrating `claude`, `codex`, `agy`, `hermes`, and ACP servers via direct binary execution (`shell: false`).

## Tarot Arcana Design System (`theme.rs` Single Source of Truth)

| Semantic Token | Arcana Dark | Arcana Light |
| --- | --- | --- |
| `--bg-canvas` | `#0A0A16` | `#F6F4EF` |
| `--bg-editor` | `#16141E` | `#FFFFFF` |
| `--bg-elevated` | `#1E1B2B` | `#EFECE4` |
| `--bg-hover` | `#272338` | `#E5E0D5` |
| `--border-subtle` | `#252236` | `#DDD7CA` |
| `--border-strong` | `#3B3554` | `#C2B9A7` |
| `--text-primary` | `#EAE6F5` | `#1A1625` |
| `--text-secondary` | `#A49DB8` | `#574F6B` |
| `--text-muted` | `#6E6685` | `#847B99` |
| `--accent-gold` | `#D4AF37` | `#9A7B1C` |
| `--accent-amethyst` | `#9F7AEA` | `#6B46C1` |
| `--status-success` | `#38B287` | `#1E7E5A` |
| `--status-warning` | `#E09F3E` | `#A86D14` |
| `--status-danger` | `#E05A6D` | `#B82E43` |
| `--status-info` | `#5B9BD5` | `#2B6CB0` |

- **Typography**: `Inter` (UI sans: `13px` body, `12px` meta, `11px` badges) and `JetBrains Mono` (`13px` code, terminal, tool rows, badges).
- **Spacing**: `4px` base unit (`4`, `8`, `12`, `16`, `24px`); `1px` crisp borders instead of heavy drop shadows.
