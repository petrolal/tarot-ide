---
type: initiative
title: "Tarot IDE — Planned Capabilities (BR-8–BR-10)"
okrs:
  - OKR-1
  - OKR-2
  - OKR-3
sources:
  - _bmad-output/brd-tarot-ide/brd-tarot-ide.md
  - _bmad-output/prd-tarot-ide-planned-capabilities/prd-tarot-ide-planned-capabilities.md
companions:
  - _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md
  - _bmad-output/ux-system-tarot-ide/ux-system-tarot-ide.md
  - _bmad-output/ux-system-tarot-ide/DESIGN.md
  - _bmad-output/ux-system-tarot-ide/EXPERIENCE.md
risk: medium
---

# Tarot IDE — Planned Capabilities (BR-8–BR-10)

## Description

This initiative delivers Tarot IDE's planned local-first capabilities from [prd-tarot-ide-planned-capabilities.md](../prd-tarot-ide-planned-capabilities/prd-tarot-ide-planned-capabilities.md) and [brd-tarot-ide.md](../brd-tarot-ide/brd-tarot-ide.md): in-place maintenance and secondary migration of external SDD frameworks (`E01`) and local-only AI/MCP observability (`E02`), while keeping opt-in Tarot Account sync (`E03`) parked in the backlog.

## Outcome

Developers on brownfield SDD repositories (`BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, `Kiro`) maintain and execute their specs directly in Tarot IDE and observe/control local AI CLIs and opted-in MCP servers with zero external telemetry.

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Children |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | In-place external SDD editing success rate (`BR-8`) | 0% (read-only) | 100% of supported v1 SDD artifacts editable without corrupting non-Tarot files | >= 90% of workflows/crew actions operate identically on external SDD & `.tarot/` | Zero-config detection + optional 1-click `.tarot/` migration with 0 data loss | Automated integration suite + migration round-trip tests at release gate | E01 |
| OKR-2 | Local AI & MCP observability coverage (`BR-9`) | Partial / session-only | 100% of local CLI runs and opted-in MCP calls logged locally with 0 external bytes | Per-tool usage/status visible and controllable locally | Actionable local cost/latency/error budgets per CLI & MCP server | Local telemetry store tests + network audit on release build | E02 |
| OKR-3 | Opt-in Tarot Account sync reliability (`BR-10`) | 0% (not built) | 100% offline/signed-out parity + clean opt-in sign-in | Preferences, status, plugins, and profile sync cleanly across 2+ machines | Deterministic conflict resolution with zero lost local overrides | Account sync integration tests + signed-out parity suite at release gate | E03 *(Parked)* |

## Capabilities

| ID | Capability / Workstream | Owning Children | OKRs Moved |
| --- | --- | --- | --- |
| CAP-1 | External SDD Framework Detection & In-Place Editing | E01 (`epic-external-sdd-coexistence`) | OKR-1 |
| CAP-2 | Optional Non-Destructive External SDD Migration to `.tarot/` | E01 (`epic-external-sdd-coexistence`) | OKR-1 |
| CAP-3 | Local-Only AI CLI & Opted-In MCP Telemetry Collection | E02 (`epic-local-ai-mcp-observability`) | OKR-2 |
| CAP-4 | Local AI & MCP Observability Dashboard & Management Controls | E02 (`epic-local-ai-mcp-observability`) | OKR-2 |
| CAP-5 | Opt-In Tarot Account Auth & Profile/Preferences/Plugin Sync | E03 *(Parked in backlog)* | OKR-3 |
| CAP-6 | Multi-Tool Agent Skill Discovery & Source Badges | E01 (`epic-external-sdd-coexistence`) | OKR-1 |

## Invariants

- **INV-1 — Workspace Trust & Safe Mode Gate (`RULE-3`):** IF Workspace Trust is missing or Safe Mode is active, THEN Tarot IDE shall block external SDD writes.
- **INV-2 — Non-Bypassable Write Review (`RULE-5`):** Tarot IDE shall route every agent-initiated edit to an external SDD artifact through `fileWriteReviewGate` and checkpoint protection.
- **INV-3 — Non-Forced SDD Migration (`RULE-9`):** Tarot IDE shall allow full maintenance of supported external SDD frameworks in place without requiring migration to `.tarot/`.
- **INV-4 — Zero External Telemetry (`RULE-10`):** Tarot IDE shall store AI tool and MCP telemetry locally and emit zero telemetry to external servers.
- **INV-5 — Signed-Out Parity (`RULE-11`):** Tarot IDE shall preserve full local IDE, BYOA, SDD, and MCP functionality when signed out or offline.
- **INV-6 — Account Data Boundary (`RULE-11`):** Tarot IDE shall sync only profile info, preferences, status, and plugins, excluding code, prompts, and local telemetry.
- **INV-7 — Read-Only External Skill Boundary (`RULE-12`):** Tarot IDE shall treat external skill directories as read-only fallbacks behind `.tarot/` and block workspace skills without Workspace Trust.

## Done when

- `E01` passes `OKR-1` Passable/Good bounds across `BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, and `Kiro` under `INV-1`–`INV-3`.
- `E02` passes `OKR-2` Passable/Good bounds with rolling 7–30 day retention, 50–100 MB disk cap, and `0` external telemetry bytes (`INV-4`).
- `E01` and `E02` pass `pnpm exec gulp compile-extension:tarot-core`, `node extensions/tarot-core/esbuild.mts`, and `node --test "extensions/tarot-core/out/test/**/*.test.js"`.

## Boundaries

- Non-goal: Forced migration away from external SDD frameworks, external telemetry, or cloud LLM proxying.
- Non-goal: `src/vs/` edits or new `enabledApiProposals` when the standard VS Code Extension API suffices (`AD-1`, `AD-8`).
- Touch point: `extensions/tarot-core/src/interop/` + `specs/` — SDD workspace detection and in-place editing; owner: `epic-external-sdd-coexistence`.
- Touch point: `extensions/tarot-core/src/telemetry/` + `agents/` + `mcp/` — local JSONL telemetry sink and controls; owner: `epic-local-ai-mcp-observability`.

## References

- brd — _bmad-output/brd-tarot-ide/brd-tarot-ide.md, section Business requirements
- prd — _bmad-output/prd-tarot-ide-planned-capabilities/prd-tarot-ide-planned-capabilities.md, section Capabilities Matrix
- companion — _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md
- companion — _bmad-output/ux-system-tarot-ide/ux-system-tarot-ide.md
- companion — _bmad-output/ux-system-tarot-ide/DESIGN.md
- companion — _bmad-output/ux-system-tarot-ide/EXPERIENCE.md

## Notes

- Decision: 2026-12-11 — Adopted `E01` and `E02` from PRD Epic Map; kept `E03` (`CAP-5`, `OKR-3`, Opt-In Tarot Account Sync) parked in backlog with no deadline yet.
- Parked: `CAP-5`, `OKR-3`, `E03` (Opt-In Tarot Account & Profile Sync) — parked in backlog with no deadline yet; Tarot Account backend developed separately by maintainer.
