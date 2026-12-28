# Design: Tarot IDE Zed-Inspired Layout & AI Dev Control Plane

## Context

`tarot-ui` runs natively on `gpui 0.3.0` + `gpui_platform 0.3.0` (`Wayland` / `X11`) and communicates with `tarot-daemon --stdio` over JSON-RPC 2.0. This specification targets a `1440×900px` reference viewport and a strict sub-16ms (`60fps`) frame budget.

## 1. 6-Zone Layout & Exact Dimensions

```text
┌───────────────────────────────────────────────────────────────────────────────┐
│ 1. Title Bar (36px fixed, full width, --bg-canvas)                            │
│    Left: ✦ Tarot | main | spec/auth-oauth2 · v3                               │
│    Center: [⌘P / Ctrl+P · Search commands, specs, files...]                   │
│    Right: [Safe Mode] [☾ / ☀ Dark/Light]                                      │
├───────────────┬───────────────────────────────────────────┬───────────────────┤
│ 2. Left Rail  │ 3. Center Workspace (flex width)          │ 4. Right Dock     │
│ (220px def,   │ Tab bar (32px): DAG Canvas* | Spec/Design │ (320px def,       │
│ collapsible,  │   | src/auth/jwt.rs | Diff (3)            │ collapsible,      │
│ 1px right     │ ───────────────────────────────────────── │ 1px left          │
│ hairline)     │ Active View:                              │ hairline)         │
│               │  • DAG Canvas (dotted grid on --bg-editor)│ Header (32px):    │
│ [Files|Specs| │    Trigger -> Agent -> Loop -> Gate -> PR │ [Agent | Run Log] │
│  Flows]       │  • Spec/Design / Code Editor / Diff (3)   │                   │
│ • .tarot/     ├───────────────────────────────────────────┤ • Thread + Policy │
│   specs/      │ 5. Bottom Dock (collapsible, Ctrl+`,      │   Approval Cards  │
│   flows/      │    anchored beneath Center Workspace only)│ • Pinned Composer │
│ • src/        │    Tabs (32px): Terminal* | Verification  │   (#spec #diff    │
│               │    / Tests | MCP & Logs                   │    [Send ↵])      │
├───────────────┴───────────────────────────────────────────┴───────────────────┤
│ 6. Status Bar (24px fixed, full width, --bg-canvas)                           │
│    Left: ● Ready | Tarot Arcana Dark | Wave 2 (4/7) | 0 errors  1 warn        │
│    Right: gpui · 60fps                                                        │
└───────────────────────────────────────────────────────────────────────────────┘
```

### Minimum Widths & Responsive Rules
- **Left Rail**: `220px` default, resizable `180px..360px`, collapsible (`Ctrl+B`), `1px` `--border-subtle` right hairline.
- **Center Workspace**: minimum `360px` width; Bottom Dock is strictly anchored inside the Center column (never spans under Left Rail or Right Dock).
- **Right Dock**: `320px` default, resizable `260px..480px`, collapsible (`Ctrl+Shift+B`), `1px` `--border-subtle` left hairline.
- **Bottom Dock**: `220px` default height, resizable `140px..420px`, collapsible (`Ctrl+\``).
- **Narrow Viewport (`<1024px`)**: Auto-collapses Left Rail to preserve Center Workspace (`>=360px`) and Right Dock.

## 2. Component Hierarchy & State Schema

- `TarotWorkspaceView` (`app/workspace_view.rs`):
  - `theme_mode: ThemeMode` (`ArcanaDark` | `ArcanaLight`)
  - `layout: ZedLayoutState` (`left_rail_open`, `left_rail_tab: Files|Specs|Flows`, `center_tabs: Vec<CenterTab>`, `active_center_tab`, `right_dock_open`, `right_dock_tab: Agent|RunLog`, `bottom_dock_open`, `bottom_dock_tab: Terminal|Verification|McpLogs`)
  - `dag_graph: WorkflowDagState` (`nodes: Vec<DagNode>`, `edges: Vec<DagEdge>`, `retry_bounds: HashMap<NodeId, u8>`)
  - `thread: AgentThreadState` (`active_agent_id`, `mode`, `autonomy`, `messages`, `tool_rows`, `policy_cards`, `verification_cards`)
  - `composer: ComposerState` (`text`, `mentions: Vec<MentionChip>`, `terminal_tail`, `logs_tail`)
  - `hunk_review: HunkReviewStage`, `editor: EditorBuffer`, `diagnostics: LspDiagnosticsStore`, `terminal: TerminalBuffer`, `services: ServiceSupervisorViewState`

### DAG Node & Edge Schema
- `DagNodeKind`: `Trigger` | `Agent` | `Loop { max_retries: u8 }` | `Gate` | `Notify`
- `DagNodeStatus`: `Pending` | `Running` | `AwaitingApproval` | `Passed` | `Failed`
- **Validation**: Unbounded cycles (cycles without a `Loop { max_retries }` node with `max_retries >= 1`) are rejected at validation time; only bounded retry back-edges are permitted.

## 3. Sub-16ms (`60fps`) `gpui` Rendering Strategy

1. **Background Notification Coalescing**: `DaemonRpcClient` reads `tarot-daemon` stdout on a dedicated OS thread into `mpsc` channels; `TarotWorkspaceView` drains notifications on a `16ms` timer (`cx.background_executor().timer(Duration::from_millis(16))`) and calls `cx.notify()` only when new events arrive.
2. **Viewport Slicing / `uniform_list`**: Editor lines (`20px` fixed height), PTY terminal lines, and `#logs` ring-buffer rows use `uniform_list` / bounded slices (`MAX_SERVICE_LOG_LINES = 200`, `TERMINAL_CAPTURE_CAPACITY = 1000`).
3. **Single-Pass Theme Switch**: `ArcanaThemeTokens::for_mode(self.theme_mode)` is `Copy` and resolved once per `render()` pass, eliminating per-widget allocations and preventing theme-toggle flicker.

## 4. Tarot Arcana Design Tokens, Typography & Spacing

| Semantic Token | Arcana Dark | Arcana Light | Role |
| --- | --- | --- | --- |
| `--bg-canvas` | `#0A0A16` | `#F6F4EF` | Chrome, Docks, Title/Status Bars |
| `--bg-editor` | `#16141E` | `#FFFFFF` | Center Canvas, Terminal |
| `--bg-elevated` | `#1E1B2B` | `#EFECE4` | Cards, Composer, Palette |
| `--bg-hover` | `#272338` | `#E5E0D5` | Hover rows |
| `--border-subtle` | `#252236` | `#DDD7CA` | 1px hairlines |
| `--border-strong` | `#3B3554` | `#C2B9A7` | Focus/Active inputs |
| `--text-primary` | `#EAE6F5` | `#1A1625` | Primary text |
| `--text-secondary` | `#A49DB8` | `#574F6B` | Secondary labels |
| `--text-muted` | `#6E6685` | `#847B99` | Muted hints |
| `--accent-gold` | `#D4AF37` | `#9A7B1C` | Active tab underline, CTAs, brand |
| `--accent-amethyst` | `#9F7AEA` | `#6B46C1` | Thoughts, Gate node, `#` chips |
| `--status-success` | `#38B287` | `#1E7E5A` | Ready dot, passed tools/tests |
| `--status-warning` | `#E09F3E` | `#A86D14` | Warnings, running dot |
| `--status-danger` | `#E05A6D` | `#B82E43` | Errors, Deny action |
| `--status-info` | `#5B9BD5` | `#2B6CB0` | Info badges |

- **Typography**: `Inter` (UI sans: `13px` body, `12px` meta, `11px` badges), `JetBrains Mono` (`13px` code/terminal/logs/tool rows).
- **Spacing**: `4px` base unit (`4 / 8 / 12 / 16 / 24px`); `1px` crisp borders instead of heavy drop shadows.

## 5. Keyboard Shortcut Map

| Shortcut | Action |
| --- | --- |
| `Ctrl+P` / `⌘P` | Toggle Command Palette |
| `Ctrl+B` | Toggle Left Rail (`220px`) |
| `Ctrl+Shift+B` | Toggle Right Dock (`320px`) |
| `Ctrl+\`` | Toggle Bottom Dock (`220px`) |
| `Ctrl+1..4` | Switch Center Workspace tab (`DAG Canvas`, `Spec/Design`, `Editor`, `Diff`) |
| `Alt+J` / `Alt+K` | Next / Previous hunk in Diff Review |
| `Alt+A` / `Alt+R` | Accept / Reject focused hunk |
| `Enter` / `Escape` | Send composer / Close overlay |
