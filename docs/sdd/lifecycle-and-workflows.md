# Lifecycle & Workflows

Tarot SDD organizes each feature or bugfix into a self-contained spec directory under `.tarot/specs/<slug>/`. Every spec follows a structured multi-phase lifecycle so requirements, technical design, and implementation tasks stay aligned.

## Spec Creation Workflows

Tarot supports four creation modes (`SpecCreationKind` in `extensions/tarot-core/src/specs/specService.ts`):

| Workflow | Entry Command / Setting | Phase Order | Best For |
| --- | --- | --- | --- |
| **Requirements-first** (`feature-requirements-first`) | `tarot.specs.create` (default when `tarot.specs.defaultWorkflow` is `requirements-first`) | `requirements.md` → `design.md` → `tasks.md` | New features where user behavior and acceptance criteria come first |
| **Design-first** (`feature-design-first`) | `tarot.specs.create` (when `workflowType` is `design-first`) | `design.md` → `requirements.md` → `tasks.md` | Architecture-driven or refactoring work where the technical design shapes requirements |
| **Bugfix** (`bugfix`) | `tarot.specs.create` | `bugfix.md` → `design.md` → `tasks.md` | Diagnosing defects with reproduction steps, root cause, and regression checks |
| **Quick Spec** (`quick-spec`) | `tarot.specs.quickSpec` | Compact spec flow | Small, well-bounded changes that still benefit from tracked tasks |

You can also seed a spec directly from an active agent conversation with **Generate Spec from Session** (`tarot.specs.generateFromSession`).

## Directory Layout (`.tarot/specs/<slug>/`)

Each spec lives in its own folder under `.tarot/specs/<slug>/`:

```text
.tarot/
  specs/
    user-authentication/
      .config.kiro          # Optional spec metadata (specId, specType, workflowType)
      .gitignore            # Automatically ignores .markdown-review-comments.json
      requirements.md       # Feature requirements (EARS) — or bugfix.md for bugfix specs
      design.md             # Architecture, components, interfaces, and test strategy
      tasks.md              # Actionable checklist with _Requirements:_ and _Depends:_
```

### `.config.kiro` Metadata

When present, `.config.kiro` stores JSON metadata controlling how Tarot renders phases and tracks the spec:

```json
{
  "specId": "auth-01",
  "specType": "feature",
  "workflowType": "requirements-first"
}
```

- **`specId`** (string, optional): Stable identifier for the spec.
- **`specType`** (`"feature"` | `"bugfix"`, optional): Determines whether Phase 1 is `requirements.md` or `bugfix.md`.
- **`workflowType`** (`"requirements-first"` | `"design-first"`, optional): Controls whether **Requirements** or **Design** appears as Step 1 in the [Spec Stepper](spec-stepper-ui.md).

## Workspace Trust & Safe Mode

Loading, watching, and executing specs under `.tarot/specs/` is gated by **Workspace Trust** (`vscode.workspace.isTrusted`) and **Tarot Safe Mode** (`isTarotSafeModeActive()`). Untrusted workspaces and Safe Mode sessions never execute spec tasks or load workspace spec content.
