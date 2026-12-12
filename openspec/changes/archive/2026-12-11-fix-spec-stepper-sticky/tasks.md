# Tasks: Spec workflow phase stepper sticky positioning

## 1. Sticky Stepper Fix

- [x] 1.1 Remove `onDomNodeTop` in `src/vs/workbench/contrib/tarotSpecStepper/browser/tarotSpecStepper.contribution.ts` while keeping the 44px `ViewZone` spacer at `afterLineNumber: 0`
- [x] 1.2 Pin `.tarot-spec-stepper` to `top: 0` with a subtle bottom border in `src/vs/workbench/contrib/tarotSpecStepper/browser/tarotSpecStepper.css`

## 2. Verification

- [x] 2.1 Verify `node build/next/index.ts transpile` exits 0
- [x] 2.2 Verify `pnpm run typecheck-client` exits 0
- [x] 2.3 Confirm non-spec files remain unaffected and archive change after final review
