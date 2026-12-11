# Tarot IDE — Architecture Spine

## Purpose

Define the binding architectural invariants, fork boundaries, security gates, and capability structure for Tarot IDE (`Code - OSS 1.150.0` fork on `tarot-main`), governing `extensions/tarot-core/` and minimal `src/vs/` contributions.

## Requirements

### Requirement: Extension-First VS Code Fork Boundary (AD-1)
Tarot IDE SHALL implement at least 90% of new functionality in `extensions/tarot-core/` (or sibling `extensions/tarot-*`), editing `src/vs/` only when impossible via the Extension API and recording every `src/vs/` diff in `docs/PROJECT_CONTEXT.md` and `docs/UPSTREAM_SYNC.md`.

#### Scenario: New feature implementation
- **WHEN** a new capability is added to Tarot IDE
- **THEN** it is implemented in `extensions/tarot-core/` unless the VS Code Extension API cannot express it
- **AND** any `src/vs/` change is minimized and documented in `docs/PROJECT_CONTEXT.md` and `docs/UPSTREAM_SYNC.md`

### Requirement: Upstream Sync and Core Preservation Protocol (AD-2)
Tarot IDE SHALL preserve upstream `microsoft/vscode` sync integrity by never committing directly to `main`, never deleting `extensions/copilot/`, `extensions/theme-*`, or `src/vs/sessions/`, and keeping `product.json` Open VSX-only with `enableTelemetry: false`.

#### Scenario: Upstream merge or product configuration update
- **WHEN** upstream changes are merged or `product.json` is updated
- **THEN** `main` remains an untouched upstream mirror and work occurs on `tarot-main` or feature branches
- **AND** `product.json` retains `enableTelemetry: false`, Open VSX endpoints, and zero Microsoft/Copilot telemetry endpoints

### Requirement: Pure-Logic Domain Core Without VS Code Imports (AD-3)
Pure domain logic modules—including parsers, SDD adapters (`E01`), policy/path guards, telemetry aggregators (`E02`), and sync diffing (`E03`)—SHALL NOT import `vscode`, enabling direct unit execution under `node --test`.

#### Scenario: Unit testing pure domain modules
- **WHEN** `node --test "extensions/tarot-core/out/test/**/*.test.js"` runs
- **THEN** pure domain modules execute without requiring a VS Code Extension Host runtime

### Requirement: External SDD Adapter Registry with `.tarot/` Precedence (AD-4)
Tarot IDE SHALL provide an `SddWorkspaceAdapter` interface in `extensions/tarot-core/src/interop/` supporting `.tarot/` (highest precedence) and v1 external SDD frameworks (`BMAD`, `GitHub Spec Kit`, `OpenSpec`, `Superpowers`, `Kiro`), routing all agent-initiated writes through `trustService` (`INV-1`) and `fileWriteReviewGate` (`INV-2`).

#### Scenario: Workspace with external SDD artifacts
- **WHEN** a trusted workspace contains external SDD artifacts and no overriding `.tarot/` artifact
- **THEN** the adapter enables in-place reading and editing without forcing migration to `.tarot/`
- **AND** every agent-initiated write passes through `trustService` and `fileWriteReviewGate`

### Requirement: Append-Only Local JSONL Telemetry Store (AD-5)
Tarot IDE SHALL store local AI CLI and opted-in MCP telemetry as append-only `.jsonl` files under `~/.tarot-ide/telemetry/` with a rolling 7–30 day retention policy, a 50–100 MB hard disk cap, and zero external network sinks (`INV-4`).

#### Scenario: Local CLI or opted-in MCP execution
- **WHEN** a local BYOA CLI runs or an opted-in MCP server is invoked
- **THEN** a structured telemetry event is appended locally under `~/.tarot-ide/telemetry/`
- **AND** zero telemetry bytes are transmitted to external servers

### Requirement: Standard AuthenticationProvider for Tarot Account (AD-6)
Tarot IDE SHALL implement opt-in Tarot Account authentication via `vscode.AuthenticationProvider` and `SecretStorage` inside `extensions/tarot-core/`, preserving 100% offline/signed-out parity (`INV-5`) and syncing only profile, preferences, status, and plugin metadata (`INV-6`).

#### Scenario: Signed-out or offline IDE usage
- **WHEN** the user is signed out or offline
- **THEN** all local IDE, BYOA, SDD, and MCP features operate with full parity

### Requirement: Process Execution and Webview Security Boundary (AD-7)
Tarot IDE SHALL spawn all CLIs and MCP servers via `spawn(bin, args, { shell: false })` with process-group termination (`SIGTERM` -> `SIGKILL`), enforce `pathGuard` (`fs.realpath`), and render webviews with strict `nonce` CSPs and zero `innerHTML` from LLM or CLI output.

#### Scenario: Spawning a CLI or rendering LLM output
- **WHEN** Tarot IDE executes an external CLI or renders output in a webview
- **THEN** arguments are passed without shell interpolation (`shell: false`) and output is rendered safely via DOM/textContent

### Requirement: Code Simplicity, Fork Hygiene, and SDD Lifecycle Parity (AD-8)
Tarot IDE SHALL keep modules small and single-purpose inside `extensions/tarot-core/`, avoid `src/vs/` edits or new `enabledApiProposals` when the standard Extension API suffices, and preserve the unified SDD lifecycle (`Requirements -> Design -> Tasks -> Supervised Execution -> Diff Review & Checkpoints`).

#### Scenario: Extending SDD or workbench capabilities
- **WHEN** a new workflow or SDD adapter is implemented
- **THEN** it maps onto the unified SDD lifecycle without adding unnecessary `src/vs/` patches

## Reference Summary

### Stack

| Name | Version / Pin | Source |
| --- | --- | --- |
| **Upstream Base** | `Code - OSS 1.150.0` | `package.json` |
| **Electron** | `43.8.13` | `package.json` (`nativeBuild.target`) |
| **Node.js** | `24.22.3` | `.nvmrc` |
| **Package Manager** | `pnpm@12.16.0` (`npm` blocked via `preinstall.ts`) | `package.json` |
| **Extension Host Target** | `vscode ^1.100.0` (`TypeScript ES2024`, `esbuild`) | `extensions/tarot-core/package.json` |
| **Unit & E2E Testing** | `node --test` + `Playwright` | `extensions/tarot-core/package.json` |

### Capability Map

| Epic | Capabilities | Target Module Location | Governing Decisions & Invariants |
| --- | --- | --- | --- |
| **E01: External SDD Coexistence & Migration** | `CAP-1`, `CAP-2`, `CAP-6` | `extensions/tarot-core/src/interop/` + `specs/` | `AD-1`, `AD-3`, `AD-4`, `AD-7`, `INV-1`–`INV-3`, `INV-7` |
| **E02: Local AI & MCP Observability** | `CAP-3`, `CAP-4` | `extensions/tarot-core/src/telemetry/` + `agents/` + `mcp/` | `AD-1`, `AD-3`, `AD-5`, `AD-7`, `INV-1`, `INV-4` |
| **E03: Opt-In Tarot Account & Profile Sync** | `CAP-5` | `extensions/tarot-core/src/account/` | `AD-1`, `AD-3`, `AD-6`, `INV-5`, `INV-6` |

### Verification Gates

- **Fast Extension Loop:** `pnpm exec gulp compile-extension:tarot-core && node extensions/tarot-core/esbuild.mts`
- **Unit Verification:** `node --test "extensions/tarot-core/out/test/**/*.test.js"`
- **Core (`src/vs/`) Verification:** `node build/next/index.ts transpile && pnpm run typecheck-client && pnpm run compile-tarot`
- **Security & Brand Gates:** Zero matches for `innerHTML|shell:\s*true` in `extensions/tarot-core/{src,media,bin}` and zero `"kiro"` in production manifests/catalogs.
