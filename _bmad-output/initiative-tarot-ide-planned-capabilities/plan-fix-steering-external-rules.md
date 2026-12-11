---
title: 'Surface external steering rules in SteeringTreeProvider and discover .github/instructions/*.instructions.md'
type: bugfix
ticket: ''
created: '2026-12-11'
status: built
baseline_revision: 'ab43a8560d3d02591d947418310ebef7a120b15a'
route: full
route_source: pinned
risk: low
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context:
  - docs/PROJECT_CONTEXT.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The Tarot Steering sidebar view (`SteeringTreeProvider`) drops all `scope === 'external'` documents returned by `TarotSteeringService.discover()` and does not watch external rule files, so users only see `AGENTS.md`, `.tarot/steering/`, and `~/.tarot/steering/` — never `CLAUDE.md`, `.github/copilot-instructions.md`, `.cursorrules`, `.cursor/rules/*.mdc`, or `.windsurfrules`. Additionally, `.github/instructions/*.instructions.md` (GitHub Copilot scoped instructions) is not discovered at all.

**Approach:** Add an `External` group to `SteeringTreeProvider` displaying `scope === 'external'` rules with source context, expand `SteeringTreeProvider` watch globs to cover external rule files, and extend `TarotSteeringService.discoverExternalRules()` to discover `.github/instructions/*.instructions.md` (parsing `applyTo` and `description` frontmatter).

## Boundaries & Constraints

**Always:**
- Preserve Workspace Trust (`vscode.workspace.isTrusted`) and Safe Mode (`isTarotSafeModeActive()`) gates: never read or display workspace/external steering when untrusted or in Safe Mode.
- Preserve precedence and deduplication: `AGENTS.md` > `~/.tarot/steering/` > `.tarot/steering/` > `external`.
- Respect `tarot.interop.externalTools.enabled` (`isKiroInteropEnabled()`) via `discover()` options.
- Keep `src/vs/` untouched; all changes stay in `extensions/tarot-core/`.
- Keep UI strings in English via `vscode.l10n.t()`.

**Never:**
- Do not write to or mutate external rule files (`.github/`, `CLAUDE.md`, `.cursor/`, `.windsurfrules`) during discovery or tree rendering.
- Do not add brand names like "Kiro" to UI chrome or `package.nls.json`.
- Do not change unrelated sidebar tree providers (`HooksTreeProvider`, `SpecsTreeProvider`, `McpTreeProvider`).

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| EXT-01 | Sidebar shows external rules | Trusted workspace with `AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`, `.cursor/rules/ts.mdc` | `SteeringTreeProvider.getChildren()` returns `AGENTS.md` group and `External` group containing the external docs | Empty `External` group omitted when 0 external docs |
| EXT-02 | `.github/instructions/*.instructions.md` with `applyTo` | `.github/instructions/ts.instructions.md` with `applyTo: "**/*.ts"` and `description: "TS rules"` | Discovered with `scope: 'external'`, `externalSource: 'copilot'`, `inclusion: 'fileMatch'`, `fileMatchPattern: '**/*.ts'` | Missing `.github/instructions/` dir ignored silently |
| EXT-03 | `.github/instructions/*.instructions.md` with `applyTo: "**"` or no `applyTo` | `.github/instructions/general.instructions.md` with `applyTo: "**"` | `inclusion: 'always'` (or `'auto'` if only `description` is set) | Empty file skipped |
| EXT-04 | Untrusted workspace or Safe Mode | `trusted: false` or Safe Mode active | `SteeringTreeProvider.getChildren()` returns `[]`; `discover()` returns no workspace/external rules | Fail-closed, no error thrown |

</frozen-after-approval>

## Code Map

- `extensions/tarot-core/src/views/tarotSidebarViews.ts` -- `SteeringTreeProvider` (lines 219–306): constructor watch globs (line 224), `toDocItem()` (line 227), `getChildren()` (line 248) currently filters only `agentsMd`, `workspace`, `global`.
- `extensions/tarot-core/src/steering/steeringService.ts` -- `TarotSteeringService.discoverExternalRules()` (lines 770–861) and frontmatter parsers (`parseSteeringFrontmatter`, `parseCursorMdcFrontmatter`, lines 210–282).
- `extensions/tarot-core/src/extension.ts` -- line 1822 info message listing external rule patterns when none are found.
- `extensions/tarot-core/src/test/steeringService.test.ts` -- unit tests for `discoverExternalRules()` and `discover()` precedence/trust (lines 47–95).

## Tasks & Acceptance

**Execution:**
- [x] `extensions/tarot-core/src/steering/steeringService.ts` -- Extend `discoverExternalRules()` to scan `.github/instructions/*.instructions.md` (with `parseCopilotInstructionsFrontmatter` handling `applyTo`, `description`, `name`) -- closes the GitHub Copilot instructions discovery gap.
- [x] `extensions/tarot-core/src/views/tarotSidebarViews.ts` -- Add `External` group in `SteeringTreeProvider.getChildren()` for `scope === 'external'` (showing `doc.externalSource` in tooltip/description) and add external rule globs (`**/CLAUDE.md`, `**/.cursorrules`, `**/.windsurfrules`, `**/.cursor/rules/*.{mdc,md}`, `**/.github/copilot-instructions.md`, `**/.github/instructions/*.instructions.md`) to `SteeringTreeProvider` constructor -- surfaces external rules in the Steering sidebar and refreshes on edits.
- [x] `extensions/tarot-core/src/extension.ts` -- Update the "no external rules found" info message (line 1822) to mention `.github/instructions/*.instructions.md` -- keeps UI feedback accurate.
- [x] `extensions/tarot-core/src/test/steeringService.test.ts` -- Add unit tests for `.github/instructions/*.instructions.md` (`applyTo` glob, `applyTo: "**"`, `description`-only, untrusted) and a test verifying `SteeringTreeProvider`-equivalent grouping/filtering or `discover()` output -- verifies I/O matrix cases `EXT-01`..`EXT-04`.

**Acceptance Criteria:**
- AC-01: WHEN a trusted workspace contains `CLAUDE.md`, `.github/copilot-instructions.md`, `.github/instructions/*.instructions.md`, `.cursorrules`, `.cursor/rules/*.mdc`, or `.windsurfrules`, `SteeringTreeProvider` shall display them under an `External` group in the Steering sidebar.
- AC-02: WHEN an external rule file is created, edited, or deleted, `SteeringTreeProvider` shall refresh its tree items automatically.
- AC-03: IF the workspace is untrusted or Safe Mode is active, THEN `SteeringTreeProvider` and `discoverExternalRules()` shall not expose workspace or external rules.

## Implementation Notes

## Plan Change Log

## Review Triage Log

- Pass 1 (`quick` lens): `0 high / 0 medium / 0 low / 0 false / 0 maybe-false` — no findings.

## Design Notes

- Keep `parseCopilotInstructionsFrontmatter()` lightweight (reuse `splitYamlFrontmatter()` already in `steeringService.ts`): map `applyTo: "**"` or `"*"` to `inclusion: 'always'`, specific `applyTo` globs to `inclusion: 'fileMatch'` with `fileMatchPattern`, `description`-only to `inclusion: 'auto'`, and fallback to `'always'`.
- In `SteeringTreeProvider.toDocItem()`, include `doc.externalSource` in the description/tooltip when `doc.scope === 'external'` (e.g., `claude · always` or `copilot · fileMatch · **/*.ts`) so users can tell which tool each rule came from at a glance.

## Verification

**Commands:**
- `pnpm exec gulp compile-extension:tarot-core` -- expected: exits 0 with zero TypeScript errors
- `node extensions/tarot-core/esbuild.mts` -- expected: exits 0 and updates bundle
- `node --test "extensions/tarot-core/out/test/steeringService.test.js"` -- expected: all tests pass
- `! rg -n "innerHTML|shell:\s*true" extensions/tarot-core/src extensions/tarot-core/media extensions/tarot-core/bin` -- expected: 0 matches
- `! rg -n -i "kiro" extensions/tarot-core/package.json extensions/tarot-core/package.nls.json extensions/tarot-core/media/ extensions/tarot-core/src/agents/agentCatalog.ts` -- expected: 0 matches
