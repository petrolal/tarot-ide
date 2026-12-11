---
title: 'Capture and rotate local AI CLI and opted-in MCP telemetry'
type: feature
ticket: 1
created: '2026-12-11'
status: built
baseline_revision: 'd3e4f59305c221840920084cbdb5a0f55451b50f'
route: full
route_source: auto
risk: low
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context:
  - _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md
  - extensions/tarot-core/src/agents/runtimeManager.ts
  - extensions/tarot-core/src/mcp/mcpConfigService.ts
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Traces:** E02-REQ-01, E02-REQ-02, E02-REQ-03, INV-1, INV-4, OKR-2

**Problem:** Tarot IDE has no persistent local-only telemetry store for local AI CLI runs or opted-in MCP calls, nor bounded log retention/rotation.

**Approach:** Implement a pure-logic `LocalTelemetryService` under `extensions/tarot-core/src/telemetry/localTelemetryService.ts` writing append-only JSONL under `~/.tarot-ide/telemetry/` with rolling 7–30 day retention and a 50–100 MB disk cap, wire capture/rotation into `agentPanelView.ts`, `mcpConfigService.ts`, and `extension.ts`, and verify with `node --test`.

## Boundaries & Constraints

**Always:**
- INV-1 (`RULE-3`): Respect Workspace Trust / Safe Mode; never read or execute untrusted workspace configs to alter global telemetry policy.
- INV-4 (`RULE-10`): Keep 100% of telemetry local under `~/.tarot-ide/telemetry/` with zero external network calls or external endpoints.
- `AD-1`, `AD-3`, `AD-5`, `AD-8`: Keep `localTelemetryService.ts` free of `vscode` imports and make zero `src/vs/` edits.

**Never:**
- Never build the Control Center webview or UI controls here (deferred to `2.2`).
- Never log raw API keys, tokens, secrets, or full user prompts/code payloads in telemetry events.
- Never use native SQLite dependencies (`AD-5`).

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| E02-REQ-01 | Capture CLI & opted-in MCP | Local CLI run (`claude`, `codex`, `agy`, `hermes`, `opencode`) and opted-in MCP call vs. non-opted-in MCP | Appends structured JSONL event for CLI and opted-in MCP; skips non-opted-in MCP | Write failure logs warning without crashing turn |
| E02-REQ-02 / INV-4 | Zero external telemetry | Normal capture + retention + summarize calls | All I/O targets `~/.tarot-ide/telemetry/` locally; 0 external network sinks | Missing dir created lazily with `recursive: true` |
| E02-REQ-03 | Bounded retention & cap | `.jsonl`/`.log` files older than 7–30 days or total size > 50–100 MB on startup/close | Purges expired files first, then oldest files until total size <= cap | Unreadable/locked file skipped cleanly |

</frozen-after-approval>

## Code Map

- `extensions/tarot-core/src/telemetry/localTelemetryService.ts` (new) -- Pure-logic `LocalTelemetryService` (`recordEvent`, `recordCliRun`, `recordMcpCall`, `enforceRetention`, `summarize`) using `~/.tarot-ide/telemetry/` JSONL files (no `vscode` import).
- `extensions/tarot-core/src/views/agentPanelView.ts` -- Record CLI run telemetry around `adapter.run(...)` (duration, agentId, outcome, zero prompts/secrets).
- `extensions/tarot-core/src/mcp/mcpConfigService.ts` -- Expose `isMcpServerTelemetryOptedIn()` helper respecting `disabledTools` / opt-in config.
- `extensions/tarot-core/src/extension.ts` -- Run `localTelemetryService.enforceRetention()` on activation and in `deactivate()` / session close.
- `extensions/tarot-core/src/test/localTelemetryService.test.ts` (new) -- `node --test` suite covering all I/O Matrix rows and summary aggregation.

## Tasks & Acceptance

**Execution:**
- [x] `extensions/tarot-core/src/telemetry/localTelemetryService.ts` -- Create pure-logic `LocalTelemetryService` writing daily `.jsonl` files under `~/.tarot-ide/telemetry/`, enforcing 7–30 day retention and 50–100 MB disk cap, and providing `summarize()` for `2.2` -- Satisfies `E02-REQ-01`–`E02-REQ-03`, `AD-3`, `AD-5`, `INV-4`.
- [x] `extensions/tarot-core/src/views/agentPanelView.ts` & `extensions/tarot-core/src/mcp/mcpConfigService.ts` -- Wire CLI run capture and opted-in MCP helper without logging prompts or secrets -- Connects runtime events to local store (`E02-REQ-01`, `INV-4`).
- [x] `extensions/tarot-core/src/extension.ts` -- Run `enforceRetention()` on extension startup and `deactivate()` -- Enforces bounded retention on startup/session close (`E02-REQ-03`).
- [x] `extensions/tarot-core/src/test/localTelemetryService.test.ts` -- Add `node --test` cases for capture, opt-in filtering, age/size rotation, and summary -- Proves `E02-REQ-01`–`E02-REQ-03` and `INV-4`.

**Acceptance Criteria:**
- E02-REQ-01: WHEN a local AI CLI or opted-in MCP server runs, `LocalTelemetryService` shall append an event to `~/.tarot-ide/telemetry/`.
- E02-REQ-02: Tarot IDE shall keep all AI and MCP telemetry local and emit zero bytes to external telemetry servers.
- E02-REQ-03: WHEN Tarot IDE starts or a session closes, `LocalTelemetryService` shall enforce 7–30 day retention and a 50–100 MB disk cap.

## Implementation Notes

## Plan Change Log

## Review Triage Log

### Pass 1 (Quick) — `high`: 0, `medium`: 2, `low`: 1, `false`: 0, `maybe-false`: 0
| Finding | Verdict | Route | Evidence |
|---|---|---|---|
| `extension.ts` `deactivate()` returns `void` and races with duplicate `Disposable` (`E02-REQ-03`) | `medium` | `patch` | `deactivate()` didn't return the `enforceRetention()` promise to VS Code Extension Host and fired concurrently with `context.subscriptions` disposable. |
| `agentPanelView.ts` `recordMcpCall` logs `'success'` when turn outcome is `'error'` | `low` | `patch` | `outcome: params.outcome === 'cancelled' ? 'cancelled' : 'success'` masks `'error'` turns on MCP call events. |
| Other `adapter.run(...)` call sites outside `agentPanelView.ts` lack telemetry | `medium` | `defer` | 10+ call sites (`multiRun`, `inlineEditService`, `crewCommands`, etc.) were outside Story 2.1's Code Map; deferred for follow-up instrumentation. |

## Design Notes

Use daily UTC date-stamped filenames (`events-YYYY-MM-DD.jsonl`) under `~/.tarot-ide/telemetry/` (customizable `baseDir` in constructor for tests) so age-based purging (`7–30` days, default `14`) and size-cap eviction (`50–100 MB`, default `75 MB`) work by statting and unlinking oldest files without rewriting active logs (`AD-5`, `AD-8`).

## Verification

**Commands:**
- `pnpm exec gulp compile-extension:tarot-core && node extensions/tarot-core/esbuild.mts` -- expected: exits 0.
- `node --test "extensions/tarot-core/out/test/**/*.test.js"` -- expected: all unit tests pass including `localTelemetryService.test.js`.
- `! rg -n "innerHTML|shell:\s*true" extensions/tarot-core/src extensions/tarot-core/media extensions/tarot-core/bin` -- expected: 0 matches.
- `git diff --name-only src/vs/` -- expected: empty.
