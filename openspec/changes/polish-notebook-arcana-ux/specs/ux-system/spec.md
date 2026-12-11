# Spec Delta: ux-system

## ADDED Requirements

### Requirement: Notebook Editor Arcana Token Coverage
`Tarot Arcana Dark` and `Tarot Arcana Light` SHALL define `notebook.*` surface, border, focus, insertion-indicator, and execution-status color tokens aligned with the Tarot Arcana palette (`DESIGN.md`).

#### Scenario: Notebook cells render with Arcana tonal stepping and focus hierarchy
- **WHEN** a user opens a Jupyter notebook (`.ipynb`) using `Tarot Arcana Dark` or `Tarot Arcana Light`
- **THEN** the notebook background, cell editor background, output container, subtle cell borders, active focus border, and execution status icons reflect the Arcana palette without unstyled default fallbacks

### Requirement: Notebook Markdown Block and Code Pill Tokens
`Tarot Arcana Dark` and `Tarot Arcana Light` SHALL define `textCodeBlock.background`, `textPreformat.foreground`, `textPreformat.background`, `textBlockQuote.background`, and `textBlockQuote.border` tokens so Markdown cells, inline code pills, and callouts render with soft contrast.

#### Scenario: Markdown cells render tables, inline code, and blockquotes cleanly
- **WHEN** a notebook Markdown cell contains inline code, fenced code blocks, or blockquotes
- **THEN** code blocks and blockquotes use Arcana surface stepping and purple/gold/teal accents rather than stark high-contrast fallback borders
