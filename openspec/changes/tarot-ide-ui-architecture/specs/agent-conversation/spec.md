# agent-conversation Specification

## Purpose

Define the pinned EARS Spec Stepper, task DAG wave/cycle indicators, and virtualized BYOA/ACP live agent conversation thread with structured thought, tool, verification, and policy approval cards.

## ADDED Requirements

### Requirement: Pinned 44px EARS Spec Stepper and Cycle Fallback
The Left Primary Surface SHALL pin a `44px` EARS Spec Stepper (`Requirements -> Design -> Task List / Waves`) showing completed, active, and upcoming phase states, the task completion counter (`done/total`), and dependency wave badges (`Wave 1`, `Wave 2`, etc.). IF the task dependency graph contains a cycle or unsatisfiable `_Depends:_` reference, the stepper SHALL emit a visible sequential fallback warning badge.

#### Scenario: Displaying wave progress and cycle fallback
- **WHEN** an active spec's `tasks.md` has valid acyclic dependencies
- **THEN** the stepper SHALL render `done/total` and ordered `Wave N` badges
- **WHEN** `tasks.md` contains a cyclic dependency (e.g., `2.1 -> 2.2 -> 2.1`)
- **THEN** the stepper SHALL display a sequential fallback warning badge and disable parallel wave dispatch for the affected tasks

### Requirement: Virtualized Streaming Agent Thread
The system SHALL render a virtualized streaming conversation thread for BYOA and ACP agents (`claude`, `codex`, `agy`, `hermes`) featuring collapsible thought blocks with a `--accent-amethyst` left border, compact `tool_start`/`tool_end` rows with expandable raw JSON I/O, and Verification Loop cards (`cargo test`, `pytest`, `go test`) with clickable LSP diagnostic links that jump the Right Stage Editor to the target file and line.

#### Scenario: Inspecting thoughts, tools, and verification failures
- **WHEN** an agent emits `thought` and `tool_start`/`tool_end` events followed by a failing Verification Loop check
- **THEN** the thread SHALL stream thought content into a collapsible `--accent-amethyst` block, pair tool start/end into an expandable JSON row, and render clickable diagnostic links that focus the Context Editor at the reported line

### Requirement: Inline PolicyEngine Permission Approval Cards
WHEN an agent action triggers an `ask` or `deny` decision from `policyEngine`, the thread SHALL render an inline permission card enforcing `deny > ask > allow` precedence across all scopes, providing `[Deny]`, `[Inspect Diff]`, and `[Allow Once]` controls for `ask` decisions and blocking execution for `deny` decisions.

#### Scenario: Enforcing deny > ask > allow precedence
- **WHEN** one permission scope specifies `allow` and another specifies `deny` for the same capability and target
- **THEN** the inline policy card SHALL resolve the effective decision to `deny` and disallow `[Allow Once]`
