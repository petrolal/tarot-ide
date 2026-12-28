# rust-agentic-daemon Specification

## Purpose

Define the headless Rust runtime (`tarot-daemon` and `tarot-cli`) that implements `.tarot/` spec-driven development, BYOA/ACP agent supervision, security policy enforcement, checkpoints, and local JSON-RPC 2.0 IPC independently of Electron or VS Code.

## ADDED Requirements

### Requirement: Decoupled Rust Runtime and Local JSON-RPC 2.0 IPC
The system SHALL provide a standalone `tarot-daemon` binary communicating over local JSON-RPC 2.0 (Unix domain socket / named pipe / stdio) so both `tarot-ui`, `tarot-cli`, and the transitional VS Code extension share a single engine.

#### Scenario: Headless or thin-client connection to tarot-daemon
- **WHEN** `tarot-ui` or `tarot-cli` connects to `tarot-daemon` for a workspace root
- **THEN** `tarot-daemon` loads `.tarot/` state and streams session, spec, and review events over JSON-RPC 2.0 without requiring Electron or VS Code

### Requirement: Parity of P0 Security & Process Supervision Invariants
`tarot-security` and `tarot-agents` SHALL enforce Workspace Trust, Safe Mode, `policyEngine` (`deny > ask > allow > evaluate`), `shellParser` AST validation, symlink-safe `pathGuard` (`fs::canonicalize`), `urlSafety`, and direct `Command` spawning (`shell: false`) with process-group termination (`SIGTERM` -> `SIGKILL`).

#### Scenario: Agent attempts shell execution or file write
- **WHEN** a BYOA or ACP agent requests a shell command or file mutation
- **THEN** `tarot-security` validates the command via `shellParser` and `policyEngine` and confines paths via `pathGuard`
- **AND** all file mutations pass through `fileWriteReviewGate` and checkpoint snapshotting even on turn error or cancellation

### Requirement: Full `.tarot/` Artifact and BYOA Protocol Compatibility
`tarot-protocol`, `tarot-sdd`, and `tarot-agents` SHALL read and write existing `.tarot/` artifacts (EARS specs, steering, hooks v1, custom agents, workflows, skills, powers, MCP config, memory, crew, sessions, checkpoints) and supervise `claude`, `codex`, `agy`, `hermes`, and ACP servers with full contract parity.

#### Scenario: Opening an existing Tarot workspace in the Rust runtime
- **WHEN** `tarot-daemon` opens a repository containing `.tarot/specs/`, `.tarot/hooks/`, or `.tarot/settings/mcp.json`
- **THEN** all specs, hooks, MCP servers, and session histories load with zero schema migration required
