---
title: "Tarot IDE — System UX Design"
template: ux-system
label: "System UX Design"
version: 1.0.0
category: ux-product
status: final
created: "2026-12-11"
updated: "2026-12-11"
sources:
  - "../prd-tarot-ide-planned-capabilities/prd-tarot-ide-planned-capabilities.md"
  - "../arch-spine-tarot-ide/arch-spine-tarot-ide.md"
  - "../../docs/PROJECT_CONTEXT.md"
  - "../../.github/instructions/tarot-ide.instructions.md"
companions:
  - DESIGN.md
  - EXPERIENCE.md
---

# Tarot IDE — System UX Design

## Table of Contents

- [Design brief and foundation](#design-brief-and-foundation) — Scope, companions, and inheritance
- [Visual identity and tokens](#visual-identity-and-tokens) — Summary of `DESIGN.md`
- [Information architecture](#information-architecture) — Summary of `EXPERIENCE.md#information-architecture`
- [Component and state patterns](#component-and-state-patterns) — Shared anatomy and six global states
- [Interaction and accessibility](#interaction-and-accessibility) — Voice, keyboard nav, and Orca/WCAG posture
- [Key system flows](#key-system-flows) — Core SDD, `E01` external SDD, and `E02` local observability
- [Artifacts and handoffs](#artifacts-and-handoffs) — Canonical companion links
- [Open questions](#open-questions) — Unsettled UX decisions

## Design brief and foundation

This System UX Design documents both the live **Tarot IDE** (`Code - OSS 1.150.0` desktop/workbench fork) UI/UX and the planned `E01`–`E02` surfaces from [prd-tarot-ide-planned-capabilities.md](../prd-tarot-ide-planned-capabilities/prd-tarot-ide-planned-capabilities.md) and [arch-spine-tarot-ide.md](../arch-spine-tarot-ide/arch-spine-tarot-ide.md). It establishes a formal `DESIGN.md` + `EXPERIENCE.md` baseline over the existing `--vscode-*` + **Tarot Arcana** CSS token layer.

- **Canonical Contracts:** [DESIGN.md](./DESIGN.md) and [EXPERIENCE.md](./EXPERIENCE.md) *(these two files win on conflict with any mockup or external import)*.

## Visual identity and tokens

Tarot IDE uses a **Dark-first graphite-violet** visual system (`#0A0A16` / `#16141E` / `#100F17`) with full `body.vscode-light` support (`#FAF9FD` / `#F4F1FA` / `#EFEAF8`), inheriting `--vscode-*` theme tokens and reserving the **Arcana triad** — Purple (`#8B5CF6`/`#4B0082`), Gold (`#D4AF37`/`#8F6B0A`), and Teal (`#4FD1C5`/`#0D7377`) — for actions, headings/cards, and verification states. See [DESIGN.md](./DESIGN.md).

## Information architecture

A **3-column Agent-First Workbench** (`Activity Bar & Primary Side Bar` · `Main Editor Area` · `Secondary Side Bar Agent Panel`), extended cleanly for `E01` external SDD framework detection and `E02` local AI/MCP observability without adding top-level clutter. See [EXPERIENCE.md#information-architecture](./EXPERIENCE.md#information-architecture).

## Component and state patterns

Custom-styled buttons/toggles (no native `<select>`), `35px` borderless `.session-tabbar`, stackable `#` context pills, collapsible disclosures, and Major Arcana empty-state cards, all bound to six explicit global states (`Empty`, `Loading/Streaming`, `Error`, `Offline/Missing CLI`, `Untrusted/Safe Mode`, `Pending Write Review`). See [EXPERIENCE.md#component-patterns](./EXPERIENCE.md#component-patterns) and [EXPERIENCE.md#state-patterns](./EXPERIENCE.md#state-patterns).

## Interaction and accessibility

Direct, calm English UI chrome (`EXPERIENCE.md#tone-of-voice`), `tarot.accessibility.plainTextMode`, keyboard shortcuts (`Alt+M`, `Alt+D`, `Alt+I`, `Alt+ArrowUp/Down`, `Ctrl+K`, `Ctrl+Shift+K`), and `[ASSUMPTION: WCAG AA contrast + ARIA landmark/live-region verification with Orca on Linux for v1.0.0]`. See [EXPERIENCE.md#accessibility-floor](./EXPERIENCE.md#accessibility-floor).

## Key system flows

Covers the core Spec-to-Diff loop, `UJ-1` (`E01` External SDD in-place maintenance & secondary `.tarot/` migration), and `UJ-2` (`E02` Local AI & MCP observability). See [EXPERIENCE.md#key-flows](./EXPERIENCE.md#key-flows).

## Artifacts and handoffs

- [DESIGN.md](./DESIGN.md) — Machine-readable YAML tokens and visual rules
- [EXPERIENCE.md](./EXPERIENCE.md) — IA, component behaviors, state patterns, tone, accessibility, and key flows

## Open questions

- `[ASSUMPTION: Should WCAG AA contrast + ARIA landmark/live-region rules be locked as a mandatory release gate for all Tarot webviews ahead of the Linux Orca validation?]` *(Owner: Project Maintainer · Needed by: `v1.0.0` & `E01`–`E02`)*
- Should `E01` external SDD framework badges and *Migrate to `.tarot/`* live inside `Tarot Hub` + `tarotSpecStepper`, or also in the status bar? *(Owner: Project Maintainer · Needed by: `E01` `ux-epic`)*
