# Spec Stepper UI

When you open a spec document (`requirements.md`, `bugfix.md`, `design.md`, or `tasks.md`) inside `.tarot/specs/<slug>/` in a trusted workspace, Tarot renders the **Spec Stepper** bar (`src/vs/workbench/contrib/tarotSpecStepper/browser/tarotSpecStepper.contribution.ts`) at the top of the editor.

## Phase Bar & Ordering

The stepper displays the spec slug, numbered phase pills, and quick action buttons:

- **Feature (`requirements-first`):** `1 Requirements › 2 Design › 3 Task list`
- **Feature (`design-first`):** `1 Design › 2 Requirements › 3 Task list`
- **Bugfix:** `1 Bugfix › 2 Design › 3 Task list`

Clicking any phase pill executes `tarot.specs.openPhase` to switch directly to that phase file in the same spec folder.

## Contextual Actions

Depending on which spec file is active, the stepper exposes inline action buttons:

| Active File | Available Actions | Command Triggered |
| --- | --- | --- |
| `requirements.md` / `bugfix.md` | **Analyze**, **Review** | `tarot.specs.analyzeRequirements`, `tarot.specs.markdownReview.add` |
| `design.md` | **Review** | `tarot.specs.markdownReview.add` |
| `tasks.md` | Phase navigation pills | `tarot.specs.openPhase` |

## Visibility Rules

- **Workspace Trust:** If the workspace is untrusted, the stepper tears down and stays hidden.
- **Non-spec files:** Files outside `/.tarot/specs/` or with names other than `requirements.md`, `bugfix.md`, `design.md`, or `tasks.md` do not display the stepper.
