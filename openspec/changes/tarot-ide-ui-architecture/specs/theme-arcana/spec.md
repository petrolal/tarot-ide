# theme-arcana Specification

## Purpose

Define the Tarot Arcana Dark and Light color token system, typography scale, `4px` spacing grid, and tonal elevation rules for `tarot-ui`.

## ADDED Requirements

### Requirement: Arcana Dark and Light Semantic Color Tokens
The theme engine SHALL provide complete semantic token sets for **Arcana Dark (Midnight Cosmic)** (`--bg-canvas: #0A0A16`, `--bg-editor: #16141E`, `--bg-elevated: #1E1B2B`, `--bg-hover: #272338`, `--border-subtle: #252236`, `--border-strong: #3B3554`, `--text-primary: #EAE6F5`, `--text-secondary: #A49DB8`, `--text-muted: #6E6685`, `--accent-gold: #D4AF37`, `--accent-amethyst: #9F7AEA`, `--status-success: #38B287`, `--status-warning: #E09F3E`, `--status-danger: #E05A6D`, `--status-info: #5B9BD5`) and **Arcana Light (Parchment Alabaster)** (`--bg-canvas: #F6F4EF`, `--bg-editor: #FFFFFF`, `--bg-elevated: #EFECE4`, `--bg-hover: #E5E0D5`, `--border-subtle: #DDD7CA`, `--border-strong: #C2B9A7`, `--text-primary: #1A1625`, `--text-secondary: #574F6B`, `--text-muted: #847B99`, `--accent-gold: #9A7B1C`, `--accent-amethyst: #6B46C1`, `--status-success: #1E7E5A`, `--status-warning: #A86D14`, `--status-danger: #B82E43`, `--status-info: #2B6CB0`).

#### Scenario: Switching between Arcana Dark and Arcana Light
- **WHEN** the user activates the Top Bar theme toggle
- **THEN** all `tarot-ui` surfaces, borders, text, and status accents SHALL re-render using the target theme's exact hex tokens within a single frame

### Requirement: Typography Scale, 4px Grid, and Tonal Elevation
The UI SHALL use `Inter` for UI sans-serif text, `JetBrains Mono` for code, terminal, and log surfaces, a `4px` base spacing grid (`4px`, `8px`, `12px`, `16px`, `24px`), and tonal elevation with `1px` crisp borders rather than heavy drop shadows.

#### Scenario: Enforcing monospace and tonal elevation on code and cards
- **WHEN** rendering the Context Editor, Embedded Terminal, or `#logs` drawer
- **THEN** text SHALL use `JetBrains Mono` and containers SHALL separate surfaces using `--bg-elevated` and `1px` `--border-subtle` / `--border-strong` borders
