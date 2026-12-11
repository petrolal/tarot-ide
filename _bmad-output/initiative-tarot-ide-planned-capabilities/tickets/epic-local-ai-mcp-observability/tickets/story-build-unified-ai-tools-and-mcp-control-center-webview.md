---
id: 2
type: story
title: "Build unified AI Tools and MCP Control Center webview"
parent: epic-local-ai-mcp-observability
covers: [E02-REQ-04, E02-REQ-05]
okrs: [OKR-2]
invariants: [INV-1, INV-4]
context: [_bmad-output/ux-system-tarot-ide/DESIGN.md, _bmad-output/ux-system-tarot-ide/EXPERIENCE.md, _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md, extensions/tarot-core/src/views/visualConfigEditors.ts]
after: [1]
refined: true
hitl: false
risk: medium
---

# Build unified AI Tools and MCP Control Center webview

## Description

Developers open one editor webview to inspect health, version baselines, readiness, and local JSONL usage per CLI and opted-in MCP server and toggle or configure them safely.

## Requirements

- **E02-REQ-04 (OKR-2) — Unified AI Tools Control Center:** WHEN a user opens the AI Tools Control Center, the webview shall display status, version, readiness, toggles, and local usage per tool.
- **E02-REQ-05 — Tool management controls:** WHEN a user toggles or updates a local AI tool or opted-in MCP server, Tarot IDE shall persist the local setting safely.

## Verification

- **Input:** Aggregated statuses for `claude`, `codex`, `agy`, `hermes`, `opencode`/ACP, opted-in MCP servers, and `~/.tarot-ide/telemetry/` summaries.
- **Expected:** `node --test "extensions/tarot-core/out/test/**/*.test.js"` verifies Control Center model aggregation, safe enable/disable and model/effort persistence under Trust/Safe Mode, strict `nonce` CSP (zero `innerHTML`), and Dark/Light token support (`INV-1`, `INV-4`, `OKR-2`, `AD-7`).

## References

- parent — _bmad-output/initiative-tarot-ide-planned-capabilities/tickets/epic-local-ai-mcp-observability/epic-local-ai-mcp-observability.md
- design — _bmad-output/ux-system-tarot-ide/DESIGN.md
- design — _bmad-output/ux-system-tarot-ide/EXPERIENCE.md#information-architecture
- architecture — _bmad-output/arch-spine-tarot-ide/arch-spine-tarot-ide.md (AD-5, AD-7)
