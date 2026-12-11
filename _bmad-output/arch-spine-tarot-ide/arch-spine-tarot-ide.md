---
title: "Tarot IDE — Architecture Spine"
template: arch-spine
label: "Architecture Spine"
version: 1.0.0
category: delivery
status: final
created: "2026-12-11"
updated: "2026-12-11"
sources:
  - "../prd-tarot-ide-planned-capabilities/prd-tarot-ide-planned-capabilities.md"
  - "../brd-tarot-ide/brd-tarot-ide.md"
  - "../../docs/PROJECT_CONTEXT.md"
  - "../../docs/UPSTREAM_SYNC.md"
---

# Tarot IDE — Architecture Spine

## Table of Contents

- [Context and inherited invariants](#context-and-inherited-invariants) — Driving PRD/BRD, OKRs, and brownfield VS Code fork baseline
- [Coupling radar](#coupling-radar) — Cross-epic signals across `E01`–`E03`
- [Design paradigm and boundaries](#design-paradigm-and-boundaries) — Extension-first modular architecture and dependency flow
- [AI and probabilistic boundaries](#ai-and-probabilistic-boundaries) — Deterministic gates around local BYOA CLIs and MCP
- [Invariants and decisions](#invariants-and-decisions) — Binding `AD-1` to `AD-8` rules
- [Consistency conventions](#consistency-conventions) — Cross-epic naming, cancellation, l10n, and testing defaults
- [Stack](#stack) — Verified runtime, build, and test toolchain versions
- [Structural seed and operations](#structural-seed-and-operations) — Build/verify gates, module scaffold, and core-entity ERD
- [Contract index](#contract-index) — Pointers to future `arch-epic` contracts
- [Capability map](#capability-map) — Mapping `E01`–`E03` to `tarot-core` modules and `AD-n`
- [Explicitly deferred decisions](#explicitly-deferred-decisions) — Choices left to each `arch-epic`
- [Open questions](#open-questions) — Unsettled spine questions

## Context and inherited invariants

This spine governs the Tarot IDE VS Code fork baseline and the three planned capabilities in [prd-tarot-ide-planned-capabilities.md](../prd-tarot-ide-planned-capabilities/prd-tarot-ide-planned-capabilities.md) and [brd-tarot-ide.md](../brd-tarot-ide/brd-tarot-ide.md), grounded in [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) and [UPSTREAM_SYNC.md](../../docs/UPSTREAM_SYNC.md).

- **Inherited OKRs:**
  - `OKR-1` (*In-place external SDD editing*): `Passable` = 100% of supported v1 SDD artifacts editable without corrupting non-Tarot files; `Good` = ≥ 90% workflow/crew parity.
  - `OKR-2` (*Local AI & MCP observability*): `Passable` = 100% of local CLI runs and opted-in MCP calls logged locally with `0` external bytes; `Good` = per-tool usage/status visible and controllable locally.
  - `OKR-3` (*Opt-in Tarot Account sync*): `Passable` = 100% offline/signed-out parity + clean opt-in sign-in; `Good` = preferences, status, plugins, and profile sync across 2+ machines.
- **Inherited Binary Invariants:** `INV-1` (*Workspace Trust & Safe Mode Gate*), `INV-2` (*Non-Bypassable Write Review*), `INV-3` (*Non-Forced SDD Migration*), `INV-4` (*Zero External Telemetry*), `INV-5` (*Signed-Out Parity*), `INV-6` (*Account Data Boundary*), plus BRD rules `RULE-1`–`RULE-11`.
- **Shared Nouns:** `SDD Workspace Adapter`, `SDD Artifact`, `Local Telemetry Event`, `MCP Server`, `Tarot Account`, `Sync Profile`.
- **Brownfield Conventions Ratified:** Extension-first isolation in `extensions/tarot-core/`, pure-logic modules decoupled from `vscode`, `CancellationToken` internally, `spawn(..., { shell: false })`, and centralized UI rebranding in `src/vs/nls.ts`.

## Coupling radar

Sweeping `Saved for this epic` notes across `E01`–`E03` surfaces four cross-cutting rails:

1. **Workspace Trust & Safe Mode Gate (`E01`, `E02`):** Both external SDD writes (`E01`) and local AI/MCP execution/telemetry (`E02`) must query `trustService` / `isTarotSafeModeActive()` before loading or executing workspace artifacts.
2. **File-Write Review & Checkpoint Rail (`E01`):** Any agent-initiated edit to an external SDD artifact must flow through `review/fileWriteReviewGate.ts` and `checkpoints/`, never bypassing the gate.
3. **Local Telemetry Emission Hook (`E02` + `agents/` + `mcp/`):** Local AI CLI adapters (`agents/adapters/`) and MCP client calls (`mcp/`) emit structured events into a single local telemetry sink (`E02`).
4. **Auth & Credential Storage (`E03`):** Account tokens live in VS Code `SecretStorage` via `vscode.AuthenticationProvider`; `E03` must never alter `E01` or `E02` offline execution paths.

## Design paradigm and boundaries

Tarot IDE follows an **Extension-First Modular Monolith** on top of a **Minimal-Diff Upstream Fork** (`Code - OSS 1.150.0`):

- **Upstream Core (`src/vs/`):** Owns the workbench shell, Monaco editor, native Extension Host, and minimal UI contributions (`contrib/{tarotSpecStepper,tarotReview}/`) that cannot be expressed via the Extension API.
- **Tarot Core Extension (`extensions/tarot-core/`):** Owns all BYOA orchestration, SDD workflows, interop adapters, local telemetry, permissions, MCP, crew, and account sync. Pure domain logic lives in `vscode`-free modules; VS Code wiring lives in thin service/view adapters.
- **VS Code Fork Best Practices Enforced:**
  - Never delete upstream `extensions/copilot/`, `extensions/theme-*`, or `src/vs/sessions/` (protects `pnpm-lock.yaml` and upstream merges).
  - Centralize UI string rebranding in `src/vs/nls.ts` (`_rebrandMessage`).
  - Keep `product.json` Open VSX-only with `enableTelemetry: false` and zero Microsoft/Copilot endpoints.
  - Minimize `enabledApiProposals` (currently only `terminalQuickFixProvider`).

```mermaid
flowchart TB
    subgraph Core["Upstream Fork Core (src/vs/ — Minimal Diff)"]
        WB["Workbench, Monaco & Extension Host"]
        NLS["src/vs/nls.ts (_rebrandMessage)"]
        CONTRIB["contrib/{tarotSpecStepper,tarotReview}"]
    end

    subgraph Ext["extensions/tarot-core/ (90%+ Features)"]
        PURE["Pure Domain Logic (no vscode import)"]
        ADAPT["BYOA & Interop Adapters (claude, codex, agy, ACP, SDD)"]
        GATES["Safety Gates (trustService, policyEngine, fileWriteReviewGate)"]
        TEL["Local Telemetry Store (~/.tarot-ide/telemetry/)"]
        AUTH["Tarot AuthenticationProvider (SecretStorage)"]
    end

    WB --> Ext
    ADAPT --> GATES
    ADAPT --> TEL
    PURE --> ADAPT
    AUTH -.->|"Opt-in HTTPS (E03)"| BACK["Tarot Account Backend"]
```

## AI and probabilistic boundaries

- **Deterministic Authority:** Authentication (`E03`), permission evaluation (`policyEngine.ts`, `shellParser.ts`), Workspace Trust/Safe Mode checks, file-write review gates (`fileWriteReviewGate.ts`), checkpoint snapshots, SDD file writes (`E01`), and local telemetry persistence (`E02`) execute 100% deterministically in TypeScript.
- **Probabilistic Boundary:** Only local BYOA CLI invocations (`AgentAdapter` for `claude`, `codex`, `agy`, ACP) are non-deterministic. Model IDs and reasoning effort stay user-configurable rather than hardcoded.
- **Prompt-Injection & Side-Effect Guard:** External SDD files (`E01`) and MCP tool outputs (`E02`) are untrusted inputs in untrusted workspaces (`INV-1`). In-place external SDD edits by an agent pass through `fileWriteReviewGate` (`INV-2`), and repo-versioned agent configs may only declare `deny`/`ask` rules (`RULE-4`).

## Invariants and decisions

### AD-1 — Extension-First VS Code Fork Boundary `[ADOPTED]`
- **Binds:** `all`
- **Prevents:** Merge conflicts across `src/vs/` during `microsoft/vscode` upstream syncs.
- **Rule:** Implement ≥ 90% of Tarot functionality in `extensions/tarot-core/` (or sibling `extensions/tarot-*`); edit `src/vs/` only when impossible via the Extension API, and record every `src/vs/` diff in [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) §4 and [UPSTREAM_SYNC.md](../../docs/UPSTREAM_SYNC.md).
- **Why:** Keeps upstream `1.150.x+` rebases predictable and isolates Tarot's blast radius.

### AD-2 — Upstream Sync & Core Preservation Protocol `[ADOPTED]`
- **Binds:** `all`
- **Prevents:** Broken `pnpm-lock.yaml`, accidental Microsoft endpoint restoration, or license drift.
- **Rule:** Never commit directly to `main`, never delete `extensions/copilot/`, `extensions/theme-*`, or `src/vs/sessions/`, and always re-verify `product.json` (`Open VSX`, `enableTelemetry: false`, `GPL-3.0`) after upstream merges.

### AD-3 — Pure-Logic Domain Core Without `vscode` Imports `[ADOPTED]`
- **Binds:** `all`
- **Prevents:** Slow Extension Host test loops and tight coupling to VS Code runtime globals.
- **Rule:** Parsers, SDD adapters (`E01`), policy/path guards, telemetry aggregators (`E02`), and sync diffing (`E03`) must not import `vscode` so they run directly under `node --test`.

### AD-4 — External SDD Adapter Registry with `.tarot/` Precedence `[ADOPTED]`
- **Binds:** `E01`
- **Prevents:** Destructive overwrites of external SDD repos or forced migrations (`INV-3`).
- **Rule:** Implement an `SddWorkspaceAdapter` interface in `extensions/tarot-core/src/interop/` supporting `.tarot/` (highest precedence) and v1 external SDD adapters (`BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, `Kiro`), routing all agent writes through `trustService` (`INV-1`) and `fileWriteReviewGate` (`INV-2`).

### AD-5 — Append-Only Local JSONL Telemetry Store `[ADOPTED]`
- **Binds:** `E02`
- **Prevents:** Native SQLite build/ABI failures across Electron/Linux/Windows and external telemetry leakage (`INV-4`).
- **Rule:** Store local AI CLI and opted-in MCP telemetry as append-only `.jsonl` files under `~/.tarot-ide/telemetry/` (matching Crew's `ledger.jsonl` pattern), with a rolling 7–30 day retention policy and a 50–100 MB hard disk cap that rotates and purges older files on IDE startup or session close, with zero external network sinks.

### AD-6 — `vscode.AuthenticationProvider` + `SecretStorage` for Tarot Account `[ADOPTED]`
- **Binds:** `E03`
- **Prevents:** Patching `src/vs/workbench/services/accounts/` and blocking offline/signed-out IDE usage (`INV-5`).
- **Rule:** Implement Tarot Account authentication via VS Code's standard `AuthenticationProvider` API and `SecretStorage` inside `extensions/tarot-core/`, syncing only profile, preferences, status, and plugin metadata (`INV-6`).

### AD-7 — Process Execution & Webview Security Boundary `[ADOPTED]`
- **Binds:** `all`
- **Prevents:** Command injection, symlink escapes, and XSS in webviews.
- **Rule:** Spawn all CLIs/MCPs with `spawn(bin, args, { shell: false })` + process-group kill (`SIGTERM` → `SIGKILL`), enforce `pathGuard` (`fs.realpath`), and render webviews with strict `nonce` CSP and zero `innerHTML` from LLM/CLI output.

### AD-8 — Code Simplicity, Fork Hygiene & SDD Lifecycle Parity
- **Binds:** `all`
- **Prevents:** Over-engineered abstractions, `src/vs/` merge-conflict sprawl, and inconsistent workflow lifecycles.
- **Rule:** Keep modules small, boring, and single-purpose inside `extensions/tarot-core/`; never touch `src/vs/` or add `enabledApiProposals` when the standard VS Code Extension API suffices; and preserve Tarot's unified Spec-Driven Development lifecycle (`Requirements -> Design -> Tasks -> Supervised Execution -> Diff Review & Checkpoints`) across `.tarot/` and external SDD adapters (`E01`).

## Consistency conventions

| Concern | Convention |
| --- | --- |
| **Language Split** | Code, identifiers, technical comments, and commits in **English**; UI chrome in **English** via `vscode.l10n.t()` / `package.nls.json`; `docs/` in **PT-BR** (`README.md` in English); `.tarot/` agent templates in **PT-BR** |
| **Cancellation** | `CancellationToken` / `CancellationTokenSource` internally; adapt `AbortSignal` only at native/third-party boundaries |
| **Brand Neutrality** | Zero third-party proprietary IDE names (`"Kiro"`) in `package.json`, `package.nls.json`, `agentCatalog.ts`, CSS, or `.tarot/` |
| **Permissions Storage** | Out of repo only (`~/.tarot/settings/permissions.yaml`, `~/.tarot-ide/workspace-roots/<hash>/permissions.yaml`); repo agent configs allow `deny`/`ask` only |
| **Testing** | Pure logic tested via `node --test "extensions/tarot-core/out/test/**/*.test.js"`; UI/workbench flows via Playwright E2E |
| **Code Simplicity & Fork Hygiene** | Small, single-purpose modules with shallow nesting; zero `src/vs/` edits or new `enabledApiProposals` when Extension API suffices |
| **SDD Lifecycle Parity** | All SDD adapters (`E01`) map onto Tarot's unified lifecycle: `Requirements -> Design -> Tasks -> Execution -> Diff Review & Checkpoints` |

## Stack

| Name | Version / Pin | Source |
| --- | --- | --- |
| **Upstream Base** | `Code - OSS 1.150.0` | `package.json` |
| **Electron** | `43.8.13` | `package.json` (`nativeBuild.target`) |
| **Node.js** | `24.22.3` | `.nvmrc` |
| **Package Manager** | `pnpm@12.16.0` (`npm` blocked via `preinstall.ts`) | `package.json` |
| **Extension Host Target** | `vscode ^1.100.0` (`TypeScript ES2024`, `esbuild`) | `extensions/tarot-core/package.json` |
| **Unit & E2E Testing** | `node --test` + `Playwright` | `extensions/tarot-core/package.json` |

## Structural seed and operations

- **Fast Extension Loop:** `pnpm exec gulp compile-extension:tarot-core && node extensions/tarot-core/esbuild.mts`
- **Unit Verification:** `node --test "extensions/tarot-core/out/test/**/*.test.js"`
- **Core (`src/vs/`) Verification:** `node build/next/index.ts transpile && pnpm run typecheck-client && pnpm run compile-tarot`
- **Security & Brand Gates:** Zero matches for `innerHTML|shell:\s*true` in `extensions/tarot-core/{src,media,bin}` and zero `"kiro"` in production manifests/catalogs.
- **Release Packaging:** Linux x64 `.deb`/`.rpm` (`tarot-release.yml` + smoke test), Windows x64 `.zip` (Preview pending code-signing secrets).

### Core-Entity Relationships

```mermaid
erDiagram
    WORKSPACE ||--o{ SDD_ADAPTER : "detected via"
    SDD_ADAPTER ||--o{ SDD_ARTIFACT : "reads/writes"
    WORKSPACE ||--o{ TELEMETRY_EVENT : "records locally"
    MCP_SERVER ||--o{ TELEMETRY_EVENT : "emits when opted-in"
    TAROT_ACCOUNT ||--o| SYNC_PROFILE : "syncs opt-in"
```

## Contract index

| Contract | Status | Owning Epic | Canonical Path |
| --- | --- | --- | --- |
| `SddWorkspaceAdapter` & Migration Contract | Planned | `E01` | *To be created in `arch-epic` for `E01`* |
| `LocalTelemetryEvent` & Control API | Planned | `E02` | *To be created in `arch-epic` for `E02`* |
| `TarotAccountSync` & Auth Provider Contract | Planned | `E03` | *To be created in `arch-epic` for `E03`* |

## Capability map

| Epic | Capabilities | Target Module Location | Governing Decisions & Conventions |
| --- | --- | --- | --- |
| **E01: External SDD Coexistence & Migration** | `CAP-1`, `CAP-2` | `extensions/tarot-core/src/interop/` + `specs/` | `AD-1`, `AD-3`, `AD-4`, `AD-7`, `INV-1`–`INV-3` |
| **E02: Local AI & MCP Observability** | `CAP-3`, `CAP-4` | `extensions/tarot-core/src/telemetry/` *(new)* + `agents/` + `mcp/` | `AD-1`, `AD-3`, `AD-5`, `AD-7`, `INV-1`, `INV-4` |
| **E03: Opt-In Tarot Account & Profile Sync** | `CAP-5` | `extensions/tarot-core/src/account/` *(new)* | `AD-1`, `AD-3`, `AD-6`, `INV-5`, `INV-6` |

## Explicitly deferred decisions

- **E01 (`arch-epic`):** Exact schema mapping per external SDD framework (`BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, `Kiro`), Workspace Trust write-allowlist, conflict handling during `.tarot/` migration, and UI stepper bindings.
- **E02 (`arch-epic`):** Exact default within the 7–30 day retention window and 50–100 MB disk cap, redaction patterns for CLI args/MCP payloads, and observability panel layout.
- **E03 (`arch-epic` — Backlog / No deadline):** Tarot Account backend REST/OAuth endpoints, device-code vs. OAuth PKCE flow, and three-way merge/conflict policy for preferences and plugins.

## Open questions

- *None blocking `E01` or `E02`; `E03` (Tarot Account backend API) remains in the backlog with no deadline yet.*
