# Proposal: Document Tarot SDD framework in Kiro-style Markdown docs

## Why

Developers need structured, Kiro-style Markdown documentation under `docs/sdd/` explaining how the Tarot Spec-Driven Development (SDD) framework works end to end, from spec creation to task execution and verification.

## What Changes

- Publish a multi-file English Markdown documentation tree under `docs/sdd/` (`README.md` index + focused topic pages).
- Document `requirements-first`, `design-first`, `bugfix`, and `quick-spec` workflows (`REQ-01`).
- Document `.tarot/specs/<slug>/` files and `.config.kiro` metadata (`specType`, `workflowType`) (`REQ-02`).
- Document Tarot EARS requirements notation with concrete `feature` and `bugfix` examples (`REQ-03`).
- Document `tasks.md` checkboxes, optional `*`, `_Requirements:_`, `_Depends:_`, and Git worktree parallel waves (`REQ-04`).
- Document verification and review gates: Property-Based Testing (`**Property N:**`), `Markdown Review`, `Spec Drift Check`, and `Evidence Summary` (`REQ-05`).
- Document Spec Stepper phases and actions (`REQ-06`) and external SDD coexistence (`BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, `Kiro`) with read-only discovery, `.tarot/` precedence, and migration (`REQ-07`).
- Omit any SDD behavior not verified in the codebase (`REQ-08`) and preserve brand neutrality.

## Capabilities

### New Capabilities
<!-- None (documentation-only scope) -->

### Modified Capabilities
<!-- None (documentation-only scope; skip_specs: true in .openspec.yaml) -->

## Impact

- `docs/sdd/README.md` and topic pages under `docs/sdd/`
- Cross-checked against `docs/PROJECT_CONTEXT.md`, `extensions/tarot-core/src/specs/`, `extensions/tarot-core/src/interop/sddAdapter.ts`, and `src/vs/workbench/contrib/tarotSpecStepper/browser/tarotSpecStepper.contribution.ts`
