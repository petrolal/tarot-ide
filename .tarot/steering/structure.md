# Structure Steering — Tarot IDE

## 6-Zone Zed-Inspired UI Layout (`1440×900px` Reference)

| Zone | Module (`rust/crates/tarot-ui/src/`) | Dimensions & Behavior |
| --- | --- | --- |
| **1. Title Bar** | `app/title_bar.rs` | `36px` fixed, full width: `✦ Tarot`, git branch, active spec/flow breadcrumb, `Ctrl+P` Command Palette pill, `Safe Mode`/`Trusted` pill, Dark/Light toggle. |
| **2. Left Rail** | `docks/left_rail.rs` | `220px` default (`180..360px`), collapsible (`Ctrl+B`), `1px` right hairline. Segmented switcher: `Files` \| `Specs` \| `Flows`. |
| **3. Center Workspace** | `canvas/center_canvas.rs` | Flexible (`>=360px`), `32px` tab bar (`Ctrl+1..4`): `DAG Canvas`, `Spec/Design`, `Editor`, `Diff / Hunk Review`. |
| **4. Right Dock** | `docks/right_dock.rs` | `320px` default (`260..480px`), collapsible (`Ctrl+Shift+B`), `1px` left hairline. `32px` header (`Agent` \| `Run Log`), streaming cards, pinned `#`/`/` composer. |
| **5. Bottom Dock** | `docks/bottom_dock.rs` | `220px` default (`140..420px`), collapsible (`Ctrl+\``), anchored strictly beneath Center Workspace. Tabs: `Terminal`, `Verification / Tests`, `MCP & Logs`. |
| **6. Status Bar** | `app/status_bar.rs` | `24px` fixed, full width: `● Ready`, active theme, `Wave N (done/total)`, error/warning counts, `gpui · 60fps`. |

## Workspace & Spec Directories

- `.tarot/specs/<slug>/`: `requirements.md` (or `bugfix.md`), `design.md`, `tasks.md` (EARS + `_Depends:_` DAG waves).
- `.tarot/flows/<slug>.flow.json`: Visual DAG workflow definitions (`Trigger`, `Agent`, `Loop`, `Gate`, `Notify`).
- `.tarot/steering/`: Persistent context (`product.md`, `structure.md`, `tech.md`).
- `.tarot/agents/`: Per-provider persona contracts (`claude.md`, `codex.md`, `agy.md`, `hermes.md`).
- `.tarot/checkpoints/` & `.tarot/sessions/`: Pre-turn snapshots and persisted conversation logs.
- `openspec/`: Change proposals, EARS delta specs, design docs, and task checklists.
