---
id: 4
type: story
title: "Add multi-tool skill discovery and source badges"
parent: epic-external-sdd-coexistence
covers: [E01-REQ-08]
okrs: [OKR-1]
invariants: [INV-1, INV-3, INV-7]
context: [_bmad-output/ux-system-tarot-ide/DESIGN.md, _bmad-output/ux-system-tarot-ide/EXPERIENCE.md, extensions/tarot-core/src/skills/skillsService.ts, extensions/tarot-core/src/views/skillsAndAgentsView.ts]
after: [3]
refined: true
hitl: false
risk: low
---

# Add multi-tool skill discovery and source badges

## Description

Developers see skills from workspace and global `.tarot`, `.agents`, `.claude`, `.codex`, external, and power directories with `/<id> · <source>` badges and rich `MarkdownString` tooltips.

## Requirements

- **E01-REQ-08 — Multi-tool skill attribution:** WHEN skills load from `.tarot/`, `.agents/`, `.claude/`, `.codex/`, or powers, `SkillsTreeProvider` shall display brand-agnostic source badges.

## Verification

- **Input:** Trusted and untrusted workspaces plus mocked global home dirs containing `.tarot/skills/`, `.agents/skills/`, `.claude/skills/`, `.codex/skills/`, `.kiro/skills/`, and symlinks escaping root.
- **Expected:** `node --test "extensions/tarot-core/out/test/skillsService.test.js"` passes global/workspace precedence (`global external < global .tarot < powers < workspace external < workspace .tarot`), `SkillSource` attribution, `shadowedSources` tracking, and `pathGuard` symlink confinement; `SkillsTreeProvider` renders `/${id} · ${source}` descriptions and `MarkdownString` tooltips (`INV-1`, `INV-3`, `INV-7`).

## References

- parent — _bmad-output/initiative-tarot-ide-planned-capabilities/tickets/epic-external-sdd-coexistence/epic-external-sdd-coexistence.md
- design — _bmad-output/ux-system-tarot-ide/DESIGN.md
- design — _bmad-output/ux-system-tarot-ide/EXPERIENCE.md#information-architecture
- architecture — _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md (AD-3, AD-7)
