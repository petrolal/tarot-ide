---
type: epic
title: "External SDD Coexistence & Migration"
parent: initiative-tarot-ide-planned-capabilities
covers:
  - CAP-1
  - CAP-2
  - CAP-6
okrs:
  - OKR-1
invariants:
  - INV-1
  - INV-2
  - INV-3
  - INV-7
sources:
  - _bmad-output/initiative-tarot-ide-planned-capabilities/initiative-tarot-ide-planned-capabilities.md
  - _bmad-output/prd-tarot-ide-planned-capabilities/prd-tarot-ide-planned-capabilities.md
companions:
  - _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md
  - _bmad-output/ux-system-tarot-ide/ux-system-tarot-ide.md
  - _bmad-output/ux-system-tarot-ide/DESIGN.md
  - _bmad-output/ux-system-tarot-ide/EXPERIENCE.md
refined: true
risk: medium
---

# External SDD Coexistence & Migration

## Description

Detect and maintain external SDD frameworks (`BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, `Kiro`) in place using Tarot workflows, crew, and extensions (`CAP-1`), and provide an optional, non-destructive migration path to `.tarot/` (`CAP-2`).

## Outcome

Developers opening a trusted repository with an existing external SDD framework edit and execute specs in place via Tarot IDE without forced migration (`OKR-1`).

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | In-place external SDD editing success rate (`BR-8`) | 0% (read-only) | 100% of supported v1 SDD artifacts editable without corrupting non-Tarot files | >= 90% of workflows/crew actions operate identically on external SDD & `.tarot/` | Zero-config detection + optional 1-click `.tarot/` migration with 0 data loss | Automated integration suite + migration round-trip tests at release gate | S1, S2 |

## Invariants

- **INV-1 — Workspace Trust & Safe Mode Gate (`RULE-3`):** IF Workspace Trust is missing or Safe Mode is active, THEN Tarot IDE shall block external SDD writes.
- **INV-2 — Non-Bypassable Write Review (`RULE-5`):** Tarot IDE shall route every agent-initiated edit to an external SDD artifact through `fileWriteReviewGate` and checkpoint protection.
- **INV-3 — Non-Forced SDD Migration (`RULE-9`):** Tarot IDE shall allow full maintenance of supported external SDD frameworks in place without requiring migration to `.tarot/`.
- **INV-7 — Read-Only External Skill Boundary (`RULE-12`):** Tarot IDE shall treat external skill directories as read-only fallbacks behind `.tarot/` and block workspace skills without Workspace Trust.

## Requirements

- **E01-REQ-01 — External SDD detection:** WHEN a trusted workspace opens, `SddWorkspaceAdapter` shall detect `.tarot/`, `BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, and `Kiro` layouts.
- **E01-REQ-02 — Precedence resolution:** WHEN `.tarot/` and an external SDD framework coexist, `SddWorkspaceAdapter` shall give precedence to `.tarot/`.
- **E01-REQ-03 — In-place SDD maintenance:** WHEN a user edits or executes an external SDD artifact, Tarot workflows and crew shall operate in place without requiring migration.
- **E01-REQ-04 — Gated agent writes:** IF an agent initiates a write to an external SDD artifact, THEN `fileWriteReviewGate` shall require approval and record a checkpoint.
- **E01-REQ-05 — Untrusted workspace protection:** IF Workspace Trust is missing or Safe Mode is active, THEN `SddWorkspaceAdapter` shall block all external SDD writes.
- **E01-REQ-06 (OKR-1) — Secondary `.tarot/` migration:** WHEN a user invokes migration from an external SDD framework, `workspaceMigration` shall convert artifacts into `.tarot/` without data loss.
- **E01-REQ-07 — External skill discovery:** WHEN a trusted workspace opens, `TarotSkillsService` shall discover skills from `.agents/skills/` and `.claude/skills/` with `.tarot/skills/` precedence.
- **E01-REQ-08 — Multi-tool skill attribution:** WHEN skills load from `.tarot/`, `.agents/`, `.claude/`, `.codex/`, or powers, `SkillsTreeProvider` shall display brand-agnostic source badges.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** | External SDD detection, `.tarot/` precedence, and gated in-place editing/execution | E01-REQ-01, E01-REQ-02, E01-REQ-03, E01-REQ-04, E01-REQ-05 | INV-1, INV-2, INV-3 | OKR-1 |
| **S2** | Optional non-destructive migration of external SDD artifacts into `.tarot/` | E01-REQ-06 | INV-1, INV-2, INV-3 | OKR-1 |
| **S3** | Discover external Agent Skills from `.agents/skills/` and `.claude/skills/` | E01-REQ-07 | INV-1, INV-3 | OKR-1 |
| **S4** | Multi-tool skill discovery (`.codex/` + global) and source badges | E01-REQ-08 | INV-1, INV-3, INV-7 | OKR-1 |

## Done when

- `BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, and `Kiro` adapters detect and edit artifacts in place under `INV-1`–`INV-3` (`OKR-1` Passable/Good).
- Optional migration to `.tarot/` passes round-trip tests with zero data loss.
- Pure-logic unit tests pass under `node --test "extensions/tarot-core/out/test/**/*.test.js"` with zero `src/vs/` edits (`AD-1`, `AD-3`, `AD-4`, `AD-8`).

## Boundaries

- Non-goal: Forced migration to `.tarot/` or modifying unrelated non-SDD files in the repository.
- Touch point: `extensions/tarot-core/src/interop/` + `specs/` (`AD-4`).

## References

- parent — _bmad-output/initiative-tarot-ide-planned-capabilities/initiative-tarot-ide-planned-capabilities.md, section Capabilities
- prd — _bmad-output/prd-tarot-ide-planned-capabilities/prd-tarot-ide-planned-capabilities.md, section Epic map
- architecture — _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md, section AD-4
- design — _bmad-output/ux-system-tarot-ide/EXPERIENCE.md#key-flows
