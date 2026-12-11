# Tarot IDE — System UX Specification

## Purpose

Define the visual identity, 3-column workbench information architecture, component and state patterns, accessibility floor, and key system flows for Tarot IDE (`DESIGN.md` and `EXPERIENCE.md` are the canonical companion contracts).

## Requirements

### Requirement: Arcana Dark-First Token Inheritance
Tarot IDE webviews SHALL inherit `--vscode-*` CSS custom properties first and apply the Arcana Dark-first graphite-violet surface system (`#0A0A16` / `#16141E` / `#100F17`) with `body.vscode-light` support (`#FAF9FD` / `#F4F1FA` / `#EFEAF8`) and the Arcana triad accents (Purple `#8B5CF6`/`#4B0082`, Gold `#D4AF37`/`#8F6B0A`, Teal `#4FD1C5`/`#0D7377`).

#### Scenario: Rendering a webview in Dark or Light theme
- **WHEN** a Tarot webview renders under a Dark or `body.vscode-light` theme
- **THEN** surfaces, text, and triad accents resolve through `--vscode-*` and Arcana tokens defined in [DESIGN.md](./DESIGN.md)

### Requirement: Agent-First 3-Column Workbench Information Architecture
Tarot IDE SHALL organize its workbench into three primary surfaces: Activity Bar & Primary Side Bar (`Tarot Hub`, `Workflows & Recipes`, `Agent Sessions / Crew`), Main Editor Area (`tarotSpecStepper`, `tarotReview`, `workflowRunEditor`, `visualConfigEditors`, `multiRunPanel`, `focusModeView`), and Secondary Side Bar (`agentPanelView`).

#### Scenario: Navigating SDD and agent workflows
- **WHEN** a developer opens a spec or starts an agent session
- **THEN** spec navigation, diff review, and conversational execution map to the 3-column surfaces documented in [EXPERIENCE.md](./EXPERIENCE.md)

### Requirement: Six Mandatory Global UI States
Every Tarot IDE surface SHALL explicitly handle six global states: `Empty`, `Loading/Streaming`, `Error`, `Offline/Missing CLI`, `Untrusted Workspace/Safe Mode`, and `Pending Write Review`.

#### Scenario: Untrusted workspace or missing CLI
- **WHEN** a workspace is untrusted or a local BYOA CLI binary is missing
- **THEN** the UI displays a clear, actionable state banner without crashing or bypassing Workspace Trust (`INV-1`) or Write Review (`INV-2`)

### Requirement: Custom Accessible Controls and Plain-Text Mode
Tarot IDE webviews SHALL use custom-styled buttons/toggles (never native `<select>` elements), `requestAnimationFrame` streaming batching, keyboard shortcuts (`Alt+M`, `Alt+D`, `Alt+I`, `Alt+ArrowUp/Down`, `Ctrl+K`, `Ctrl+Shift+K`), and `tarot.accessibility.plainTextMode`.

#### Scenario: Accessibility and keyboard navigation
- **WHEN** a user navigates the Agent Panel via keyboard or enables `tarot.accessibility.plainTextMode`
- **THEN** controls remain keyboard-accessible and output is formatted cleanly for screen readers

## Canonical Companions

- [DESIGN.md](./DESIGN.md) — Machine-readable YAML tokens and visual rules
- [EXPERIENCE.md](./EXPERIENCE.md) — Information architecture, component behaviors, state patterns, tone of voice, accessibility floor, and key flows
