# workspace-layout Specification

## Purpose

Define the inverted two-pane macro layout, responsive breakpoints, splitter ergonomics, and fixed global Top Bar chrome for the native `gpui` Tarot IDE workspace.

## ADDED Requirements

### Requirement: Inverted Two-Pane Macro Layout and Splitter
The workspace SHALL present a two-pane horizontal layout with the **Left Primary Surface** (55% default width, minimum `480px`) dedicated to Spec & Conversation and the **Right Contextual Stage** (45% default width, minimum `400px`) separated by a `1px` visual divider with a `6px` interactive hit target that highlights to `--accent-gold` on hover or drag.

#### Scenario: Dragging the pane splitter
- **WHEN** the user hovers over or drags the `6px` splitter hit target between the Left Primary Surface and Right Contextual Stage
- **THEN** the divider SHALL highlight in `--accent-gold` and resize both panes while respecting the `480px` left and `400px` right minimum widths

### Requirement: Collapse Toggles and Narrow Viewport Adaptation
The system SHALL support `Ctrl+B` to collapse or restore the Right Contextual Stage and `Ctrl+Shift+B` to maximize or restore the Right Contextual Stage, and SHALL switch to a segmented toggle (`Conversation` | `Stage`) when the viewport width is below `1024px`.

#### Scenario: Collapsing and maximizing panes via keyboard
- **WHEN** the user presses `Ctrl+B` at desktop width (`>= 1024px`)
- **THEN** the Right Contextual Stage SHALL collapse and the Left Primary Surface SHALL expand to `100%` width
- **WHEN** the user presses `Ctrl+Shift+B`
- **THEN** the Right Contextual Stage SHALL expand to `100%` width

#### Scenario: Narrow viewport segmented mode
- **WHEN** the application window width drops below `1024px`
- **THEN** the two-column split SHALL collapse into a single active pane controlled by a segmented `Conversation` | `Stage` toggle

### Requirement: Fixed 40px Global Top Bar Chrome
The system SHALL render a fixed `40px` Top Bar containing the `✦ Tarot IDE` wordmark, active spec slug and progress pill (`done/total · Wave N`), Command Palette trigger (`Ctrl+P` fuzzy search), Workspace Trust / Safe Mode indicator, and Arcana Dark / Light theme toggle.

#### Scenario: Opening Command Palette and inspecting Trust/Safe Mode
- **WHEN** the user clicks the Command Palette trigger or presses `Ctrl+P`
- **THEN** a fuzzy-searchable command overlay SHALL open above the workspace
- **AND** the Top Bar SHALL continuously display whether the workspace is Trusted or in Safe Mode
