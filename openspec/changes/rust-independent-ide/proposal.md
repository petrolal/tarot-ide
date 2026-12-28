# Proposal

## Why

Tarot IDE is currently built as a `microsoft/vscode` (`Code - OSS 1.150.0`) Electron fork with 90%+ of its domain logic in `extensions/tarot-core/`. While this accelerated v1.0 delivery, it binds Tarot to Electron's memory/startup footprint, upstream VS Code rebase overhead, and a file-tree-first workbench where specs, agent conversations, diff review, and backend runtime feedback live in secondary sidebars and webviews.

A static audit of `extensions/tarot-core/src/` shows **265 TypeScript files (~61.5k LOC)**, of which only **59** import `vscode` directly—meaning the core BYOA orchestration, security policy engine, SDD/EARS parser, workflow DAG, MCP client, checkpoints, and diff-hunk review gate are already decoupled from the VS Code UI. Transposing this core into an independent, native Rust workspace (`tarot-daemon` + `gpui`-based `tarot-ui`) via a Strangler Fig migration unlocks Zed-class native performance and lets us invert the IDE around **spec-first, conversation-first, and agentic backend development**.

## What Changes

- **Phase 1 — Rust Core Extraction (`tarot-daemon` + `tarot-cli`)**:
  - Introduce a Cargo workspace (`tarot-protocol`, `tarot-security`, `tarot-agents`, `tarot-sdd`, `tarot-daemon`, `tarot-cli`) implementing all `.tarot/` contracts, BYOA adapters (`claude`, `codex`, `agy`, `hermes`, ACP), `policyEngine` / `shellParser` / `pathGuard`, EARS specs, workflow DAG, MCP, checkpoints, and `fileWriteReviewGate` in Rust.
  - Expose `tarot-daemon` over local JSON-RPC 2.0 (Unix domain socket / named pipe / stdio) and allow `extensions/tarot-core/` to act as a thin client during transition so the Rust runtime is validated daily against existing `.tarot/` workspaces.
- **Phase 2 & 3 — Independent `gpui` Editor (`tarot-ui`)**:
  - Build a native Rust GPU-accelerated editor shell on `gpui` with rope text buffers, Tree-sitter syntax highlighting, native LSP client (`tower-lsp` / `lsp-types`), git diff gutters, and embedded `portable-pty` terminal.
  - **BREAKING (UX Paradigm Shift)**: Invert the primary layout from file-tree-first to **Spec & Conversation Canvas** (`Requirements -> Design -> Task Waves -> Live Agent Thread`) + **Native Hunk Review Stage** (multi-file accept/reject gated by `fileWriteReviewGate`), with code editors opening in context of tasks and mentions.
- **Phase 4 — Agentic Backend Development Flow**:
  - Promote `devServerService` into a native **Managed Dev-Server & Service Supervisor** streaming structured logs and healthchecks (`#logs`) into agent context.
  - Wire automatic **LSP diagnostics + test-runner loop** (`cargo test`, `pytest`, `go test`, etc.) and **worktree-isolated wave execution** directly into agent turns.
  - Provide a native **MCP Infrastructure Inspector** for databases, OpenAPI/gRPC schemas, and HTTP replay with `policyEngine` permission cards.

## Capabilities

### New Capabilities
- `rust-agentic-daemon`: Headless Rust `tarot-daemon` and `tarot-cli` runtime implementing `.tarot/` SDD, BYOA/ACP supervision, security gates (`policyEngine`, `shellParser`, `pathGuard`), checkpoints, and local JSON-RPC 2.0 IPC.
- `native-agentic-editor`: Independent `gpui`-based Rust editor (`tarot-ui`) featuring rope/Tree-sitter/LSP/PTY primitives, a Spec & Conversation Canvas as the primary workspace surface, and a native Hunk Review Stage.
- `agentic-backend-flow`: First-class backend development primitives integrating managed dev-server/service supervision (`#logs`), automatic LSP + test-loop feedback, worktree-isolated wave execution, and native MCP infra inspection.

### Modified Capabilities
<!-- Existing VS Code fork specs (`architecture-spine`, `ux-system`, etc.) remain valid for the Electron shell during the Strangler Fig transition and are not mutated by this new-runtime design. -->

## Impact

- **New Rust Workspace**: `rust/` Cargo workspace (`crates/tarot-{protocol,security,agents,sdd,daemon,cli,ui}`).
- **Transition Bridge**: Optional JSON-RPC client adapter in `extensions/tarot-core/` during Phase 1 Strangler Fig validation.
- **Long-Term**: Enables full retirement of `src/vs/` and Electron packaging once `tarot-ui` reaches parity.
