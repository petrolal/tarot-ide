# contextual-stage Specification

## Purpose

Define the four keyboard-accessible tabs of the Right Contextual Stage (`Ctrl+1..4`): Context Editor, Hunk Review Stage, Embedded Terminal, and Services & MCP Inspector.

## ADDED Requirements

### Requirement: Context Editor with Gutter and LSP Diagnostics (Ctrl+1)
Pressing `Ctrl+1` (or selecting the Editor tab) SHALL display a rope-backed code editor with incremental Tree-sitter syntax highlighting, a `44px` left gutter showing line numbers and git diff indicators (`+` added, `~` modified, `-` deleted), and inline LSP diagnostics.

#### Scenario: Jumping to a diagnostic from the conversation thread
- **WHEN** the user clicks an LSP diagnostic link or presses `Ctrl+1`
- **THEN** the Right Contextual Stage SHALL activate the Context Editor, scroll to the diagnostic line, and display the `44px` diff/line-number gutter

### Requirement: Hunk Review Stage with Enforced vs Advisory Gate Semantics (Ctrl+2)
Pressing `Ctrl+2` SHALL open the multi-file **Hunk Review Stage** backed by `tarot-daemon` checkpoints and `fileWriteReviewGate`, labeling each gate accurately as `enforced` (pre-write bridge/daemon) or `advisory` (post-hoc BYOA CLI write), supporting `[Accept]`, `[Reject]`, `[Accept All]`, `[Reject All]`, one-click `/rewind`, and keyboard navigation (`Alt+J` next hunk, `Alt+K` previous hunk, `Alt+A` accept, `Alt+R` reject).

#### Scenario: Navigating and resolving hunks with keyboard shortcuts
- **WHEN** staged hunks are present and the user presses `Alt+J` then `Alt+A`
- **THEN** focus SHALL advance to the next hunk and mark it `Accepted`
- **WHEN** `fileWriteReviewGate` evaluates a post-hoc BYOA write
- **THEN** the Hunk Review Stage SHALL display the `advisory` badge rather than claiming pre-write enforcement

### Requirement: Embedded GPU Terminal with Tail Capture (Ctrl+3)
Pressing `Ctrl+3` SHALL open the embedded `portable-pty` terminal with a one-click `Capture #terminal Tail` action that attaches recent terminal output directly into the composer.

#### Scenario: Capturing terminal output into composer
- **WHEN** the user clicks `Capture #terminal Tail`
- **THEN** the recent PTY ring-buffer lines SHALL be attached as a `#terminal` context chip in the composer

### Requirement: Services & MCP Infrastructure Inspector (Ctrl+4)
Pressing `Ctrl+4` SHALL open the Managed Dev-Server Supervisor (`Running` / `Stopped` / `Crashed`, healthcheck latency, `#logs` ring-buffer drawer) and the MCP Infrastructure Inspector (DB schemas, OpenAPI/gRPC specs, HTTP replay) where every tool invocation is gated by `policyEngine`.

#### Scenario: Inspecting an MCP resource under policyEngine
- **WHEN** the user triggers an MCP schema or HTTP replay inspection
- **THEN** `policyEngine` SHALL evaluate `Capability::Mcp` and prompt or block according to `deny > ask > allow` before executing the call
