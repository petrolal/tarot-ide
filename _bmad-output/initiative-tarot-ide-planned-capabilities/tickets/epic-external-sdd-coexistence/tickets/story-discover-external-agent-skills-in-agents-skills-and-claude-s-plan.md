---
title: 'Discover external Agent Skills in .agents/skills/ and .claude/skills/'
type: feature
ticket: 3
created: '2026-12-11'
status: built
baseline_revision: 'aed4d3f68a3d2c0e306f57a8dacc1f1bf20032cb'
route: oneshot
route_source: auto
risk: low
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context:
  - extensions/tarot-core/src/skills/skillsService.ts
  - extensions/tarot-core/src/views/skillsAndAgentsView.ts
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Traces:** E01-REQ-07, INV-1, INV-3, OKR-1

**Problem:** `TarotSkillsService` and `SkillsTreeProvider` only scan `.tarot/skills/` and `.kiro/skills/`, leaving `.agents/skills/` and `.claude/skills/` invisible in the Skills & Agents view.

**Approach:** Scan `.claude/skills/` and `.agents/skills/` in `TarotSkillsService.discover()` when `trusted === true` (with `.tarot/skills/` precedence) and add their `SKILL.md` watch globs to `SkillsTreeProvider`.

</frozen-after-approval>

## Implementation Notes

Chose `oneshot` route: ~50 lines across `skillsService.ts`, `skillsAndAgentsView.ts`, and `skillsService.test.ts`.

## Plan Change Log

## Review Triage Log

- `medium` (`patch`): `TarotSkillsService.discover()` defaulted `includeExternal` to `true` instead of `isKiroInteropEnabled()` — fixed to `options?.includeExternal ?? isKiroInteropEnabled()`.
- `low` (`patch`): `docs/PROJECT_CONTEXT.md` §3 (`Skills & Powers`) omitted `.agents/skills/` and `.claude/skills/` — updated in same delivery.

## Verification

**Commands:**
- `pnpm exec gulp compile-extension:tarot-core && node extensions/tarot-core/esbuild.mts` -- expected: exits 0.
- `node --test "extensions/tarot-core/out/test/skillsService.test.js"` -- expected: all tests pass.
- `git diff --name-only src/vs/` -- expected: empty.
