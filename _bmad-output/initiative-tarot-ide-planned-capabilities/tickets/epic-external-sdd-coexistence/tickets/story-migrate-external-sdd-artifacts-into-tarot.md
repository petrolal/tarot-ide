---
id: 2
type: story
title: "Migrate external SDD artifacts into .tarot/"
parent: epic-external-sdd-coexistence
covers: [E01-REQ-06]
okrs: [OKR-1]
invariants: [INV-1, INV-2, INV-3]
context: [_bmad-output/ux-system-tarot-ide/DESIGN.md, _bmad-output/ux-system-tarot-ide/EXPERIENCE.md, _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md, extensions/tarot-core/src/interop/workspaceMigration.ts]
after: [1]
refined: true
hitl: false
risk: low
---

# Migrate external SDD artifacts into .tarot/

## Description

Developers optionally migrate an external SDD framework's specs and artifacts into `.tarot/` through a non-destructive command without losing existing content.

## Requirements

- **E01-REQ-06 (OKR-1) — Secondary `.tarot/` migration:** WHEN a user invokes migration from an external SDD framework, `workspaceMigration` shall convert artifacts into `.tarot/` without data loss.

## Verification

- **Input:** Trusted and untrusted fixture workspaces for `BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, and `Kiro`.
- **Expected:** `node --test "extensions/tarot-core/out/test/**/*.test.js"` confirms non-destructive conversion into `.tarot/` specs with zero data loss, original external files preserved unless explicitly removed, and untrusted workspaces blocked (`INV-1`–`INV-3`, `OKR-1`).

## References

- parent — _bmad-output/initiative-tarot-ide-planned-capabilities/tickets/epic-external-sdd-coexistence/epic-external-sdd-coexistence.md
- design — _bmad-output/ux-system-tarot-ide/DESIGN.md
- design — _bmad-output/ux-system-tarot-ide/EXPERIENCE.md#key-flows
- architecture — _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md (AD-4)
