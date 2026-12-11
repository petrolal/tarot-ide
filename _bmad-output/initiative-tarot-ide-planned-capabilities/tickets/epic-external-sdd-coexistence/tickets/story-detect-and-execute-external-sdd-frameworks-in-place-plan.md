---
title: 'Detect and execute external SDD frameworks in place'
type: feature
ticket: 1
created: '2026-12-11'
status: done
baseline_revision: 'ceaaefa22465a7e7a7ffbbe1d7c23e093270778e'
route: full
route_source: auto
risk: medium
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context:
  - _bmad-output/ux-system-tarot-ide/DESIGN.md
  - _bmad-output/ux-system-tarot-ide/EXPERIENCE.md
  - _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md
  - extensions/tarot-core/src/interop/workspaceMigration.ts
  - extensions/tarot-core/src/specs/specService.ts
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Traces:** E01-REQ-01, E01-REQ-02, E01-REQ-03, E01-REQ-04, E01-REQ-05, INV-1, INV-2, INV-3, OKR-1

**Problem:** `TarotSpecService` and `SpecsTreeProvider` currently only discover `.tarot/specs/` and read-only `.kiro/specs/`, forcing teams using BMAD, GitHub Spec Kit, OpenSpec, or Superpowers to work outside Tarot IDE.

**Approach:** Add a pure-logic `SddWorkspaceAdapter` registry in `extensions/tarot-core/src/interop/sddAdapter.ts` that detects all five external SDD frameworks alongside `.tarot/`, enforces `.tarot/` precedence, surfaces them in `TarotSpecService` and `SpecsTreeProvider` for in-place workflows, and gates all writes through Workspace Trust, Safe Mode, and `fileWriteReviewGate`.

## Boundaries & Constraints

**Always:**
- INV-1 (`RULE-3`): Block all external SDD writes when `vscode.workspace.isTrusted` is false or `isTarotSafeModeActive()` is true.
- INV-2 (`RULE-5`): Route every agent-initiated write to an external SDD artifact through `reviewFileWritesForTurn` (`fileWriteReviewGate.ts`) and checkpoints.
- INV-3 (`RULE-9`): Support full in-place maintenance of external SDD frameworks without requiring migration to `.tarot/`.
- `AD-1`, `AD-3`, `AD-8`: Keep `sddAdapter.ts` free of `vscode` imports and make zero `src/vs/` edits.

**Never:**
- Never implement `.tarot/` migration commands or conversion logic here (deferred to `1.2`).
- Never expose third-party proprietary IDE names in production `package.json`, `package.nls.json`, `agentCatalog.ts`, or webview CSS (`RULE-6`).
- Never silently overwrite non-SDD workspace files or bypass `pathGuard` symlink checks.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| E01-REQ-01 | Detect external SDD frameworks | Trusted workspace with `_bmad/`/`_bmad-output/`, `.specify/`/`specs/`, `openspec/`, `docs/plans/`/`.superpowers/`, or `.kiro/specs/` | Adapter detects framework ID, root path, and spec/artifact files | Missing/empty dirs return empty list without throwing |
| E01-REQ-02 | `.tarot/` precedence | Trusted workspace with both `.tarot/specs/<slug>/` and external SDD entry of same slug/role | `.tarot/` entry takes precedence over external entry | Log/surface non-fatal precedence note; never delete external files |
| E01-REQ-03 | In-place SDD listing & edit | Trusted workspace with external SDD only (no `.tarot/specs/`) | `TarotSpecService` and `SpecsTreeProvider` list external SDD artifacts with framework badge for in-place open/edit/run | Malformed config/markdown skips bad file without breaking tree |
| E01-REQ-04 | Agent write review gate | Agent edits an external SDD artifact during turn | `reviewFileWritesForTurn` intercepts write, creates checkpoint, and prompts Accept/Reject | On error or cancellation, gate still runs and restores checkpoint |
| E01-REQ-05 / INV-1 | Untrusted or Safe Mode | `isTrusted === false` or `isTarotSafeModeActive() === true` | All external SDD writes are blocked; tree returns empty or read-only | Return explicit blocked status; never mutate external SDD files |

</frozen-after-approval>

## Code Map

- `extensions/tarot-core/src/interop/sddAdapter.ts` (new) -- Pure-logic `SddFrameworkId`, `SddWorkspaceAdapter`, framework detection, `.tarot/` precedence merge, and path-confined write guard (no `vscode` import).
- `extensions/tarot-core/src/specs/specService.ts` -- Extend `SpecSource` and `TarotSpecService.listSpecs` to aggregate `SddWorkspaceAdapter` results while keeping `.tarot/specs/` highest precedence.
- `extensions/tarot-core/src/views/tarotSidebarViews.ts` -- Update `SpecsTreeProvider` glob watchers, trust/Safe Mode gate, and item description/tooltip to display detected framework label.
- `extensions/tarot-core/src/review/fileWriteReviewGate.ts` -- Verify `reviewFileWritesForTurn` covers external SDD artifact paths (only `.tarot/checkpoints/**` and `.tarot/sessions/**` excluded).
- `extensions/tarot-core/src/permissions/safeMode.ts` -- Reuse `isTarotSafeModeActive()` before any external SDD write.
- `extensions/tarot-core/src/test/sddAdapter.test.ts` (new) -- Unit tests via `node --test` covering all 5 frameworks, `.tarot/` precedence, and trust/Safe Mode blocking.

## Tasks & Acceptance

**Execution:**
- [x] `extensions/tarot-core/src/interop/sddAdapter.ts` -- Create pure-logic `SddWorkspaceAdapter` registry detecting `.tarot/`, `bmad`, `github-spec-kit`, `openspec`, `superpowers`, and `kiro`, resolving `.tarot/` precedence and enforcing `isTrusted && !safeMode` write checks -- Satisfies `E01-REQ-01`, `E01-REQ-02`, `E01-REQ-05`, `AD-3`, `AD-4`.
- [x] `extensions/tarot-core/src/specs/specService.ts` -- Integrate `SddWorkspaceAdapter` into `TarotSpecService.listSpecs` and expose `framework` metadata on `SpecInfo` while preserving `.tarot/specs/` precedence -- Connects pure adapter to existing spec service (`E01-REQ-01`–`E01-REQ-03`).
- [x] `extensions/tarot-core/src/views/tarotSidebarViews.ts` -- Update `SpecsTreeProvider` to watch external SDD paths, enforce `!vscode.workspace.isTrusted || isTarotSafeModeActive()`, and show the detected framework badge in description/tooltip -- Delivers in-place UI visibility (`E01-REQ-03`, `EXPERIENCE.md#key-flows`).
- [x] `extensions/tarot-core/src/test/sddAdapter.test.ts` -- Add `node --test` suite covering all I/O Matrix scenarios plus `fileWriteReviewGate` coverage on external SDD paths -- Proves `E01-REQ-01`–`E01-REQ-05` and `INV-1`–`INV-3`.

**Acceptance Criteria:**
- E01-REQ-01: WHEN a trusted workspace opens, `SddWorkspaceAdapter` shall detect `.tarot/`, `BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, and `Kiro` layouts.
- E01-REQ-02: WHEN `.tarot/` and an external SDD framework coexist, `SddWorkspaceAdapter` shall give precedence to `.tarot/`.
- E01-REQ-03: WHEN a user edits or executes an external SDD artifact, Tarot workflows and crew shall operate in place without requiring migration.
- E01-REQ-04: IF an agent initiates a write to an external SDD artifact, THEN `fileWriteReviewGate` shall require approval and record a checkpoint.
- E01-REQ-05: IF Workspace Trust is missing or Safe Mode is active, THEN `SddWorkspaceAdapter` shall block all external SDD writes.

## Implementation Notes

## Plan Change Log

## Review Triage Log

### Pass 1 (Quick) — `high`: 1, `medium`: 2, `low`: 4, `false`: 0, `maybe-false`: 0
| Finding | Verdict | Route | Evidence |
|---|---|---|---|
| Dangling symlink escape in `SddWorkspaceAdapter.guardWrite` / `resolveNearestExistingReal` (`sddAdapter.ts`) | `high` | `patch` | `fs.realpath` throws `ENOENT` on a dangling symlink so `resolveNearestExistingReal` resolves the parent inside workspace and `fs.writeFile` follows the symlink outside. |
| Ancestor path misclassification in `detectSddFrameworkFromPath` (`sddAdapter.ts`) | `medium` | `patch` | Precedence-order `includes('/' + candidate + '/')` matches an ancestor dir (e.g. `/openspec/.../.kiro/specs/`) before the deeper framework dir. |
| `getSpecRelDir` returns absolute path for non-tarot/non-kiro frameworks (`specService.ts`) | `medium` | `patch` | `spec.dirPath.replace(/\\/g, '/')` is absolute instead of workspace-relative for `bmad`, `github-spec-kit`, `openspec`, `superpowers`. |
| `TarotSpecService.listSpecs` / `listSpecsWithPrecedence` omits `trusted` forwarding (`specService.ts`) | `low` | `patch` | `trusted` option is not exposed on `listSpecs` / `listSpecsWithPrecedence` so callers cannot forward `vscode.workspace.isTrusted`. |
| `.tarot/` precedence notes discarded by callers (`tarotSidebarViews.ts`) | `low` | `patch` | `SpecsTreeProvider` calls `listSpecs` instead of `listSpecsWithPrecedence` and never surfaces `precedenceNotes`. |
| `resolveSpecDirFromUriOrPick` ignores active external SDD editors (`specCommands.ts`) | `low` | `defer` | Pre-existing hardcoded `'/.tarot/specs/'` / `'/.kiro/specs/'` check in `specCommands.ts`, not touched by this diff. |
| `SpecsTreeProvider` does not subscribe to Safe Mode changes (`tarotSidebarViews.ts`) | `low` | `defer` | Pre-existing `BaseTarotTreeProvider` only subscribes to `onDidGrantWorkspaceTrust`, not Safe Mode controller events. |

## Design Notes

Keep `SddWorkspaceAdapter` table-driven (an array of framework descriptors: `id`, `label`, `rootCandidates`, `artifactGlobs`) rather than five separate `if/else` classes (`AD-8`). `TarotSpecService` remains the single read facade for `SpecsTreeProvider` and workflow/crew consumers, consolidating external SDD discovery in one place.

## Verification

**Commands:**
- `pnpm exec gulp compile-extension:tarot-core && node extensions/tarot-core/esbuild.mts` -- expected: exits 0 with `dist/extension.js` built.
- `node --test "extensions/tarot-core/out/test/**/*.test.js"` -- expected: all unit tests pass including `sddAdapter.test.js` and `kiroDualDiscovery.test.js`.
- `! rg -n "innerHTML|shell:\s*true" extensions/tarot-core/src extensions/tarot-core/media extensions/tarot-core/bin` -- expected: 0 matches.
- `git diff --name-only src/vs/` -- expected: empty (0 `src/vs/` edits).
