# native-agentic-editor Specification

## Purpose

Define the independent `gpui`-based Rust editor (`tarot-ui`) that replaces the Electron/VS Code shell with native GPU rendering and an inverted, spec-first and conversation-first workspace.

## ADDED Requirements

### Requirement: Native GPU Editor Core Without Electron
`tarot-ui` SHALL render on `gpui` with a rope text buffer, incremental Tree-sitter syntax highlighting, a native LSP client, git diff gutters, and an embedded `portable-pty` terminal without any Electron or Chromium runtime.

#### Scenario: Editing and navigating code in tarot-ui
- **WHEN** a user opens a file or terminal in `tarot-ui`
- **THEN** text editing, syntax highlighting, LSP diagnostics, and PTY I/O run natively in Rust via `gpui`

### Requirement: Spec & Conversation Canvas as Primary Workspace Surface
`tarot-ui` SHALL present the **Spec & Conversation Canvas** (`Requirements -> Design -> Task Waves -> Live Agent Thread`) as the primary landing surface, opening code files in context of active tasks, diffs, or `#mentions` rather than defaulting to an empty file-tree workbench.

#### Scenario: Opening a workspace in agentic-first mode
- **WHEN** a user opens a project in `tarot-ui`
- **THEN** the primary canvas displays the active spec phase, task wave status, and conversation composer with `#spec`, `#diff`, `#diagnostics`, `#terminal`, `#logs`, and `#url` context chips

### Requirement: Native Multi-File Hunk Review Stage
`tarot-ui` SHALL render agent-produced changesets in a native **Hunk Review Stage** backed by `tarot-daemon` checkpoints and `fileWriteReviewGate`, supporting per-hunk accept, reject, and rewind before committing changes to the main working tree.

#### Scenario: Reviewing an agent turn's file writes
- **WHEN** an agent turn completes or requests write permission
- **THEN** `tarot-ui` presents a unified multi-file diff stage with per-hunk accept/reject actions and one-click checkpoint rewind
