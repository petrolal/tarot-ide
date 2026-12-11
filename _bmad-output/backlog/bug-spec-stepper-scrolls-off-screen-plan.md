---
title: 'Spec workflow phase stepper scrolls off-screen instead of staying sticky'
type: bugfix
ticket: '1'
created: '2026-12-11'
status: built
baseline_revision: '0bff6b28b43e51abdc2da9d8ff03fe75a56b0956'
route: oneshot
route_source: auto
risk: low
review: quick
review_source: pinned
lenses_ran:
  - quick
review_loop_iteration: 0
context:
  - src/vs/workbench/contrib/tarotSpecStepper/browser/tarotSpecStepper.contribution.ts
  - src/vs/workbench/contrib/tarotSpecStepper/browser/tarotSpecStepper.css
  - docs/PROJECT_CONTEXT.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The spec workflow phase stepper overlay (`1 Requirements › 2 Design › 3 Task list` + `Analyze`/`Review`) moves off-screen when scrolling because its `top` style is updated by `onDomNodeTop` from a `ViewZone` anchored at `afterLineNumber: 0`.

**Approach:** Keep the 44px `ViewZone` spacer at `afterLineNumber: 0` so line 1 is never obscured at scroll top, remove `onDomNodeTop`, and pin `.tarot-spec-stepper` to `top: 0` in CSS with a subtle bottom border so it stays sticky at the top of the editor viewport while scrolling.

</frozen-after-approval>

## Implementation Notes

Chosen `oneshot` route: isolated ~5-line fix across `src/vs/workbench/contrib/tarotSpecStepper/browser/tarotSpecStepper.contribution.ts` (removed `onDomNodeTop` so the overlay stays pinned) and `src/vs/workbench/contrib/tarotSpecStepper/browser/tarotSpecStepper.css` (added `top: 0;` and `border-bottom`). Verified with `node build/next/index.ts transpile` and `pnpm run typecheck-client` (both exited 0).

## Plan Change Log

## Review Triage Log

## Verification

**Commands:**
- `node build/next/index.ts transpile` -- expected: clean transpile with 0 errors
- `pnpm run typecheck-client` -- expected: clean typecheck with 0 errors
