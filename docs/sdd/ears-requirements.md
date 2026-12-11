# EARS Requirements Notation

Tarot uses **EARS (Easy Approach to Requirements Syntax)** in `requirements.md` and `bugfix.md` so every requirement is unambiguous, testable, and traceable to tasks and verification checks.

## Standard EARS Patterns

| Pattern | Template | When to Use |
| --- | --- | --- |
| **Ubiquitous** | `The <system> shall <response>.` | Properties that always hold |
| **Event-driven** | `WHEN <trigger>, the <system> shall <response>.` | User actions, commands, or system events |
| **State-driven** | `WHILE <state>, the <system> shall <response>.` | Behavior active during a mode or condition |
| **Unwanted behavior** | `IF <condition>, THEN the <system> shall <response>.` | Error handling, validation, and fail-closed guards |
| **Optional feature** | `WHERE <feature/config>, the <system> shall <response>.` | Config-gated or optional capabilities |

## Supported Requirement IDs

`SpecDriftCheck` (`extensions/tarot-core/src/specs/specDriftCheck.ts`) extracts requirement IDs from `requirements.md` and `bugfix.md` using numbered EARS items (`1.1`, `2.3`), `REQ-N`, `RN`, or `### Requirement N` headings.

## Feature Example (`requirements.md`)

```markdown
# Requirements: Session Export

### Requirement 1: Export Active Session

1.1 WHEN a user invokes the export command, the extension shall write a `.zip` archive to the chosen path.
1.2 IF the workspace is untrusted, THEN the extension shall block the export and display a trust warning.
1.3 WHILE an export is in progress, the UI shall disable duplicate export triggers.
```

## Bugfix Example (`bugfix.md`)

A `bugfix.md` file captures reproduction, expected vs. actual behavior, and regression criteria using the same EARS structure:

```markdown
# Bugfix: Sticky Spec Stepper

## Reproduction

1. Open a multi-screen file under `.tarot/specs/<slug>/`.
2. Scroll down past line 1.
3. Actual: the stepper scrolls out of view. Expected: the stepper stays pinned at the top.

## Acceptance Criteria

1.1 WHILE a user scrolls a spec document, the spec stepper shall remain pinned at the top of the editor viewport.
1.2 WHEN the editor is scrolled to line 1, the spec stepper shall not overlap line 1.
1.3 WHEN a user opens a non-spec file, the spec stepper shall remain hidden.
```
