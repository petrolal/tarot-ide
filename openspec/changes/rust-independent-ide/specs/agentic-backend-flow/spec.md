# agentic-backend-flow Specification

## Purpose

Define first-class backend development primitives in `tarot-daemon` and `tarot-ui` so agents operate with live runtime feedback, isolated parallel execution, and infrastructure awareness.

## ADDED Requirements

### Requirement: Managed Dev-Server & Service Supervisor
`tarot-daemon` SHALL supervise long-running backend processes and compose stacks, tracking healthchecks and streaming structured logs that can be attached to agent turns via `#logs` or crash triggers.

#### Scenario: Backend service crashes or logs an error during development
- **WHEN** a supervised dev server exits non-zero or emits a structured error
- **THEN** `tarot-ui` surfaces the health state and allows one-click attachment of recent `#logs` into the active agent conversation

### Requirement: Automatic LSP Diagnostics and Test-Loop Feedback
`tarot-daemon` and `tarot-ui` SHALL feed LSP compile/type diagnostics and configured test-runner output (`cargo test`, `pytest`, `go test`, etc.) back into the agent turn loop before presenting a changeset as ready for review.

#### Scenario: Agent edit introduces a compile or test failure
- **WHEN** an agent writes code that produces LSP errors or failing tests in a task wave
- **THEN** the diagnostics and test failure summary are fed back into the agent turn so it can self-correct prior to final user review

### Requirement: Worktree-Isolated Parallel Wave Execution and MCP Infra Inspector
`tarot-daemon` SHALL execute parallel spec task waves in isolated git worktrees (`worktreeManager`), running verification suites per worktree before surfacing passing diffs, and `tarot-ui` SHALL provide a native MCP Inspector for database schemas, OpenAPI/gRPC specs, and HTTP tool calls gated by `policyEngine`.

#### Scenario: Executing a parallel backend spec wave
- **WHEN** a spec wave dispatches independent tasks (e.g., API handler and migration)
- **THEN** each task runs in an isolated git worktree with its own verification run and only verified hunks are merged into the Review Stage
