---
title: 'Migrate external SDD artifacts into .tarot/'
type: feature
ticket: 2
created: '2026-12-11'
status: built
baseline_revision: 'cc9e327166acfaf53a62047d4a39bcb2e87ae9c7'
route: full
route_source: auto
risk: low
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context:
  - _bmad-output/ux-system-tarot-ide/DESIGN.md
  - _bmad-output/ux-system-tarot-ide/EXPERIENCE.md
  - _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md
  - extensions/tarot-core/src/interop/workspaceMigration.ts
  - extensions/tarot-core/src/interop/sddAdapter.ts
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Traces:** E01-REQ-06, INV-1, INV-2, INV-3, OKR-1

**Problem:** `importExternalWorkspaceToTarot` in `workspaceMigration.ts` only migrates `.kiro/`-shaped folders and does not support `BMAD`, `GitHub Spec Kit`, `OpenSpec`, or `Superpowers` artifacts detected by `SddWorkspaceAdapter`.

**Approach:** Add `migrateExternalSddToTarot()` in `extensions/tarot-core/src/interop/workspaceMigration.ts` powered by `SddWorkspaceAdapter` to convert external SDD artifacts non-destructively into `.tarot/specs/`, register a Tarot command to invoke it under Workspace Trust / Safe Mode, and verify round-trip migration with `node --test`.

## Boundaries & Constraints

**Always:**
- INV-1 (`RULE-3`): Block migration when `trusted === false` or `isTarotSafeModeActive()` is true.
- INV-2 (`RULE-5`): Never overwrite existing `.tarot/` files unless `overwrite: true`, and never delete original external SDD files.
- INV-3 (`RULE-9`): Keep migration strictly opt-in and secondary to in-place maintenance.
- `AD-1`, `AD-3`, `AD-8`: Keep `workspaceMigration.ts` free of `vscode` imports and make zero `src/vs/` edits.

**Never:**
- Never delete or mutate source external SDD files during migration.
- Never expose third-party proprietary IDE names in production `package.json` / `package.nls.json` (`RULE-6`).
- Never follow symlinks escaping the workspace root (`pathGuard`).

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| E01-REQ-06 | Non-destructive SDD migration | Trusted workspace with `bmad`, `github-spec-kit`, `openspec`, `superpowers`, or `kiro` artifacts | Copies/normalizes artifacts into `.tarot/specs/<slug>/`, preserves original files, returns `WorkspaceMigrationReport` | Missing/empty external SDD returns empty `importedFiles` with warning |
| E01-REQ-06 | Skip existing `.tarot/` files | Existing `.tarot/specs/<slug>/` file with `overwrite: false` | Skips target file, records path in `skippedExisting`, leaves existing `.tarot/` content intact | No error thrown |
| INV-1 | Untrusted or Safe Mode | `trusted === false` or `isTarotSafeModeActive() === true` | Blocks migration, writes `0` files, records blocked warning in report | Returns non-throwing report with `importedFiles: []` |

</frozen-after-approval>

## Code Map

- `extensions/tarot-core/src/interop/workspaceMigration.ts` -- Add `migrateExternalSddToTarot(workspaceRoot, options?)` reusing `SddWorkspaceAdapter.discover()` and `isPathInsideRoot` / `fs.realpath`.
- `extensions/tarot-core/src/commands/specCommands.ts` -- Register `tarot.sdd.migrateExternalToTarot` command guarded by `vscode.workspace.isTrusted` and `isTarotSafeModeActive()`.
- `extensions/tarot-core/package.json` & `extensions/tarot-core/package.nls.json` -- Declare brand-agnostic command title for `tarot.sdd.migrateExternalToTarot`.
- `extensions/tarot-core/src/test/workspaceMigration.test.ts` -- Add round-trip migration tests covering all 5 external SDD frameworks, `skippedExisting`, and untrusted/Safe Mode blocking.

## Tasks & Acceptance

**Execution:**
- [x] `extensions/tarot-core/src/interop/workspaceMigration.ts` -- Implement `migrateExternalSddToTarot()` using `SddWorkspaceAdapter.discover()`, `isTarotSafeModeActive()`, `isPathInsideRoot`, and non-destructive `.tarot/specs/` mapping -- Satisfies `E01-REQ-06`, `INV-1`–`INV-3`, `OKR-1`.
- [x] `extensions/tarot-core/src/commands/specCommands.ts` -- Wire `tarot.sdd.migrateExternalToTarot` command with trust/Safe Mode gate and summary notification -- Exposes secondary migration action (`E01-REQ-06`).
- [x] `extensions/tarot-core/package.json` & `extensions/tarot-core/package.nls.json` -- Register `tarot.sdd.migrateExternalToTarot` command entry and l10n key without proprietary names (`RULE-6`).
- [x] `extensions/tarot-core/src/test/workspaceMigration.test.ts` -- Add `node --test` cases for all I/O Matrix scenarios -- Proves `E01-REQ-06`, `INV-1`–`INV-3`, and `OKR-1`.

**Acceptance Criteria:**
- E01-REQ-06: WHEN a user invokes migration from an external SDD framework, `workspaceMigration` shall convert artifacts into `.tarot/` without data loss.

## Implementation Notes

## Plan Change Log

## Review Triage Log

### Pass 1 (Quick) — `high`: 1, `medium`: 1, `low`: 1, `false`: 0, `maybe-false`: 0
| Finding | Verdict | Route | Evidence |
|---|---|---|---|
| `createSafeTarotWriter` only checks parent dir realpath, not `targetPath` symlink (`workspaceMigration.ts`) | `high` | `patch` | A symlink or dangling symlink at `targetPath` pointing outside `rootReal` passes `fs.realpath(dirname)` and `fs.writeFile` follows it. |
| `migrateExternalSddToTarot` does not guard intra-run slug collisions across frameworks (`workspaceMigration.ts`) | `medium` | `patch` | Lower-precedence framework can overwrite higher-precedence framework's just-migrated file when `overwrite: true` or misreport `skippedExisting`. |
| `docs/PROJECT_CONTEXT.md` not updated for `sddAdapter.ts` / `migrateExternalSddToTarot` | `low` | `patch` | `AGENTS.md` Policy requires updating `docs/PROJECT_CONTEXT.md` in the same delivery. |

## Design Notes

Reuse `SddWorkspaceAdapter.discover()` from Story `1.1` so `workspaceMigration.ts` shares the exact same framework descriptors (`AD-8`) without duplicating directory scanning. For `.kiro`, delegate or share `importExternalWorkspaceToTarot` logic cleanly; for `bmad`, `github-spec-kit`, `openspec`, and `superpowers`, map each `SddArtifactEntry` to `.tarot/specs/<normalized-slug>/` preserving relative filenames (`tasks.md`, `requirements.md`, `design.md`, `spec.md`, etc.).

## Verification

**Commands:**
- `pnpm exec gulp compile-extension:tarot-core && node extensions/tarot-core/esbuild.mts` -- expected: exits 0.
- `node --test "extensions/tarot-core/out/test/**/*.test.js"` -- expected: all unit tests pass including `workspaceMigration.test.js` and `sddAdapter.test.js`.
- `! rg -n -i "kiro" extensions/tarot-core/package.json extensions/tarot-core/package.nls.json extensions/tarot-core/media/ extensions/tarot-core/src/agents/agentCatalog.ts` -- expected: 0 matches.
- `git diff --name-only src/vs/` -- expected: empty.
