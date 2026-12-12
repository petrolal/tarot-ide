# Spec Delta: colab-notebook-layout

## Purpose

Align `tarot-notebook` webview layout, typography, gutter controls, and navigation with Google Colab's UI geometry while mapping all surfaces and accents to the Tarot Arcana Dark/Light colorscheme.

## ADDED Requirements

### Requirement: Unified Code and Output Container with Outer Gutter
`tarot-notebook` SHALL render each code cell's editor and execution output inside a single unified rounded container separated by a subtle horizontal divider, with `[ ]` / `▶` and output collapse `▾` controls in the outer left gutter.

#### Scenario: Running a code cell with output
- **WHEN** a code cell has execution output
- **THEN** the code and output share one unified rounded box with a horizontal divider, and the play/execution-count indicator and output collapse chevron sit outside the box in the left gutter

### Requirement: Seamless Markdown Cells and Inline Gutter Collapse
`tarot-notebook` SHALL render idle Markdown cells with transparent borders and `14px` / `font-weight: 500` heading hierarchy, placing section collapse chevrons (`▾` / `▸`) in the outer left gutter and showing centered `+ Code` / `+ Text` pills on hover between cells.

#### Scenario: Hovering and collapsing a Markdown section
- **WHEN** a user hovers between cells or clicks a heading's gutter chevron
- **THEN** centered `+ Code` / `+ Text` insert pills appear between cells and the heading's section collapses or expands without a pill above the heading text

### Requirement: Collapsible Table of Contents Drawer
`tarot-notebook` SHALL provide a toggleable Table of Contents left drawer listing notebook `H1`–`H3` headings that scrolls to the target cell on click.

#### Scenario: Navigating via Table of Contents
- **WHEN** a user opens the Table of Contents drawer and clicks a heading entry
- **THEN** the notebook scrolls to and focuses the corresponding Markdown cell

### Requirement: Tarot Arcana Color Mapping
`tarot-notebook` SHALL map Colab's surface, border, text, and focus tokens to Tarot Arcana Dark (`#100F17` / `#16141E` / `#1E1B2B` / `#8B5CF6` / `#D4AF37` / `#4FD1C5`) and Tarot Arcana Light (`#F4F1FA` / `#FAF9FD` / `#FFFFFF` / `#4B0082`).

#### Scenario: Rendering in Dark or Light theme
- **WHEN** the notebook renders under `Tarot Arcana Dark` or `Tarot Arcana Light`
- **THEN** all surfaces, borders, gutter icons, and focus rings resolve through `--vscode-*` and Arcana tokens without hardcoded Colab blue/orange colors
