---
id: 3
type: story
title: "Discover external Agent Skills in .agents/skills/ and .claude/skills/"
parent: epic-external-sdd-coexistence
covers: [E01-REQ-07]
okrs: [OKR-1]
invariants: [INV-1, INV-3]
context: [extensions/tarot-core/src/skills/skillsService.ts, extensions/tarot-core/src/views/skillsAndAgentsView.ts]
after: [1]
refined: true
hitl: false
risk: low
---

# Discover external Agent Skills in .agents/skills/ and .claude/skills/

## Description

Developers opening a trusted repo with `.agents/skills/` or `.claude/skills/` see and invoke those skills in **Skills & Agents** while `.tarot/skills/` keeps precedence.

## Requirements

- **E01-REQ-07 — External skill discovery:** WHEN a trusted workspace opens, `TarotSkillsService` shall discover skills from `.agents/skills/` and `.claude/skills/` with `.tarot/skills/` precedence.

## Verification

- **Input:** Trusted and untrusted fixture workspaces with `.agents/skills/`, `.claude/skills/`, and `.tarot/skills/`.
- **Expected:** `node --test "extensions/tarot-core/out/test/**/*.test.js"` confirms `.agents/skills/` and `.claude/skills/` discovery in trusted workspaces, `.tarot/skills/` precedence on duplicate IDs, and blocking when untrusted or in Safe Mode (`INV-1`, `INV-3`, `OKR-1`).

## References

- parent — _bmad-output/initiative-tarot-ide-planned-capabilities/tickets/epic-external-sdd-coexistence/epic-external-sdd-coexistence.md
- design — _bmad-output/ux-system-tarot-ide/DESIGN.md
- design — _bmad-output/ux-system-tarot-ide/EXPERIENCE.md#information-architecture
- architecture — _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md (AD-1, AD-3)
