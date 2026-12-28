# Design: Independent Rust Tarot IDE (`tarot-daemon` + `gpui` `tarot-ui`)

## Context

An audit of `extensions/tarot-core/src/` shows **265 TypeScript files (~61,582 LOC)**, of which only **59 files** import `vscode` directly (`views/`, `editors/`, `commands/`, `extension.ts`, and thin adapters in `agents/`, `review/`, `specs/`). The remaining ~206 files represent Tarot's core IP: BYOA CLI supervision, ACP JSON-RPC, `policyEngine`, `shellParser`, `pathGuard`, EARS specs, workflow DAG, hooks, MCP, skills, powers, memory, crew, checkpoints, and `diffHunkEngine`.

Because `tarot-core` is already largely decoupled from VS Code's UI, we can transpose the engine into Rust first via a **Strangler Fig** pattern, validate it against the existing VS Code UI as a thin client, and then replace the Electron shell with a native `gpui` editor (`tarot-ui`).

## Goals / Non-Goals

- **Goals**:
  - Eliminate Electron and `microsoft/vscode` fork maintenance while achieving Zed-class startup, memory, and 120fps rendering in Rust.
  - Preserve 100% compatibility with `.tarot/` workspace contracts, `~/.tarot/settings/permissions.yaml`, BYOA CLIs (`claude`, `codex`, `agy`, `hermes`, ACP), and P0 security invariants.
  - Invert the IDE UX around **Spec & Conversation Canvas** + **Hunk Review Stage** + **Backend Runtime Feedback** (dev servers, LSP diagnostics, test loops, worktree waves, MCP infra).
- **Non-Goals**:
  - Supporting arbitrary VS Code `.vsix` extensions (native LSP + Tree-sitter + MCP + Tarot Powers replace VS Code extensions).
  - Writing a GPU windowing/text-shaping engine from scratch (rely on `gpui` + `cosmic-text`/Tree-sitter).
  - Mutating `.tarot/` schemas in breaking ways during Phase 1.

## Decisions

### 1. Editor Foundation: `gpui` + Tree-sitter + Native LSP + `portable-pty`
- **Choice**: Build `tarot-ui` on Zed's `gpui` crate (GPU-accelerated UI framework in Rust), paired with a rope buffer, incremental Tree-sitter grammars, a native `lsp-types` / JSON-RPC LSP client, and `portable-pty` for embedded terminals.
- **Why**: Gives native Rust end-to-end performance (no Electron/Chromium IPC tax) and lets the team focus on Tarot's differentiators (Spec Canvas, Hunk Review Stage, Backend Supervisor) instead of text-rendering primitives.

### 2. Cargo Workspace & TypeScript-to-Rust Module Mapping

```text
rust/
├── Cargo.toml
└── crates/
    ├── tarot-protocol/   <- common/, config/, specs/types, workflows/workflowTypes, hooks/hookTypes, permissions/permissionTypes
    ├── tarot-security/   <- permissions/{policyEngine,shellParser,safeMode,sandboxRunner,trustService,presets,yamlLite}, checkpoints/pathGuard, context/urlSafety, context/ignoreService
    ├── tarot-agents/     <- agents/{adapters/*,processRunner,promptBuilder,commandLineLimits,subagentManager,multiRun,sessionStore,sessionSync,permissionBridge}, mcp/*
    ├── tarot-sdd/        <- specs/{specService,pbtService,specDriftCheck,evidenceSummary,taskGraph,taskParser}, steering/*, workflows/*, hooks/*, skills/*, powers/*, memory/*, interop/*
    ├── tarot-daemon/     <- review/{fileWriteReviewGate,diffHunkEngine,reviewSession*}, checkpoints/checkpointService, git/worktreeManager, crew/*, schedule/*, JSON-RPC 2.0 server
    ├── tarot-cli/        <- cli/headlessRunner (replaces bin/tarot-cli.mts)
    └── tarot-ui/         <- gpui app replacing views/, editors/, src/vs/workbench/contrib/tarot*
```

### 3. `tarot-daemon` JSON-RPC 2.0 IPC Contract
`tarot-daemon` runs as a per-user/per-workspace background process over Unix domain socket (`$XDG_RUNTIME_DIR/tarot-daemon.sock` on Linux/macOS, named pipe on Windows, or `--stdio` for `tarot-cli`/tests).

- **Request Namespaces**:
  - `workspace/{open,trust,safeMode}`
  - `spec/{list,get,advancePhase,runWave,driftCheck}`
  - `agent/{startTurn,cancelTurn,listSessions,loadSession,approvePermission}`
  - `review/{getChangeset,acceptHunk,rejectHunk,rewindCheckpoint}`
  - `service/{start,stop,restart,status}` (Managed Dev-Server Supervisor)
  - `mcp/{listServers,listTools,callTool,inspectResource}`
  - `worktree/{list,create,verify,merge,cleanup}`
- **Streaming Notifications**:
  - `agent/chunk`, `agent/permissionRequest`, `review/changesetUpdated`, `service/logLine`, `service/healthChanged`, `diagnostics/updated`.

### 4. Inverted Agentic-First UX (`tarot-ui`)
Instead of a file-tree sidebar + code editor + hidden chat drawer:
1. **Primary Surface — Spec & Conversation Canvas**: Opens directly on the active spec (`Requirements -> Design -> Task Waves`) paired with the live agent thread and `#`-mention composer (`#spec`, `#diff`, `#diagnostics`, `#terminal`, `#logs`, `#url`).
2. **Native Hunk Review Stage**: `fileWriteReviewGate` presents multi-file diffs from checkpoints/worktrees with inline accept/reject per hunk and one-click `/rewind`.
3. **Contextual Code & PTY Drawer**: Files open in context of a task, diagnostic, or `#mention` and collapse cleanly when reviewed.

### 5. First-Class Agentic Backend Development Flow
- **Managed Dev-Server Supervisor**: Evolves `crew/devServerService.ts` into a native process/compose supervisor with healthchecks and ring-buffered structured logs attachable via `#logs`.
- **Automatic LSP + Test-Loop Feedback**: Before `tarot-daemon` marks an agent turn ready for user review, configured language checks (LSP errors + `cargo test` / `pytest` / `go test`) run in the target worktree; failures are fed back into the agent turn automatically (bounded by max retries).
- **Worktree-Isolated Parallel Waves**: `worktreeManager` provisions one git worktree per parallel spec task; each wave runs its own test suite before verified hunks are merged into the Review Stage.
- **Native MCP Infra Inspector**: Dedicated `tarot-ui` inspector for DB schemas, OpenAPI/gRPC specs, and HTTP tool calls, with `policyEngine` approval cards.

### 6. Strangler Fig Migration Phases
1. **Phase 1 (Rust Core + Thin VS Code Client)**: Implement `tarot-{protocol,security,agents,sdd,daemon,cli}` in Rust; bridge `extensions/tarot-core/` to `tarot-daemon` over JSON-RPC so existing E2E/unit suites validate the Rust backend.
2. **Phase 2 (Minimal `gpui` Editor Shell)**: Windowing, Arcana theme tokens, file tree, rope buffer, Tree-sitter, LSP diagnostics, git diff gutter, `portable-pty`.
3. **Phase 3 (Native Spec, Conversation & Review UI)**: Build Spec Canvas, Agent Thread/Composer, and Hunk Review Stage in `tarot-ui`.
4. **Phase 4 (Backend Dev Flows & Cutover)**: Ship Dev-Server Supervisor, LSP+test loop, worktree waves, MCP Infra Inspector, and retire `src/vs/` + Electron.

## Risks / Trade-offs

- **`gpui` API Churn**: Pin a tested `gpui` revision in `Cargo.toml` and isolate `gpui` behind a thin UI-adapter module inside `tarot-ui`.
- **Porting 61.5k LOC Safely**: Mitigated by Phase 1 Strangler Fig—porting crate-by-crate while keeping existing `.tarot/` fixtures and `tarot-cli` exit codes (`0..5`) as regression gates.
- **GPL-3.0 Compliance**: Both Tarot IDE and Zed/`gpui` use GPL/AGPL-compatible copyleft licenses; verify exact crate license headers when pinning `gpui`.
