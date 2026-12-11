# Tarot IDE — Planned Capabilities Specification

## Purpose

Define Tarot IDE's planned local-first capabilities: in-place maintenance and optional migration of external SDD frameworks (`E01`: `CAP-1`, `CAP-2`, `CAP-6`), local-only AI CLI and MCP observability (`E02`: `CAP-3`, `CAP-4`), and opt-in Tarot Account sync (`E03`: `CAP-5`, parked in backlog).

## Requirements

### Requirement: External SDD Framework Detection and In-Place Editing (CAP-1, INV-3)
Tarot IDE SHALL detect supported external SDD frameworks (`BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, `Kiro`) and allow full in-place reading, editing, and workflow execution without requiring migration to `.tarot/`.

#### Scenario: Opening a repository with an external SDD framework
- **WHEN** a developer opens a trusted workspace containing an external SDD framework
- **THEN** Tarot IDE detects the framework, respects `.tarot/` precedence if present, and supports in-place editing without forced migration

### Requirement: Optional Non-Destructive Migration to `.tarot/` (CAP-2)
Tarot IDE SHALL provide an optional, non-destructive migration flow to `.tarot/` protected by checkpoint snapshots and `fileWriteReviewGate` (`INV-2`).

#### Scenario: Triggering optional SDD migration
- **WHEN** a developer chooses to migrate external SDD artifacts to `.tarot/`
- **THEN** `.tarot/` artifacts are generated without corrupting or deleting source files without review

### Requirement: Workspace Trust, Safe Mode, and Write Review Gates (INV-1, INV-2, INV-7)
Tarot IDE SHALL block external SDD writes and workspace skill execution when Workspace Trust is missing or Safe Mode is active (`INV-1`), treat external skill directories as read-only fallbacks behind `.tarot/` (`INV-7`), and route all agent-initiated external SDD edits through `fileWriteReviewGate` (`INV-2`).

#### Scenario: Untrusted workspace or agent write
- **WHEN** Workspace Trust is missing or Safe Mode is active
- **THEN** external SDD writes and workspace skills are blocked
- **AND** in trusted mode, agent-initiated edits pass through `fileWriteReviewGate`

### Requirement: Multi-Tool Agent Skill Discovery and Source Badges (CAP-6)
Tarot IDE SHALL discover external agent skill directories as read-only fallbacks behind `.tarot/` and display source badges indicating where each skill originated.

#### Scenario: Discovering workspace or external skills
- **WHEN** skills exist in `.tarot/` and external tool directories in a trusted workspace
- **THEN** `.tarot/` takes precedence and external skills are shown read-only with source badges

### Requirement: Local-Only AI CLI and Opted-In MCP Telemetry (CAP-3, CAP-4, INV-4)
Tarot IDE SHALL record local AI CLI runs and opted-in MCP calls into `~/.tarot-ide/telemetry/` with rolling 7–30 day retention, a 50–100 MB disk cap, local management controls, and zero external network telemetry (`INV-4`).

#### Scenario: Inspecting and managing local telemetry
- **WHEN** local AI CLIs or opted-in MCP servers run
- **THEN** usage and error counts are logged locally and can be inspected or purged with zero external bytes sent

### Requirement: Opt-In Tarot Account Sync with Signed-Out Parity (CAP-5, INV-5, INV-6)
Tarot IDE SHALL preserve 100% offline/signed-out parity (`INV-5`) and, when signed in opt-in (`E03`, parked in backlog), sync only profile info, preferences, status, and plugins—excluding code, prompts, and local telemetry (`INV-6`).

#### Scenario: Operating signed out vs. signed in
- **WHEN** the user is signed out or offline
- **THEN** all local IDE, BYOA, SDD, and MCP features remain fully functional

## OKR Summary

| ID | Measure | Target (Passable -> Good) | Owning Epic |
| --- | --- | --- | --- |
| `OKR-1` | In-place external SDD editing (`BR-8`) | 100% supported v1 artifacts editable -> >= 90% workflow/crew parity | `E01` (`epic-external-sdd-coexistence`) |
| `OKR-2` | Local AI & MCP observability (`BR-9`) | 100% local CLI/opted-in MCP runs logged, 0 external bytes -> per-tool usage/status controllable | `E02` (`epic-local-ai-mcp-observability`) |
| `OKR-3` | Opt-in Tarot Account sync (`BR-10`) | 100% offline/signed-out parity -> clean multi-machine profile/pref/plugin sync | `E03` *(Parked — no deadline)* |
