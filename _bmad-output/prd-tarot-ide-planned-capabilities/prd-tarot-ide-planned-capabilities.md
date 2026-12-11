---
title: "Tarot IDE — Planned Capabilities PRD (BR-8–BR-10)"
template: prd
label: "Initiative PRD"
version: 1.5.0
status: final
created: "2026-12-11"
updated: "2026-12-11"
sources:
  - "../brd-tarot-ide/brd-tarot-ide.md"
  - "../../docs/PROJECT_CONTEXT.md"
---

# Tarot IDE — Planned Capabilities PRD (BR-8–BR-10)

## Table of Contents

- [Problem and users](#problem-and-users) — Who hurts today and what this initiative solves
- [OKRs](#okrs) — Three-band success targets and counter-metrics
- [Scope and non-goals](#scope-and-non-goals) — In now, later, never, and existing-product impact
- [Invariants](#invariants) — Binary rules every epic inherits (`INV-1` to `INV-7`)
- [Shared nouns and seams](#shared-nouns-and-seams) — Cross-epic domain nouns and external boundaries
- [Journeys](#journeys) — End-to-end user capability flows (`UJ-1` to `UJ-3`)
- [Capabilities Matrix](#capabilities-matrix) — Mapping `CAP-1`–`CAP-6` to `E01`–`E03` and OKRs
- [Epic map](#epic-map) — Shippable vertical slices (`E01` to `E03`)
- [Deferred decisions and risks](#deferred-decisions-and-risks) — Open questions (`OQ-1` to `OQ-4`) and initiative risks

## Problem and users

*For the maintainer, OSS contributors, and coding agents; grounded in [brd-tarot-ide.md](../brd-tarot-ide/brd-tarot-ide.md) (`BR-8`–`BR-10`, `RULE-9`–`RULE-11`) and [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md).*

Tarot IDE already delivers local BYOA orchestration and `.tarot/` Spec-Driven Development, but three adoption and governance gaps remain:

1. **External SDD friction (`BR-8`):** Teams arriving with repositories already using BMAD, GitHub Spec Kit, OpenSpec, Superpowers, or Kiro must either maintain them outside Tarot IDE or manually convert them, because Tarot currently treats external configs as read-only fallbacks.
2. **Local AI & MCP blind spots (`BR-9`):** Developers and team leads running multiple local AI CLIs and MCP servers lack local-only usage visibility and management controls, while external telemetry remains strictly banned.
3. **Device & profile portability (`BR-10`):** Developers working across machines cannot optionally sync their Tarot preferences, status, plugins, and profile info without manual file copying.

**Primary users:** Solo/professional developers and engineering teams adopting Tarot IDE on brownfield repositories (`[ASSUMPTION: Teams with existing SDD repos and multi-CLI/MCP setups feel this friction worst]`). **Non-users:** Teams seeking cloud-hosted LLM proxying, forced cloud accounts, or vendor-collected usage analytics.

## OKRs

*Objective: Make Tarot IDE immediately usable on existing SDD repositories, locally observable for AI/MCP usage, and optionally portable across devices without breaking local-first privacy.*

| ID | Measure | Current | Passable (Floor) | Good (Target) | Excellent (Stretch) | Measurement & Timing | Epics |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **OKR-1** | **In-place external SDD editing success rate** (`BR-8`) | 0% (read-only) | `[ASSUMPTION: 100% of supported v1 SDD artifacts editable without corrupting non-Tarot files]` | `[ASSUMPTION: >= 90% of workflows/crew actions operate identically on external SDD & .tarot/]` | `[ASSUMPTION: Zero-config detection + optional 1-click .tarot/ migration with 0 data loss]` | Automated integration suite + migration round-trip tests at release gate | `E01` |
| **OKR-2** | **Local AI & MCP observability coverage** (`BR-9`) | Partial / session-only | `[ASSUMPTION: 100% of local CLI runs and opted-in MCP calls logged locally with 0 external bytes]` | `[ASSUMPTION: Per-tool usage/status visible and controllable locally]` | `[ASSUMPTION: Actionable local cost/latency/error budgets per CLI & MCP server]` | Local telemetry store tests + network audit on release build | `E02` |
| **OKR-3** | **Opt-in Tarot Account sync reliability** (`BR-10`) | 0% (not built) | `[ASSUMPTION: 100% offline/signed-out parity + clean opt-in sign-in]` | `[ASSUMPTION: Preferences, status, plugins, and profile sync cleanly across 2+ machines]` | `[ASSUMPTION: Deterministic conflict resolution with zero lost local overrides]` | Account sync integration tests + signed-out parity suite at release gate | `E03` |

### Counter-metrics

- **External network leakage (`BR-2`, `RULE-10`):** Keeps **OKR-2** and **OKR-3** honest — external telemetry endpoints remain `0` across all builds, and signed-out usage makes `0` calls to the Tarot account backend.
- **Unintended external writes (`RULE-3`, `RULE-8`):** Keeps **OKR-1** honest — `0` writes occur in untrusted workspaces or outside declared external SDD artifact paths.

## Scope and non-goals

- **In now:**
  - In-place detection, maintenance, and editing of supported external SDD frameworks (`E01`, `BR-8`).
  - Optional secondary migration from supported external SDD frameworks to `.tarot/` (`E01`, `BR-8`).
  - Local-only telemetry collection, inspection, and management controls for local AI CLIs and user-opted MCP servers (`E02`, `BR-9`).
  - Opt-in Tarot Account sign-in and sync for profile info, preferences, status, and plugins against the Tarot-operated backend (`E03`, `BR-10`).
- **Later:**
  - Additional community SDD adapters beyond the initial v1 set *(when requested by users)*.
  - Team-shared local telemetry export bundles or organization-wide Tarot Account policy presets *(when enterprise adoption demands it)*.
- **Never:**
  - Forced migration away from a user's existing SDD framework.
  - External telemetry, cloud LLM proxying, or Microsoft/GitHub account lock-in.
  - Uploading user code, prompts, or local AI/MCP telemetry to the Tarot account backend.

### Existing Product Impact

| Area | Stays As Is | Changes | Added | Must Not Change |
| --- | --- | --- | --- | --- |
| **`.tarot/` Core** | `.tarot/` remains first-class & highest precedence | Interop layer gains SDD write adapter for `RULE-9` | Secondary migration command (`external SDD -> .tarot/`) | Never break existing `.tarot/` specs, steering, hooks, or crew |
| **Telemetry & Privacy** | `enableTelemetry: false`, zero external endpoints | Session/MCP tracking feeds local observability store | Local AI & opted-in MCP telemetry store + controls | Zero bytes sent to external telemetry servers |
| **Accounts & Plugins** | Signed-out / offline IDE works completely | Settings/plugin lifecycle supports optional remote sync | Opt-in Tarot Account client & profile/plugin sync | Never require an account or upload code/prompts |

## Invariants

- **INV-1 — Workspace Trust & Safe Mode Gate (`RULE-3`):** IF Workspace Trust is missing or Safe Mode is active, THEN Tarot IDE shall block external SDD writes.
- **INV-2 — Non-Bypassable Write Review (`RULE-5`):** Tarot IDE shall route every agent-initiated edit to an external SDD artifact through `fileWriteReviewGate` and checkpoint protection.
- **INV-3 — Non-Forced SDD Migration (`RULE-9`):** Tarot IDE shall allow full maintenance of supported external SDD frameworks in place without requiring migration to `.tarot/`.
- **INV-4 — Zero External Telemetry (`RULE-10`):** Tarot IDE shall store AI tool and MCP telemetry locally and emit zero telemetry to external servers.
- **INV-5 — Signed-Out Parity (`RULE-11`):** Tarot IDE shall preserve full local IDE, BYOA, SDD, and MCP functionality when signed out or offline.
- **INV-6 — Account Data Boundary (`RULE-11`):** Tarot IDE shall sync only profile info, preferences, status, and plugins, excluding code, prompts, and local telemetry.
- **INV-7 — Read-Only External Skill Boundary (`RULE-12`):** Tarot IDE shall treat external skill directories as read-only fallbacks behind `.tarot/` and block workspace skills without Workspace Trust.

## Shared nouns and seams

| Noun | Definition | Major States | Record Owner |
| --- | --- | --- | --- |
| **SDD Workspace Adapter** | Abstraction over `.tarot/` or an external SDD layout (`BMAD`, `Lightweight SDD`, `GitHub Specs`) | `detected` &rarr; `active` &rarr; `migrated` | Tarot Interop / Spec Service |
| **SDD Artifact** | Spec, epic, story, or task document managed by Tarot workflows and crew | `draft` &rarr; `reviewed` &rarr; `verified` | Workspace filesystem (`.tarot/` or external SDD path) |
| **Local Telemetry Event** | Structured local record of a local AI CLI or opted-in MCP invocation | `recorded` &rarr; `aggregated` &rarr; `pruned` | Local Tarot telemetry store (`~/.tarot-ide/`) |
| **MCP Server** | User-configured local or remote Model Context Protocol server | `configured` &rarr; `opted-in` &rarr; `disabled` | `.tarot/settings/mcp.json` / user settings |
| **Tarot Account** | Optional user identity on the Tarot-operated backend | `signed-out` &rarr; `authenticated` &rarr; `syncing` | Tarot Account Backend + local `SecretStorage` |
| **Sync Profile** | Portable bundle of preferences, status, plugins, and profile metadata | `local-only` &rarr; `synced` &rarr; `conflict` | Tarot Account Backend / local cache |
| **Agent Skill** | Reusable agent instruction skill (`source`: `tarot \| agents \| claude \| codex \| kiro \| power`; `scope`: `workspace \| global \| power`) | `discovered` &rarr; `active` &rarr; `shadowed` | `.tarot/` or read-only external skill dir |

### External Seams

```mermaid
flowchart LR
    IDE["Tarot IDE Core & Extensions"] -->|"In-place read/write (INV-1, INV-2)"| SDD["External SDD Files (_bmad, GitHub Specs, etc.)"]
    IDE -->|"Local-only events (INV-4)"| TEL["Local Telemetry Store (~/.tarot-ide)"]
    IDE -->|"Opted-in tool calls"| MCP["Local AI CLIs & MCP Servers"]
    IDE -->|"Opt-in HTTPS sync (INV-5, INV-6)"| ACC["Tarot Account Backend"]
```

## Journeys

- **UJ-1 — Maintain an Existing SDD Project (`E01`):** A developer opens a trusted repository already using BMAD or GitHub Specs &rarr; Tarot IDE detects the external SDD framework &rarr; the developer edits specs, runs workflows, and dispatches crew in place through Tarot extensions &rarr; optionally, the developer triggers secondary migration to `.tarot/` with checkpoint safety.
- **UJ-2 — Observe & Control Local AI & MCP Usage (`E02`):** A developer runs local AI CLIs and opts into MCP servers &rarr; Tarot IDE records local-only usage events &rarr; the developer inspects local usage, errors, and status and toggles or throttles opted-in tools without any external telemetry leaving the machine.
- **UJ-3 — Opt-In Tarot Account Sync (`E03`):** A developer chooses to sign into their Tarot Account &rarr; Tarot IDE syncs profile info, preferences, status, and plugins with the Tarot backend &rarr; on a second machine, signing in restores the developer's setup while keeping code, prompts, and local telemetry local.

## Capabilities Matrix

| ID | Capability | Owning Epics | OKRs Moved |
| --- | --- | --- | --- |
| **CAP-1** | External SDD Framework Detection & In-Place Editing | `E01` | `OKR-1` |
| **CAP-2** | Optional Non-Destructive External SDD Migration to `.tarot/` | `E01` | `OKR-1` |
| **CAP-3** | Local-Only AI CLI & Opted-In MCP Telemetry Collection | `E02` | `OKR-2` |
| **CAP-4** | Unified AI Tools & MCP Control Center (Health, Config & Local Usage) | `E02` | `OKR-2` |
| **CAP-5** | Opt-In Tarot Account Auth & Profile/Preferences/Plugin Sync | `E03` | `OKR-3` |
| **CAP-6** | Multi-Tool Agent Skill Discovery & Source Badges | `E01` | `OKR-1` |

## Epic map

### E01: External SDD Coexistence & Migration
- **Owns:** `CAP-1`, `CAP-2`, `CAP-6`
- **Delivers:** Detection and in-place editing of supported external SDD frameworks via Tarot workflows, crew, and extensions, plus secondary migration to `.tarot/` for developers on brownfield repos.
- **Done when:** Supported external SDD repos run through Tarot workflows/crew in place under `INV-1`–`INV-3`, and optional migration produces valid `.tarot/` artifacts without data loss.
- **Moves:** `OKR-1`
- **Dependencies:** None (first epic candidate).
- *Saved for this epic:* Support BMAD, GitHub Spec Kit, OpenSpec, Superpowers, and Kiro; migration to `.tarot/` is second priority behind in-place maintenance (`BR-8` / `RULE-9`). For `CAP-6` (`INV-7`), discover skills with precedence `global external < global .tarot < powers < workspace external < workspace .tarot`, render `/${id} · <source>` tree badges (`external` for legacy dirs), and expose `MarkdownString` tooltips showing shadowed sources.

### E02: Local AI & MCP Observability
- **Owns:** `CAP-3`, `CAP-4`
- **Delivers:** Local-only telemetry capture, inspection, and management controls for local AI CLIs and user-opted MCP servers for developers and team leads.
- **Done when:** All local AI CLI and opted-in MCP server calls are observable and manageable locally with `0` external telemetry emissions (`INV-4`).
- **Moves:** `OKR-2`
- **Dependencies:** None (can run in parallel with `E01`).
- *Saved for this epic:* Covers local AI tools (`Claude`, `Codex`, `Agy`, `Hermes`, `OpenCode`/ACP), opted-in MCP servers, and future local tools (`BR-9` / `RULE-10`); rolling 7–30 day retention + 50–100 MB disk cap, rotating/purging `.jsonl`/logs on IDE startup or session close; delivered via a unified AI Tools & CLI Control Center editor webview (binary path, version vs. baseline, auth/env readiness, enable/disable toggle, default model/effort, local JSONL usage/error counts) with lightweight sidebar status (`Option A`). Smart fallback routing profiles (`Option C`) parked as fast-follow.

### E03: Opt-In Tarot Account & Profile Sync
- **Owns:** `CAP-5`
- **Delivers:** Opt-in Tarot Account sign-in and bidirectional sync of user profile info, preferences, status, and plugins with the Tarot-operated backend.
- **Done when:** Signed-in users sync profile, preferences, status, and plugins across machines while signed-out/offline users retain 100% parity (`INV-5`, `INV-6`).
- **Moves:** `OKR-3`
- **Dependencies:** Tarot Account backend API contract (`OQ-3`).
- *Saved for this epic:* Account model inspired by GitHub profiles, dedicated to Tarot; backend developed separately by maintainer (`BR-10` / `RULE-11`). Kept in backlog with no deadline yet.

**Recommended first epic:** Start with **E01 (External SDD Coexistence & Migration)** or **E02 (Local AI & MCP Observability)** because both are 100% local and independent of the external Tarot Account backend (`OQ-3`).

## Deferred decisions and risks

| ID | Decision / Open Question | Owner | Needed By |
| --- | --- | --- | --- |
| **OQ-1** | Workspace Trust path-write allowlist for the v1 SDD adapters (`BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, `Kiro`) | Project Maintainer | `E01` Epic Inception |
| **OQ-2** | Redaction rules for local AI/MCP logs (retention settled: 7–30 days + 50–100 MB cap, purge on startup/session close) | Project Maintainer | `E02` Epic Inception |
| **OQ-3** | Tarot Account backend API contract, auth flow, and sync conflict policy *(Backlog — no deadline yet)* | Project Maintainer | `E03` Epic Inception |
| **OQ-4** | Confirm three-band OKR targets (`Passable` / `Good` / `Excellent`) for `OKR-1`–`OKR-3` | `[ASSUMPTION: Project Maintainer]` | Before `E01`–`E03` slicing |

### Initiative Risks

- **External SDD format drift:** Upstream SDD tools (e.g., BMAD or GitHub Specs) may evolve schemas; mitigate with versioned adapter detection and non-destructive fallbacks.
- **Telemetry bloat:** Unbounded local AI/MCP logs could degrade disk or UI performance; mitigate with bounded local retention and rotation.
- **Backend readiness coupling:** `E03` depends on the maintainer's Tarot Account backend; mitigate by isolating `E03` behind `INV-5` (signed-out parity) so `E01` and `E02` ship independently.
