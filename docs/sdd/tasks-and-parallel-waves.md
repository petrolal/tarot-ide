# Tasks & Parallel Waves

`tasks.md` turns `requirements.md` (or `bugfix.md`) and `design.md` into an executable checklist. Tarot parses `tasks.md` (`extensions/tarot-core/src/specs/taskParser.ts`) to render editor CodeLens actions, compute dependency waves (`extensions/tarot-core/src/specs/taskGraph.ts`), and run tasks sequentially or in parallel Git worktrees.

## `tasks.md` Syntax

```markdown
# Implementation Plan

- [ ] 1.1 Create configuration schema and parser
  - _Requirements: 1.1, 1.2_

- [ ] 1.2* Add optional property-based test for config round-trip
  - **Property 1: Valid configs survive parse-serialize round-trip**
  - **Validates: Requirements 1.1**
  - _Depends: 1.1_

- [ ] 2.1 Wire sidebar tree provider to config service
  - _Requirements: 2.1_
  - _Depends: 1.1_
```

### Supported Annotations

- **Checkboxes:** `- [ ]` (pending) and `- [x]` (completed).
- **Numbering (`1.1`, `2.1`):** Leading number labels act as dependency keys for `_Depends:_`.
- **Optional marker (`*`):** A `*` immediately after the number label (e.g., `1.2*` or `1.2.*`) marks the task as optional. By default, optional tasks are excluded from `runAllTasks` waves and `SpecDriftCheck` mandatory counts.
- **`_Requirements: 1.1, 1.2_`:** Links the task back to requirement IDs for traceability and drift checks.
- **`_Depends: 1.1, 1.2_`:** Declares prerequisite task numbers that must finish before this task can start.
- **`**Property N: ...**` & `**Validates: Requirements x.y**`:** Opt-in Property-Based Testing (PBT) tags (see [Verification & Review](verification-and-review.md)).

## Dependency Waves & Parallel Execution

When you run **Run All Tasks** (`tarot.specs.runAllTasks`), `computeTaskWaves()` groups incomplete mandatory tasks into waves using topological ordering (Kahn's algorithm):

1. **Wave 1** contains all pending mandatory tasks whose `_Depends:_` references are already completed (or skipped optional tasks).
2. **Wave 2** contains tasks unlocked once Wave 1 finishes, and so on.
3. **Unsatisfiable / cyclic dependencies:** If a cycle or missing dependency prevents progress, remaining tasks are placed in a final wave marked `unsatisfiable` and executed sequentially.

When multiple tasks run in parallel within a wave, Tarot isolates edits in **Git worktrees** so concurrent tasks do not overwrite each other's working tree.

## Syncing Regenerated `tasks.md`

If you regenerate `tasks.md` after updating `requirements.md` or `design.md`, **Sync Spec Files** (`tarot.specs.syncFiles`, implemented in `specSync.ts`) merges the new task list while preserving existing `[x]` completion checkboxes for matching tasks.
