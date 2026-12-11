# Tarot Spec-Driven Development (SDD)

Tarot IDE includes a built-in Spec-Driven Development (SDD) framework that turns feature ideas and bug reports into structured Markdown specifications under `.tarot/specs/<slug>/`, breaks them into dependency-aware tasks, executes tasks sequentially or in parallel Git worktree waves, and verifies implementation against requirements before you open a pull request.

## Documentation Guide

| Guide | What It Covers |
| --- | --- |
| [Lifecycle & Workflows](lifecycle-and-workflows.md) | `requirements-first`, `design-first`, `bugfix`, and `quick-spec` workflows, `.tarot/specs/<slug>/` layout, and `.config.kiro` metadata |
| [EARS Requirements](ears-requirements.md) | Easy Approach to Requirements Syntax (EARS) patterns with `feature` and `bugfix` examples |
| [Tasks & Parallel Waves](tasks-and-parallel-waves.md) | `tasks.md` syntax, optional `*` tasks, `_Requirements:_`, `_Depends:_`, and Git worktree wave execution |
| [Verification & Review](verification-and-review.md) | Property-Based Testing (`**Property N:**`), Markdown Review, Spec Drift Check, and Evidence Summary |
| [Spec Stepper UI](spec-stepper-ui.md) | The sticky editor phase bar, phase switching, and inline `Analyze` / `Review` actions |
| [External SDD Interop](external-sdd-interop.md) | Read-only discovery, precedence, and migration for BMAD, GitHub Spec Kit, OpenSpec, Superpowers, and Kiro |

## Quickstart

1. **Create a spec:** Run `Tarot: Create Spec` (`tarot.specs.create`) or `Tarot: Quick Spec` (`tarot.specs.quickSpec`), or switch the Agent Panel mode to **Spec**.
2. **Author & refine phases:** Move through **Requirements** (or **Bugfix**) → **Design** → **Task list** using the [Spec Stepper](spec-stepper-ui.md) at the top of the editor.
3. **Run tasks:** Click a task's CodeLens (`Run Task` / `tarot.specs.runTask`) or run all dependency waves (`tarot.specs.runAllTasks`).
4. **Verify before PR:** Run **Spec Drift Check** (`tarot.specs.checkDrift`) and **Evidence Summary** (`tarot.specs.evidenceSummary`).

## Core Commands

| Command ID | Purpose |
| --- | --- |
| `tarot.specs.create` | Create a new feature or bugfix spec |
| `tarot.specs.quickSpec` | Create a lightweight quick spec |
| `tarot.specs.generateFromSession` | Generate a spec from the current agent session |
| `tarot.specs.openPhase` | Open a specific phase file (`requirements.md`, `bugfix.md`, `design.md`, `tasks.md`) |
| `tarot.specs.analyzeRequirements` | Analyze requirements completeness and clarity |
| `tarot.specs.runTask` / `tarot.specs.runTaskWith` | Execute a single task from `tasks.md` |
| `tarot.specs.runAllTasks` | Execute all pending mandatory tasks in dependency waves |
| `tarot.specs.viewTaskChanges` | Inspect changes produced by a task |
| `tarot.specs.syncFiles` | Sync and merge regenerated `tasks.md` while preserving progress |
| `tarot.specs.checkDrift` | Compare code and tasks against `requirements.md` and `design.md` |
| `tarot.specs.evidenceSummary` | Generate a PR-readiness evidence report |
| `tarot.sdd.migrateExternalToTarot` | Migrate external SDD artifacts into `.tarot/specs/` |
