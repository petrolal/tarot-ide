---
id: 1
type: story
title: "Detect and execute external SDD frameworks in place"
parent: epic-external-sdd-coexistence
covers: [E01-REQ-01, E01-REQ-02, E01-REQ-03, E01-REQ-04, E01-REQ-05]
okrs: [OKR-1]
invariants: [INV-1, INV-2, INV-3]
context: [_bmad-output/ux-system-tarot-ide/DESIGN.md, _bmad-output/ux-system-tarot-ide/EXPERIENCE.md, _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md, extensions/tarot-core/src/interop/workspaceMigration.ts, extensions/tarot-core/src/specs/specService.ts]
after: []
refined: true
hitl: false
risk: medium
---

# Detect and execute external SDD frameworks in place

## Description

Developers opening a trusted repo using BMAD, GitHub Spec Kit, OpenSpec, Superpowers, or Kiro see the detected framework and edit or run specs in place with `.tarot/` precedence and write-review gates.

## Requirements

- **E01-REQ-01 — External SDD detection:** WHEN a trusted workspace opens, `SddWorkspaceAdapter` shall detect `.tarot/`, `BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, and `Kiro` layouts.
- **E01-REQ-02 — Precedence resolution:** WHEN `.tarot/` and an external SDD framework coexist, `SddWorkspaceAdapter` shall give precedence to `.tarot/`.
- **E01-REQ-03 — In-place SDD maintenance:** WHEN a user edits or executes an external SDD artifact, Tarot workflows and crew shall operate in place without requiring migration.
- **E01-REQ-04 — Gated agent writes:** IF an agent initiates a write to an external SDD artifact, THEN `fileWriteReviewGate` shall require approval and record a checkpoint.
- **E01-REQ-05 — Untrusted workspace protection:** IF Workspace Trust is missing or Safe Mode is active, THEN `SddWorkspaceAdapter` shall block all external SDD writes.

## Verification

- **Input:** Fixture workspaces for `.tarot/`, `BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, and `Kiro` (trusted, untrusted, and coexisting `.tarot/` + external).
- **Expected:** `node --test "extensions/tarot-core/out/test/**/*.test.js"` passes pure-logic detection, precedence, and trust-gate assertions; `fileWriteReviewGate` intercepts agent writes; `git diff src/vs/` remains empty (`AD-1`, `AD-3`, `AD-4`, `INV-1`–`INV-3`).

## References

- parent — _bmad-output/initiative-tarot-ide-planned-capabilities/tickets/epic-external-sdd-coexistence/epic-external-sdd-coexistence.md
- design — _bmad-output/ux-system-tarot-ide/DESIGN.md
- design — _bmad-output/ux-system-tarot-ide/EXPERIENCE.md#key-flows
- architecture — _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md (AD-4)
