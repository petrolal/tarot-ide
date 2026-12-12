# Proposal: Spec workflow phase stepper sticky positioning

## Why

When a user opens a multi-screen spec document (`.tarot/specs/<slug>/requirements.md`, `bugfix.md`, `design.md`, or `tasks.md`) and scrolls down, the top workflow stepper bar (`1 Requirements > 2 Design > 3 Task list` with `Analyze` and `Review`) scrolls out of view because its `top` style is updated by `onDomNodeTop` from a `ViewZone` anchored at `afterLineNumber: 0`.

## What Changes

- Keep the 44px `ViewZone` spacer at `afterLineNumber: 0` so line 1 is never obscured at scroll top (`BUG-02`).
- Remove `onDomNodeTop` from `TarotSpecStepperContribution` so the overlay widget stays pinned at the top of the editor viewport while scrolling (`BUG-01`).
- Pin `.tarot-spec-stepper` to `top: 0` in CSS with a subtle bottom border, while keeping non-spec files unaffected (`BUG-03`).

## Capabilities

### New Capabilities
<!-- None (UI bugfix) -->

### Modified Capabilities
<!-- None (UI bugfix; skip_specs: true in .openspec.yaml) -->

## Impact

- `src/vs/workbench/contrib/tarotSpecStepper/browser/tarotSpecStepper.contribution.ts`
- `src/vs/workbench/contrib/tarotSpecStepper/browser/tarotSpecStepper.css`
- Verification: `node build/next/index.ts transpile` and `pnpm run typecheck-client`
