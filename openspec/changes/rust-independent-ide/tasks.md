# Tasks

## Phase 1: Rust Workspace & `tarot-daemon` Core Extraction

- [x] 1.1 Scaffold `rust/Cargo.toml` workspace with crates `tarot-protocol`, `tarot-security`, `tarot-agents`, `tarot-sdd`, `tarot-daemon`, `tarot-cli`, and `tarot-ui`.
- [x] 1.2 Implement `tarot-protocol` structs and serde schemas for `.tarot/` artifacts (EARS specs, steering, hooks v1, workflows, MCP, sessions, checkpoints) matching existing JSON/YAML/Markdown formats.
- [x] 1.3 Port `tarot-security` (`policyEngine`, `shellParser`, `pathGuard` with `fs::canonicalize`, `urlSafety`, `safeMode`, `trustService`, `sandboxRunner`) and verify parity against existing security test vectors.
- [x] 1.4 Port `tarot-agents` (`claude`, `codex`, `agy`, `hermes`, ACP JSON-RPC 2.0, `tokio::process` with process-group `SIGTERM` -> `SIGKILL`, `subagentManager`, `multiRun`) and `mcp` client (`stdio`/`http`/`sse`/`streamable-http`).
- [x] 1.5 Port `tarot-sdd`, `checkpoints`, `worktreeManager`, `diffHunkEngine`, `fileWriteReviewGate`, and `crew/devServerService` into `tarot-sdd` and `tarot-daemon`.
- [x] 1.6 Implement `tarot-daemon` JSON-RPC 2.0 server (Unix domain socket / named pipe / stdio) and `tarot-cli` (matching exit codes `0..5`), plus a thin JSON-RPC bridge in `extensions/tarot-core/` for Phase 1 Strangler Fig validation.

## Phase 2: Independent `gpui` Editor Shell (`tarot-ui`)

- [x] 2.1 Stand up `tarot-ui` on `gpui` with Tarot Arcana Dark/Light theme tokens, multi-pane layout, and command palette.
- [ ] 2.2 Integrate rope text buffer, incremental Tree-sitter syntax highlighting, and git diff gutters.
- [ ] 2.3 Implement native LSP client (`lsp-types`) with inline diagnostics, hover, go-to-definition, and `diagnostics/updated` events to `tarot-daemon`.
- [ ] 2.4 Embed native terminal emulator via `portable-pty` with output capture for `#terminal` context attachment.

## Phase 3: Spec-First & Conversation-First Surfaces

- [ ] 3.1 Build the **Spec & Conversation Canvas** as the primary landing surface (`Requirements -> Design -> Task Waves -> Live Agent Thread`).
- [ ] 3.2 Implement the structured `#`-mention composer (`#spec`, `#diff`, `#diagnostics`, `#terminal`, `#logs`, `#url`) and slash-command dispatcher.
- [ ] 3.3 Build the native **Hunk Review Stage** backed by `tarot-daemon` checkpoints and `fileWriteReviewGate` (per-hunk accept/reject and `/rewind`).

## Phase 4: Agentic Backend Flows & Cutover

- [ ] 4.1 Build the **Managed Dev-Server & Service Supervisor** UI + `#logs` ring-buffer streaming and crash triggers.
- [ ] 4.2 Wire automatic LSP diagnostics + test-runner loop (`cargo test`, `pytest`, `go test`) into `tarot-daemon` agent turns.
- [ ] 4.3 Enable worktree-isolated parallel wave execution UI and native **MCP Infrastructure Inspector** (DB schemas, OpenAPI/gRPC, HTTP replay) gated by `policyEngine`.
- [ ] 4.4 Run end-to-end parity suite against `.tarot/` workspaces, package native Linux/macOS/Windows binaries, and retire the Electron/`src/vs/` fork.
