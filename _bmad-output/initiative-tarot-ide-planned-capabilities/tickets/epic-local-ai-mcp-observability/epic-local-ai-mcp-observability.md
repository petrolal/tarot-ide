---
type: epic
title: "Local AI & MCP Observability"
parent: initiative-tarot-ide-planned-capabilities
covers:
  - CAP-3
  - CAP-4
okrs:
  - OKR-2
invariants:
  - INV-1
  - INV-4
sources:
  - _bmad-output/initiative-tarot-ide-planned-capabilities/initiative-tarot-ide-planned-capabilities.md
  - _bmad-output/prd-tarot-ide-planned-capabilities/prd-tarot-ide-planned-capabilities.md
companions:
  - _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md
  - _bmad-output/ux-system-tarot-ide/ux-system-tarot-ide.md
  - _bmad-output/ux-system-tarot-ide/DESIGN.md
  - _bmad-output/ux-system-tarot-ide/EXPERIENCE.md
refined: true
risk: low
---

# Local AI & MCP Observability

## Description

Capture local-only telemetry for local AI CLIs (`claude`, `codex`, `agy`, `hermes`, `opencode`/ACP) and user-opted MCP servers (`CAP-3`) into an append-only JSONL store under `~/.tarot-ide/telemetry/` with rolling 7–30 day retention and a 50–100 MB disk cap, and expose a unified **AI Tools & CLI Control Center** editor webview for health, config, and local observability (`CAP-4`, Option A).

## Outcome

Developers and team leads observe and control local AI tool and opted-in MCP server usage locally with zero external telemetry bytes (`OKR-2`).

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-2 | Local AI & MCP observability coverage (`BR-9`) | Partial / session-only | 100% of local CLI runs and opted-in MCP calls logged locally with 0 external bytes | Per-tool usage/status visible and controllable locally | Actionable local cost/latency/error budgets per CLI & MCP server | Local telemetry store tests + network audit on release build | S1, S2 |

## Invariants

- **INV-1 — Workspace Trust & Safe Mode Gate (`RULE-3`):** IF Workspace Trust is missing or Safe Mode is active, THEN Tarot IDE shall block external SDD writes.
- **INV-4 — Zero External Telemetry (`RULE-10`):** Tarot IDE shall store AI tool and MCP telemetry locally and emit zero telemetry to external servers.

## Requirements

- **E02-REQ-01 — Local CLI & MCP telemetry capture:** WHEN a local AI CLI or opted-in MCP server runs, `LocalTelemetryService` shall append an event to `~/.tarot-ide/telemetry/`.
- **E02-REQ-02 — Zero external telemetry:** Tarot IDE shall keep all AI and MCP telemetry local and emit zero bytes to external telemetry servers.
- **E02-REQ-03 — Bounded retention & rotation:** WHEN Tarot IDE starts or a session closes, `LocalTelemetryService` shall enforce 7–30 day retention and a 50–100 MB disk cap.
- **E02-REQ-04 (OKR-2) — Unified AI Tools Control Center:** WHEN a user opens the AI Tools Control Center, the webview shall display status, version, readiness, toggles, and local usage per tool.
- **E02-REQ-05 — Tool management controls:** WHEN a user toggles or updates a local AI tool or opted-in MCP server, Tarot IDE shall persist the local setting safely.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **S1** | Local JSONL telemetry store, CLI/MCP capture hooks, and bounded 7–30 day / 50–100 MB rotation | E02-REQ-01, E02-REQ-02, E02-REQ-03 | INV-1, INV-4 | OKR-2 |
| **S2** | Unified AI Tools & CLI Control Center editor webview with health, config, and local usage | E02-REQ-04, E02-REQ-05 | INV-1, INV-4 | OKR-2 |

## Done when

- Local AI CLI runs and opted-in MCP calls log to `~/.tarot-ide/telemetry/` with `0` external network emissions (`OKR-2` Passable/Good, `INV-4`).
- Rolling 7–30 day retention and 50–100 MB disk cap rotate and purge old `.jsonl`/log files on IDE startup or session close (`AD-5`).
- Unified **AI Tools & CLI Control Center** editor webview and local tool controls pass unit/integration tests under `node --test "extensions/tarot-core/out/test/**/*.test.js"`.

## Boundaries

- Non-goal: Sending any telemetry to external or vendor-operated servers, or using native SQLite dependencies (`AD-5`).
- Touch point: `extensions/tarot-core/src/telemetry/` *(new)* + `agents/` + `mcp/`.

## References

- parent — _bmad-output/initiative-tarot-ide-planned-capabilities/initiative-tarot-ide-planned-capabilities.md, section Capabilities
- prd — _bmad-output/prd-tarot-ide-planned-capabilities/prd-tarot-ide-planned-capabilities.md, section Epic map
- architecture — _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md, section AD-5
- design — _bmad-output/ux-system-tarot-ide/EXPERIENCE.md#key-flows
