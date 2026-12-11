# Tasks: Document Tarot SDD framework in Kiro-style Markdown docs

## 1. Documentation Structure & Core Guides

- [ ] 1.1 Create `docs/sdd/README.md` index with relative links to all topic pages
- [ ] 1.2 Document SDD overview and lifecycle (`requirements-first`, `design-first`, `bugfix`, `quick-spec`)
- [ ] 1.3 Document `.tarot/specs/<slug>/` layout and `.config.kiro` metadata (`specType`, `workflowType`)
- [ ] 1.4 Document EARS requirements notation with `feature` and `bugfix` examples

## 2. Execution, Verification & Interop Guides

- [ ] 2.1 Document `tasks.md` structure (checkboxes, optional `*`, `_Requirements:_`, `_Depends:_`, Git worktree wave execution)
- [ ] 2.2 Document verification and review gates (`**Property N:**`, `Markdown Review`, `Spec Drift Check`, `Evidence Summary`)
- [ ] 2.3 Document Spec Stepper UI phases and actions
- [ ] 2.4 Document external SDD coexistence (`BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, `Kiro`), `.tarot/` precedence, and migration

## 3. Verification

- [ ] 3.1 Cross-check every documented flag, path, and command against `docs/PROJECT_CONTEXT.md` and `extensions/tarot-core/src/specs/`
- [ ] 3.2 Verify all relative links in `docs/sdd/` and confirm `git diff --stat` touches only Markdown documentation files
