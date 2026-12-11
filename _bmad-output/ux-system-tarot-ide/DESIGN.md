---
name: "Tarot Arcana Design System"
description: "Dark-first, VS Code theme-inheriting visual token system for Tarot IDE with Arcana purple, gold, and teal accents."
status: final
updated: "2026-12-11"
colors:
  surface-base-dark: "#0A0A16"
  surface-editor-dark: "#16141E"
  surface-sidebar-dark: "#100F17"
  surface-tabbar-dark: "#0E0B1A"
  text-primary-dark: "#F2EFE9"
  text-muted-dark: "#9A90B0"
  accent-primary-dark: "#8B5CF6"
  accent-gold-dark: "#D4AF37"
  accent-teal-dark: "#4FD1C5"
  border-subtle-dark: "rgba(255, 255, 255, 0.08)"
  surface-base-light: "#FAF9FD"
  surface-sidebar-light: "#F4F1FA"
  surface-tabbar-light: "#EFEAF8"
  text-primary-light: "#1D1135"
  text-muted-light: "#5F5478"
  accent-primary-light: "#4B0082"
  accent-gold-light: "#8F6B0A"
  accent-teal-light: "#0D7377"
  border-subtle-light: "#DDD6EC"
  semantic-danger: "#8B0000"
typography:
  body:
    fontFamily: "var(--vscode-font-family, sans-serif)"
    fontSize: "13px"
    fontWeight: "400"
    lineHeight: "1.5"
  workflow-body:
    fontFamily: "var(--vscode-font-family, sans-serif)"
    fontSize: "14px"
    fontWeight: "400"
    lineHeight: "1.5"
  tabbar-brand:
    fontFamily: "var(--vscode-font-family, sans-serif)"
    fontSize: "11px"
    fontWeight: "700"
    letterSpacing: "0.09em"
  code:
    fontFamily: "var(--vscode-editor-font-family, monospace)"
    fontSize: "12px"
    lineHeight: "1.45"
rounded:
  sm: "4px"
  md: "6px"
  lg: "10px"
  full: "9999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "6": "24px"
  "9": "36px"
components:
  session-tabbar:
    background: "{colors.surface-tabbar-dark}"
    borderBottom: "{colors.border-subtle-dark}"
    height: "35px"
    paddingInline: "{spacing.3}"
  button-primary:
    background: "{colors.accent-primary-dark}"
    color: "{colors.text-primary-dark}"
    radius: "{rounded.md}"
    paddingInline: "{spacing.3}"
  status-badge-success:
    color: "{colors.accent-teal-dark}"
    radius: "{rounded.full}"
  card-arcana:
    background: "{colors.surface-sidebar-dark}"
    border: "{colors.border-subtle-dark}"
    accentTitle: "{colors.accent-gold-dark}"
    radius: "{rounded.lg}"
    padding: "{spacing.4}"
  destructive-action:
    background: "{colors.semantic-danger}"
    color: "{colors.text-primary-dark}"
    radius: "{rounded.md}"
---

# Tarot Arcana Design System (`DESIGN.md`)

## 1. Brand & Style

Tarot IDE pairs the familiarity of a native `Code - OSS` workbench with an **Arcana Dark-first** aesthetic: quiet, low-glare graphite-violet surfaces designed for long agentic coding sessions, punctuated by restrained purple, gold, and teal accents. Every webview inherits `--vscode-*` CSS custom properties first so third-party Open VSX themes and `Tarot Arcana Light` (`body.vscode-light`) work cleanly without visual clashes.

## 2. Colors

- **Neutral Graphite-Violet Surfaces:** `{colors.surface-editor-dark}`, `{colors.surface-sidebar-dark}`, and `{colors.surface-base-dark}` keep editor, gutter, and sidebars calm and borderless (no heavy L-frames), switching to `{colors.surface-base-light}` and `{colors.surface-sidebar-light}` in Light mode.
- **Triad Accents:**
  - **Purple (`{colors.accent-primary-dark}` / `{colors.accent-primary-light}`):** Primary CTAs, active session tab indicator, and focus rings.
  - **Gold (`{colors.accent-gold-dark}` / `{colors.accent-gold-light}`):** Section headings, Major Arcana card accents (`media/arcana/`), and spec/milestone highlights.
  - **Teal (`{colors.accent-teal-dark}` / `{colors.accent-teal-light}`):** Verified checks, accepted diffs, connected MCP/CLI status, and active context pills.
- **Destructive / Error (`{colors.semantic-danger}`):** Reserved strictly for destructive actions (rejecting/reverting checkpoints, blocked policy alerts, and error states).

## 3. Typography

UI chrome inherits the host workbench font stack (`{typography.body.fontFamily}`) at `{typography.body.fontSize}` for dense panels and `{typography.workflow-body.fontSize}` for wide editor webviews (`workflow.css`). Uppercase tracking (`{typography.tabbar-brand.letterSpacing}`) is reserved for compact micro-labels such as `.tabbar-brand`.

## 4. Layout & Spacing

Webviews follow a `4px` base rhythm (`{spacing.1}` through `{spacing.9}`): compact `8px`–`12px` gaps inside the 35px `.session-tabbar` and Secondary Side Bar composer, expanding to `24px`–`36px` padding in full-editor views (`workflowRunEditor`, `Focus Mode`).

## 5. Elevation & Depth

Depth is expressed through **tonal surface stepping** (`{colors.surface-base-dark}` vs. `{colors.surface-sidebar-dark}` vs. `{colors.surface-tabbar-dark}`) and `1px` hairline borders (`{colors.border-subtle-dark}` / `{colors.border-subtle-light}`) rather than heavy drop shadows.

## 6. Shapes

Use crisp, restrained radii: `{rounded.sm}` for inline code/chips, `{rounded.md}` for buttons and inputs, `{rounded.lg}` for cards and diff containers, and `{rounded.full}` for status pills and avatar/icon badges.

## 7. Components

- **`{components.session-tabbar}`:** `35px` borderless top tab bar in the Agent Panel with a `2px` top purple accent on the active session tab.
- **`{components.button-primary}`:** Custom-styled buttons only (never native `<select>` elements), respecting `body.vscode-light` overrides.
- **`{components.card-arcana}`:** Used for inline diff cards, pending shell command approvals, spec task cards, and Major Arcana empty/onboarding states (`media/arcana/*.png`).
- **Icons:** All custom icons live in `icons/arcana/{,light/}*.svg` with explicit `{ light, dark }` theme pairs.

## 8. Do's and Don'ts

- **Do** prefer `--vscode-*` CSS variables with Arcana fallbacks and test every webview in both Dark and `body.vscode-light`.
- **Do** render all LLM/CLI output via safe DOM/textContent with strict `nonce` CSPs.
- **Don't** use native `<select>` controls, heavy L-frame borders around sidebars, `innerHTML` with untrusted output, or third-party proprietary IDE branding.
