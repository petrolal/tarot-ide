---
id: 1
type: story
title: "Capture and rotate local AI CLI and opted-in MCP telemetry"
parent: epic-local-ai-mcp-observability
covers: [E02-REQ-01, E02-REQ-02, E02-REQ-03]
okrs: [OKR-2]
invariants: [INV-1, INV-4]
context: [_bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md, extensions/tarot-core/src/agents/runtimeManager.ts, extensions/tarot-core/src/mcp/mcpConfigService.ts]
after: []
refined: true
hitl: false
risk: low
---

# Capture and rotate local AI CLI and opted-in MCP telemetry

## Description

Local AI CLI runs and opted-in MCP server calls append structured events to `~/.tarot-ide/telemetry/` with rolling 7–30 day retention, a 50–100 MB disk cap, and zero external emissions.

## Requirements

- **E02-REQ-01 — Local CLI & MCP telemetry capture:** WHEN a local AI CLI or opted-in MCP server runs, `LocalTelemetryService` shall append an event to `~/.tarot-ide/telemetry/`.
- **E02-REQ-02 — Zero external telemetry:** Tarot IDE shall keep all AI and MCP telemetry local and emit zero bytes to external telemetry servers.
- **E02-REQ-03 — Bounded retention & rotation:** WHEN Tarot IDE starts or a session closes, `LocalTelemetryService` shall enforce 7–30 day retention and a 50–100 MB disk cap.

## Verification

- **Input:** Simulated local AI CLI runs (`claude`, `codex`, `agy`, `hermes`, `opencode`) and opted-in vs. non-opted-in MCP calls, plus aged (>30d) and oversized (>100 MB) `.jsonl` fixture logs.
- **Expected:** `node --test "extensions/tarot-core/out/test/**/*.test.js"` passes pure-logic capture, opt-in filtering, zero external network sink, and startup/session-close rotation/purge assertions (`INV-1`, `INV-4`, `OKR-2`, `AD-3`, `AD-5`).

## References

- parent — _bmad-output/initiative-tarot-ide-planned-capabilities/tickets/epic-local-ai-mcp-observability/epic-local-ai-mcp-observability.md
- architecture — _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md (AD-5)
- design — _bmad-output/ux-system-tarot-ide/EXPERIENCE.md#key-flows
