---
title: 'Add multi-tool skill discovery and source badges'
type: feature
ticket: 4
created: '2026-12-11'
status: done
baseline_revision: '6ebc0fcf9ea0978e58497f1392608c8e7efd6dcf'
route: oneshot
route_source: auto
risk: low
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context:
  - _bmad-output/ux-system-tarot-ide/DESIGN.md
  - _bmad-output/ux-system-tarot-ide/EXPERIENCE.md
  - extensions/tarot-core/src/skills/skillsService.ts
  - extensions/tarot-core/src/views/skillsAndAgentsView.ts
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Traces:** E01-REQ-08, INV-1, INV-3, INV-7, OKR-1

**Problem:** `TarotSkillsService` does not scan `.codex/skills/` or global `~/.agents/`, `~/.claude/`, `~/.codex/` directories, lacks symlink confinement in `readSkillsDir()`, and `SkillsTreeProvider` does not show source badges or rich tooltips.

**Approach:** Add `SkillSource` attribution, global/workspace external skill discovery (`global external < global .tarot < powers < workspace external < workspace .tarot`), `pathGuard` symlink confinement in `readSkillsDir()`, and `/${id} · <source>` badges + `MarkdownString` tooltips in `SkillsTreeProvider`.

</frozen-after-approval>

## Implementation Notes

Chose `oneshot` route: ~90 lines across `skillsService.ts`, `skillsAndAgentsView.ts`, and `skillsService.test.ts`.

## Plan Change Log

## Review Triage Log

## Verification

**Commands:**
- `pnpm exec gulp compile-extension:tarot-core && node extensions/tarot-core/esbuild.mts` -- expected: exits 0.
- `node --test "extensions/tarot-core/out/test/skillsService.test.js"` -- expected: all tests pass.
- `! rg -n -i "kiro" extensions/tarot-core/package.json extensions/tarot-core/package.nls.json extensions/tarot-core/media/ extensions/tarot-core/src/agents/agentCatalog.ts` -- expected: 0 matches.
- `git diff --name-only src/vs/` -- expected: empty.
