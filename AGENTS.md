# Tarot IDE — Root Agent Constitution

**Tarot IDE** is a local-first, native Rust (`gpui`) editor and **AI Dev Control Plane** featuring a minimalist, **Zed-inspired 6-zone layout**, spec-driven development (`.tarot/specs/`), visual DAG workflows (`.tarot/flows/`), and BYOA/ACP agent orchestration (`claude`, `codex`, `agy`, `hermes`) over `tarot-daemon` (JSON-RPC 2.0).

---

## 1. Repository & Architecture Conventions

- **Workspace Root (`rust/Cargo.toml`)**:
  - `tarot-protocol`: Serde schemas for `.tarot/` artifacts, JSON-RPC 2.0, permissions, and workflows.
  - `tarot-security`: `policy_engine`, `shell_parser`, `path_guard`, `url_safety`, `safe_mode`, `trust`.
  - `tarot-sdd`: EARS spec service, `tasks.md` parser, Kahn's wave/cycle graph (`task_graph`).
  - `tarot-agents`: BYOA/ACP CLI adapters (`claude`, `codex`, `agy`, `hermes`), `mcp_client`, `process_runner`.
  - `tarot-daemon`: JSON-RPC 2.0 `--stdio` backend orchestrating turns, checkpoints, worktrees, diff hunks, and `fileWriteReviewGate`.
  - `tarot-cli`: Headless CLI (`0..5` exit codes).
  - `tarot-ui`: Native `gpui` shell organized into `app/`, `layout/`, `docks/`, `canvas/`, `agent/`, `spec/`, `services/`, `policy/`, and `theme.rs`.
- **Zed-Inspired 6-Zone Layout**:
  1. **Title Bar (`36px`)**: `✦ Tarot` mark, git branch, active spec/flow breadcrumb, `Ctrl+P` Command Palette trigger, `Safe Mode` / `Trusted` pill, theme toggle.
  2. **Left Rail (`220px`, collapsible `Ctrl+B`)**: `Files` | `Specs` | `Flows` segmented switcher.
  3. **Center Workspace (flexible, tabbed `Ctrl+1..4`)**: `DAG Canvas`, `Spec/Design`, `Editor` (`ropey` + `tree-sitter` + `44px` gutter), `Diff / Hunk Review`.
  4. **Right Dock (`320px`, collapsible `Ctrl+Shift+B`)**: `Agent` | `Run Log`, streaming thread, inline `policyEngine` cards, pinned `#`/`/` composer.
  5. **Bottom Dock (`220px`, collapsible `Ctrl+\``, Center-anchored)**: `Terminal` (`portable-pty`), `Verification / Tests`, `MCP & Logs`.
  6. **Status Bar (`24px`)**: `● Ready`, active theme, `Wave N (done/total)`, error/warning counts, `gpui · 60fps`.
- **Tarot Arcana Single-Source-of-Truth**:
  - `rust/crates/tarot-ui/src/theme.rs` (`ArcanaThemeTokens`) is the sole color/typography/spacing source of truth (`#0A0A16` Dark canvas, `#16141E` Dark editor, `#F6F4EF` Light canvas, `#FFFFFF` Light editor, `#D4AF37` gold, `#9F7AEA` amethyst, `Inter` + `JetBrains Mono`, `4px` spacing grid). Do not hardcode hex colors in view modules.
- **OpenSpec & Documentation**:
  - Active specifications live in `openspec/changes/` and `ARCHITECTURE.md`. Keep `ARCHITECTURE.md` and `docs/PROJECT_CONTEXT.md` updated when changing architectural boundaries.
- **Brand Neutrality**:
  - Never include third-party proprietary IDE names in UI strings, manifests, CSS, or generated `.tarot/` files.

---

## 2. Build & Verification Commands

Run all Rust verification commands from `rust/` (with `~/.cargo/bin` in `PATH`):

```bash
cd rust
cargo fmt --check
cargo check --workspace --all-targets
cargo clippy -p tarot-ui --all-targets --no-deps -- -D warnings
cargo test --workspace
cargo run -p tarot-ui -- --headless
```

Legacy Electron/extension checks (when touching `extensions/tarot-core/`):

```bash
pnpm exec gulp compile-extension:tarot-core
node --test "extensions/tarot-core/out/test/**/*.test.js"
```

---

## 3. Security & `policyEngine` Precedence

- **Strict Precedence**: `policyEngine` evaluates all 12 capabilities across all scopes with **`deny > ask > allow > evaluate`**. A `deny` rule in any scope overrides `allow` in every other scope.
- **No Privilege Escalation in Repo Configs**: Versioned configs under `.tarot/agents/` may only declare `deny` or `ask` rules—never `allow`.
- **Workspace Trust & Safe Mode**: Never load or execute `.tarot/` hooks, workflows, or MCP servers when Workspace Trust is false or `TAROT_SAFE_MODE=1` is active.
- **Process Execution**: Spawn CLIs directly (`Command::new` / `spawn(bin, args, { shell: false })`) with bounded buffers and process-group termination (`SIGTERM` -> `SIGKILL`).

---

## 4. Forbidden Actions

1. **No Unbounded DAG Cycles**: Every cycle in `.tarot/flows/` or `WorkflowDagState` MUST be anchored to a bounded `Loop { max_retries >= 1 }` node. Unbounded cycles are rejected before execution.
2. **No Unvalidated HTTP in `#url`**: `#url` context attachments MUST pass `url_safety::validate_safe_https_url` (`https://` public hosts only; block `http://`, embedded credentials, loopback, link-local `169.254.169.254`, and private RFC1918/ULA ranges).
3. **No Raw Secret Injection into Prompts**: Never read, log, or inject API keys, `.env` secrets, or unapproved environment variables (`tarot.mcp.approvedEnvVars` defaults to `[]`) into agent prompts or RPC payloads.
4. **No Destructive Git/FS Commands Without an `enforced` Gate**: Destructive filesystem writes, force pushes, or checkpoint/worktree mutations MUST pass an `enforced` `fileWriteReviewGate` / `policyEngine` approval before execution; post-hoc BYOA writes must be labeled `advisory` and staged in `HunkReviewStage`.
5. **No `innerHTML` or `shell: true`**: Never use `shell: true` in child process spawning or `innerHTML` with LLM/CLI output in any remaining webviews.
