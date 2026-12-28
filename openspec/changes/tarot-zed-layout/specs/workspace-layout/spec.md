# workspace-layout Specification

## Purpose

Define the 6-zone Zed-inspired workspace layout (`36px` Title Bar, `220px` Left Rail, flexible Center Workspace, `320px` Right Dock, Center-anchored Bottom Dock, and `24px` Status Bar), splitter clamping, `<1024px` compact adaptation, and zero-flicker theme switching.

## ADDED Requirements

### Requirement: Six-Zone Zed-Inspired Shell Chrome and Docks
The workspace SHALL render six zones targeting `1440×900px`: a fixed `36px` Title Bar (`✦ Tarot`, git branch, active spec/flow breadcrumb, `Ctrl+P` Command Palette pill, `Safe Mode` shield, theme toggle), a collapsible `220px` Left Rail (`Files | Specs | Flows`), a flexible tabbed Center Workspace (`32px` tab bar), a collapsible `320px` Right Dock (`Agent | Run Log`), a Center-anchored Bottom Dock (`Terminal | Verification / Tests | MCP & Logs`), and a fixed `24px` Status Bar (`● Ready`, theme, `Wave N (done/total)`, error/warning counts, `gpui · 60fps`).

#### Scenario: Toggling Left Rail, Right Dock, and Bottom Dock
- **WHEN** the user presses `Ctrl+B`
- **THEN** the Left Rail SHALL toggle between `220px` open and `0px` collapsed
- **WHEN** the user presses `Ctrl+Shift+B`
- **THEN** the Right Dock SHALL toggle between `320px` open and `0px` collapsed
- **WHEN** the user presses `Ctrl+\``
- **THEN** the Bottom Dock SHALL toggle strictly beneath the Center Workspace without spanning under the Left Rail or Right Dock

### Requirement: Minimum Pane Widths, Splitter Clamping, and Compact Breakpoint
The layout engine SHALL clamp splitter drag operations to preserve minimum pane dimensions (`180px` Left Rail, `360px` Center Workspace, `260px` Right Dock, `140px` Bottom Dock height) and SHALL switch to a compact mode collapsing the Left Rail when viewport width drops below `1024px`.

#### Scenario: Resizing splitters and crossing the 1024px breakpoint
- **WHEN** the user drags a dock splitter past the `360px` Center Workspace minimum
- **THEN** the layout engine SHALL clamp the dock width so the Center Workspace remains at least `360px` wide
- **WHEN** the viewport width drops below `1024px`
- **THEN** the Left Rail SHALL auto-collapse and expose a compact pane toggle

### Requirement: Zero-Flicker Arcana Dark and Light Theme Swap
The Title Bar theme toggle SHALL switch `ThemeMode` between `ArcanaDark` and `ArcanaLight` in a single `gpui` render pass with zero unstyled intermediate frames.

#### Scenario: Switching themes during an active session
- **WHEN** the user clicks the Title Bar theme toggle (`☾` / `☀`)
- **THEN** all six zones SHALL re-render with the target theme's semantic tokens within the same frame
