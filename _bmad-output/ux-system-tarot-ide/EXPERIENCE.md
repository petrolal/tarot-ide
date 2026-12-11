---
title: "Tarot IDE — System Experience Specification"
status: final
updated: "2026-12-11"
sources:
  - "../prd-tarot-ide-planned-capabilities/prd-tarot-ide-planned-capabilities.md"
  - "../arch-spine-tarot-ide/arch-spine-tarot-ide.md"
  - "../../docs/PROJECT_CONTEXT.md"
---

# Tarot IDE — System Experience Specification (`EXPERIENCE.md`)

## Information Architecture

Tarot IDE uses an **Agent-First 3-Column Workbench** built on `Code - OSS 1.150.0`:

| Column / Surface | Primary Views & Contributions | Purpose |
| --- | --- | --- |
| **Activity Bar & Primary Side Bar** | `Tarot Hub`, `Workflows & Recipes`, `Agent Sessions / Crew` (17 TreeViews in `extension.ts`) | Browse specs, steering, hooks, skills, powers, MCP servers, recipes, and active sessions |
| **Main Editor Area** | `tarotSpecStepper`, `tarotReview` (inline Monaco diff overlay), `workflowRunEditor`, `visualConfigEditors`, `multiRunPanel` (`/compare`), `focusModeView` | Author specs, review per-hunk diffs, inspect DAG workflow runs, and compare multi-CLI outputs |
| **Secondary Side Bar** | `agentPanelView` (session tab bar, collapsible disclosures, `#` context composer, autonomy `Default / Spec / Plan`, `Autopilot` toggle, Model & Effort) | Primary conversational & task-execution cockpit |

**Planned IA Additions (`PRD E01`–`E02`):**
- **External SDD Mode (`E01`):** `Tarot Hub` and `tarotSpecStepper` detect external SDD frameworks (`BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, `Kiro`) and present in-place editing first, with a secondary *Migrate to `.tarot/`* action.
- **Local Observability (`E02`):** Local AI CLI & opted-in MCP telemetry surface inside `Tarot Hub` / `MCP` views (no external cloud dashboard).
- **Backlog (`E03`):** Opt-in Tarot Account sign-in/profile indicator in the Accounts menu (`[ASSUMPTION: Deferred — no deadline]`).

## Component Patterns

- **Composer & Context Pills:** Stackable `#` context providers (`#file`, `#spec`, `#steering`, `#gitDiff`, etc.) with inline `@`/`#` fuzzy autocomplete.
- **Collapsible Tool & Diff Disclosures:** Tool calls, shell command cards, and inline diff cards collapse by default during streaming and expand on click.
- **Custom Controls:** Use custom-styled dropdowns/toggles instead of native `<select>` elements; use `requestAnimationFrame` batching for streaming text.

## State Patterns

Every Tarot surface must explicitly handle these six global states:

| State | Expected UX Behavior |
| --- | --- |
| **Empty** | Show concise Arcana-themed guidance + 1 primary CTA (e.g., *Create Spec*, *Detect Local CLIs*, or *Run Recipe*) |
| **Loading / Streaming** | Show elapsed timer, context-usage ring, and active tool-call summary without blocking scroll or cancellation |
| **Error** | Display inline error banner with actionable recovery (e.g., *Fix N errors*, *Retry*, or *Check CLI Doctor*); never swallow errors silently |
| **Offline / Missing CLI** | Report missing `claude`/`codex`/`agy` binaries gracefully at startup without crashing; keep all local editor/SDD features usable (`INV-5`) |
| **Untrusted Workspace / Safe Mode** | Lock `.tarot/` and external SDD automation (`INV-1`), show clear trust banner, and require modal confirmation to exit Safe Mode |
| **Pending Write Review** | Route every agent file edit through `fileWriteReviewGate` (`INV-2`) with per-hunk `Accept` / `Reject` and checkpoint `/rewind` |

## Tone of Voice

- **UI Chrome (English):** Direct, calm, and technical — action-oriented verbs (*Accept file changes*, *Run task*, *Trust workspace*), zero hype or anthropomorphic chatter.
- **Errors & Safety Prompts:** State what was blocked, why (e.g., *Untrusted workspace* or *Policy deny*), and the exact safe action to resolve it.
- **Docs & Generated `.tarot/` Templates:** Engineering docs (`docs/`) and `.tarot/` agent templates in PT-BR; `README.md` and UI chrome in English.

## Accessibility Floor

- **Plain-Text Mode (`tarot.accessibility.plainTextMode`):** Provides screen-reader-friendly plain-text output via `accessibilityFormatter.ts`.
- **Keyboard Navigation:** `Alt+M`, `Alt+D`, `Alt+I`, `Alt+ArrowUp/Down` for Agent Panel navigation; `Ctrl+K` (Inline Quick Edit); `Ctrl+Shift+K` (Terminal AI).
- **Linux Orca Gate (`v1.0.0`):** `[ASSUMPTION: Maintain WCAG AA contrast across Dark and Light themes and verify ARIA landmarks/live regions with Orca on Linux before v1.0.0 Stable.]`

## Key Flows

- **Flow 1 — Spec-to-Diff Loop (Core):** Open/create spec in `.tarot/specs/<slug>/` &rarr; review requirements in `tarotSpecStepper` &rarr; run task via `tasks.md` CodeLens &rarr; inspect per-hunk changes in `tarotReview` &rarr; accept or `/rewind` checkpoint.
- **Flow 2 — External SDD In-Place Maintenance (`UJ-1` / `E01`):** Open trusted repo with existing external SDD (`BMAD`, `GitHub Spec Kit`, etc.) &rarr; Tarot Hub badges detected framework &rarr; edit & execute via Tarot workflows/crew in place &rarr; optionally trigger secondary migration to `.tarot/` with checkpoint safety.
- **Flow 3 — Local AI & MCP Observability (`UJ-2` / `E02`):** Run local CLIs and opted-in MCP servers &rarr; view local-only usage/error counts &rarr; toggle or purge local logs (`7–30 day` rolling / `50–100 MB` cap) without external network calls.
