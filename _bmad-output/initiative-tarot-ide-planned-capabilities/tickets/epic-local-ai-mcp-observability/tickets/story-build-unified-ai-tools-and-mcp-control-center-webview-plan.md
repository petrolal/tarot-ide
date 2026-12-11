---
title: 'Build unified AI Tools and MCP Control Center webview'
type: feature
ticket: 2
created: '2026-12-11'
status: done
baseline_revision: 'fed6db8e02da4c42022e4864d2cf91f3d6cc174a'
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
  - extensions/tarot-core/src/views/visualConfigEditors.ts
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Traces:** E02-REQ-04, E02-REQ-05, INV-1, INV-4, OKR-2

**Problem:** Developers have no unified UI to inspect local AI CLI health, version baselines, and opted-in MCP telemetry from `~/.tarot-ide/telemetry/` or toggle/manage them in one place.

**Approach:** Build a unified **AI Tools & MCP Control Center** editor webview (`extensions/tarot-core/src/views/aiToolsControlCenter.ts`) with a pure-logic state aggregator, strict `nonce` CSP + DOM `textContent` rendering (`AD-7`), Dark/Light Arcana styling (`DESIGN.md`), and safe management actions (`setActiveAgent`, `setDefaultAgent`, `toggleMcpTelemetryOptIn`, `purgeTelemetry`), wired via `tarot.aiTools.controlCenter`.

## Boundaries & Constraints

**Always:**
- INV-1 (`RULE-3`): Enforce `vscode.workspace.isTrusted` and `!isTarotSafeModeActive()` before mutating any workspace MCP config.
- INV-4 (`RULE-10`): Keep all observability 100% local (`LocalTelemetryService`); zero external network requests in webview CSP or extension host.
- `AD-1`, `AD-7`, `AD-8`: Strict `nonce` CSP, zero `innerHTML` with dynamic/LLM/CLI strings, zero `src/vs/` edits, brand-agnostic UI (`RULE-6`).

**Never:**
- Never expose raw API keys, tokens, or `approvedEnvVars` values in the webview state or HTML.
- Never use native `<select>` without custom styling or break `body.vscode-light` theme support (`DESIGN.md`).

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| E02-REQ-04 | Render Control Center snapshot | Local CLI statuses (`claude`, `codex`, `agy`, `hermes`, `opencode`), MCP servers, and `LocalTelemetryService.summarize()` | Snapshot aggregates per-CLI runs/errors/tokens/versionWarning, per-MCP calls/opt-in, and disk usage; HTML has strict `nonce` CSP and `vscode-light` rules | Empty telemetry returns zeroed counts cleanly |
| E02-REQ-05 | Manage CLI & MCP settings | User sets active/default CLI, toggles MCP `telemetryOptIn`, or runs retention purge | Persists setting safely, refreshes snapshot, and re-renders DOM via `textContent` | Workspace MCP mutation blocked with warning if untrusted or Safe Mode active |

</frozen-after-approval>

## Code Map

- `extensions/tarot-core/src/views/aiToolsControlCenter.ts` (new) -- Pure `buildAiToolsControlCenterSnapshot()`, `buildAiToolsControlCenterHtml()`, and `openAiToolsControlCenter()` singleton webview panel with safe DOM rendering.
- `extensions/tarot-core/src/extension.ts` -- Register `tarot.aiTools.controlCenter` command passing `runtimeManager`, `mcpConfigService`, and `localTelemetryService`.
- `extensions/tarot-core/package.json`, `package.nls.json`, `package.nls.pt-br.json` -- Declare brand-agnostic `tarot.aiTools.controlCenter` command and l10n keys.
- `docs/PROJECT_CONTEXT.md` -- Document `AI Tools & MCP Control Center` and `LocalTelemetryService`.
- `extensions/tarot-core/src/test/aiToolsControlCenter.test.ts` (new) -- `node --test` unit tests for snapshot aggregation, strict `nonce` CSP, zero `innerHTML`, and Trust/Safe Mode guards.

## Tasks & Acceptance

**Execution:**
- [x] `extensions/tarot-core/src/views/aiToolsControlCenter.ts` -- Implement `buildAiToolsControlCenterSnapshot()`, `buildAiToolsControlCenterHtml()`, and `openAiToolsControlCenter()` with strict `nonce` CSP, safe `textContent` DOM updates, Dark/Light tokens, and Trust/Safe Mode checks -- Satisfies `E02-REQ-04`, `E02-REQ-05`, `INV-1`, `INV-4`, `OKR-2`.
- [x] `extensions/tarot-core/src/extension.ts`, `package.json`, `package.nls.json`, `package.nls.pt-br.json`, `docs/PROJECT_CONTEXT.md` -- Register `tarot.aiTools.controlCenter` command with 1:1 l10n parity and update docs -- Exposes Control Center (`E02-REQ-04`).
- [x] `extensions/tarot-core/src/test/aiToolsControlCenter.test.ts` -- Add `node --test` cases for snapshot aggregation, HTML CSP/security invariants, and Trust/Safe Mode blocking -- Proves `E02-REQ-04`, `E02-REQ-05`, `INV-1`, `INV-4`.

**Acceptance Criteria:**
- E02-REQ-04: WHEN a user opens the AI Tools Control Center, the webview shall display status, version, readiness, toggles, and local usage per tool.
- E02-REQ-05: WHEN a user toggles or updates a local AI tool or opted-in MCP server, Tarot IDE shall persist the local setting safely.

## Implementation Notes

## Plan Change Log

## Review Triage Log

### Pass 1 (Quick) — `high`: 1, `medium`: 2, `low`: 2, `false`: 0, `maybe-false`: 0
| Finding | Verdict | Route | Evidence |
|---|---|---|---|
| `updateMcpServerTelemetryOptIn` writes outside `.tarot/` and trusts webview `sourceFile`/`scope` | `high` | `patch` | Webview message supplied `sourceFile`/`scope` directly and could write to `.kiro/` or bypass `workspace` trust check. |
| `Set Default` offered for agents outside `tarot.agents.default` enum | `medium` | `patch` | `package.json` enum only allows `auto/claude/agy/codex/hermes`, whereas Control Center offered `Set Default` for ACP/custom agents too. |
| Concurrent open & panel-disposal race in `openAiToolsControlCenter` | `medium` | `patch` | `activePanel` assigned after `await` and `postRefresh` didn't re-check `activePanel` after `await`. |
| Pure-logic snapshot/HTML/MCP-update coupled to `vscode` import (`AD-3`) | `low` | `patch` | `aiToolsControlCenter.ts` imported `vscode` alongside pure helpers, forcing `vscodeViewTestShim` in tests. |
| Missing `l10n` bundle entries in `bundle.l10n.json` / `bundle.l10n.pt-br.json` | `low` | `patch` | New `vscode.l10n.t(...)` strings were not added to `l10n/bundle.l10n.json` and `l10n/bundle.l10n.pt-br.json`. |

## Design Notes

Pass initial state into the webview via a JSON `<script id="tarot-control-center-data" type="application/json" nonce="...">` element (escaping `<` as `\u003c`), and build all table/card rows client-side with `document.createElement` and `textContent` so `innerHTML` is never used (`AD-7`, `AGENTS.md` security invariant).

## Verification

**Commands:**
- `pnpm exec gulp compile-extension:tarot-core && node extensions/tarot-core/esbuild.mts` -- expected: exits 0.
- `node --test "extensions/tarot-core/out/test/aiToolsControlCenter.test.js" "extensions/tarot-core/out/test/localTelemetryService.test.js" "extensions/tarot-core/out/test/l10nBundles.test.js"` -- expected: all tests pass.
- `! rg -n "innerHTML|shell:\s*true" extensions/tarot-core/src extensions/tarot-core/media extensions/tarot-core/bin` -- expected: 0 matches.
- `! rg -n -i "kiro" extensions/tarot-core/package.json extensions/tarot-core/package.nls.json extensions/tarot-core/package.nls.pt-br.json extensions/tarot-core/media/ extensions/tarot-core/src/agents/agentCatalog.ts` -- expected: 0 matches.
- `git diff --name-only src/vs/` -- expected: empty.
