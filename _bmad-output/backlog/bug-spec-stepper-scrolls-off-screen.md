---
id: 1
type: bug
title: "Spec workflow phase stepper scrolls off-screen instead of staying sticky"
parent: none
covers: []
invariants: []
context:
  - src/vs/workbench/contrib/tarotSpecStepper/browser/tarotSpecStepper.contribution.ts
  - src/vs/workbench/contrib/tarotSpecStepper/browser/tarotSpecStepper.css
  - docs/PROJECT_CONTEXT.md
after: []
assignee: ""
refined: true
hitl: false
risk: low
severity: P2
---

# Spec workflow phase stepper scrolls off-screen instead of staying sticky

## Description

When a user opens a spec document (`.tarot/specs/<slug>/requirements.md`, `bugfix.md`, `design.md`, or `tasks.md`) and scrolls down, the top workflow stepper bar (`1 Requirements › 2 Design › 3 Task list` with `Analyze` and `Review`) scrolls out of view. The stepper should remain pinned at the top of the editor viewport regardless of scroll position so users can switch spec phases or trigger actions from anywhere in the file.

## Reproduction

1. Open a multi-screen spec file under `.tarot/specs/` (e.g., `.tarot/specs/ccdf-project-structure/requirements.md`).
2. Observe the spec stepper bar visible above line 1.
3. Scroll down the file.
4. **Actual:** The stepper bar scrolls off the top of the editor viewport and disappears until scrolling back to the top.
5. **Expected:** The stepper bar remains pinned/sticky at the top of the editor viewport while scrolling, without obscuring line 1 when at the top.

## Cause Hypothesis

The spec stepper overlay widget's vertical position is bound to a view zone anchored at `afterLineNumber: 0`, so its `top` offset moves negative as the editor scrolls down rather than remaining pinned to the top of the editor viewport.

## Acceptance Criteria

- **BUG-01 — Sticky positioning:** WHILE a user scrolls a spec document, the spec stepper bar shall remain visible at the top of the editor viewport.
- **BUG-02 — Top-of-file clearance:** WHEN the editor is scrolled to the top of a spec document, the spec stepper bar shall not overlap line 1.
- **BUG-03 — Non-spec files unaffected:** WHEN a user opens a non-spec file, the spec stepper bar shall remain hidden.
- **BUG-04 — Verification:** WHEN the spec stepper changes are built and checked, typechecking and verification tests shall pass.

## References

- parent — none
- code — src/vs/workbench/contrib/tarotSpecStepper/browser/tarotSpecStepper.contribution.ts, TarotSpecStepperContribution
