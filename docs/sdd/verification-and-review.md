# Verification & Review Gates

Tarot SDD includes four built-in verification and review mechanisms to catch mismatches between specifications, design, and code before a pull request is opened.

## 1. Property-Based Testing (PBT)

Property-Based Testing is **opt-in per task** (`extensions/tarot-core/src/specs/pbtService.ts`). Only tasks in `tasks.md` annotated with `**Property N: ...**` (and optionally `**Validates: Requirements x.y**`) receive PBT instructions during task execution:

- **Stack detection:** Tarot inspects the workspace root to pick the appropriate PBT library (`fast-check` for TypeScript/Node via `package.json`, `Hypothesis` for Python via `pyproject.toml` / `setup.py` / `requirements.txt` / `Pipfile`, or an appropriate project library otherwise).
- **Counter-examples:** When a property fails, `parsePbtCounterExample()` extracts `Counter-example:` and `Error:` lines from the agent transcript so you can inspect the minimal failing input.

## 2. Inline Markdown Review

You can queue inline review comments directly on `requirements.md`, `bugfix.md`, or `design.md` (`extensions/tarot-core/src/specs/markdownReview.ts`):

- **Queue a comment:** Click **Review** in the [Spec Stepper](spec-stepper-ui.md) or run `tarot.specs.markdownReview.add`.
- **Sidecar storage:** Queued comments are stored in `.markdown-review-comments.json` inside the spec directory, and Tarot automatically adds that sidecar to `<specDir>/.gitignore`.
- **Send batch / clear:** Run `tarot.specs.markdownReview.send` to send all queued comments as a single structured batch prompt to the active agent, or `tarot.specs.markdownReview.clear` to discard them.

## 3. Spec Drift Check

Run **Check Spec Drift** (`tarot.specs.checkDrift`, implemented in `extensions/tarot-core/src/specs/specDriftCheck.ts`) to audit alignment across the spec folder:

- Extracts requirement IDs from `requirements.md` / `bugfix.md` and maps each against `_Requirements:_` references and completion state in `tasks.md` (`covered`, `pending-task`, or `unmapped`).
- Verifies whether file paths referenced in `design.md` exist in the workspace.
- Computes an `adherenceScore` and classifies overall drift as `aligned`, `minor-drift`, or `major-drift`.

## 4. Evidence Summary

Run **Generate Evidence Summary** (`tarot.specs.evidenceSummary`, implemented in `extensions/tarot-core/src/specs/evidenceSummary.ts`) to produce a Markdown PR-readiness report combining:

- Task wave outcomes (`tasksSucceeded`, `tasksFailed`, `tasksSkipped`).
- Command execution results (`test`, `lint`, `build`) with bounded output excerpts.
- Changed files and line counts.
- `SpecDriftReport` status and score.
- Optional PR Review Agent findings (`high` / `medium` / `low`), yielding a `readyForPr` boolean and explicit `blockers` list.
