# theme-arcana Specification

## Purpose

Define the single-source-of-truth Tarot Arcana Dark and Light token contract, `Inter` + `JetBrains Mono` typography pairing, `4px` spacing grid, and WCAG AA+ contrast guarantees.

## ADDED Requirements

### Requirement: Single-Source-of-Truth Arcana Dark and Light Tokens
`tarot-ui/src/theme.rs` SHALL define `ArcanaThemeTokens` as the sole color source for **Arcana Dark** (`#0A0A16` chrome, `#16141E` canvas, `#1E1B2B` elevated, `#252236` subtle borders, `#D4AF37` gold, `#9F7AEA` amethyst) and **Arcana Light** (`#F6F4EF` chrome, `#FFFFFF` canvas, `#EFECE4` elevated, `#DDD7CA` subtle borders, `#9A7B1C` gold, `#6B46C1` amethyst), with zero hardcoded hex values in view modules.

#### Scenario: Validating exact hex values in unit tests
- **WHEN** `cargo test -p tarot-ui` executes theme unit tests
- **THEN** all 15 Arcana Dark and 15 Arcana Light tokens SHALL match the exact specified hex values

### Requirement: Typography Pairing, 4px Grid, and WCAG AA+ Contrast
The theme SHALL pair `Inter` (UI sans) with `JetBrains Mono` (code, terminal, tool rows, badges), enforce a `4px` spacing grid (`4 / 8 / 12 / 16 / 24px`) with `1px` crisp borders, and guarantee WCAG AA+ (`>= 4.5:1`) contrast for primary text on canvas and editor surfaces in both modes.

#### Scenario: Verifying WCAG AA+ contrast across Dark and Light themes
- **WHEN** computing relative luminance contrast between `--text-primary` and `--bg-canvas` / `--bg-editor`
- **THEN** both Arcana Dark and Arcana Light SHALL achieve a contrast ratio of at least `4.5:1`
