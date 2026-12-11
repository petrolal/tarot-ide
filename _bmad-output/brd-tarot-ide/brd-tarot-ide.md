---
title: "Tarot IDE — Business Requirements Document"
template: brd
label: "Business Requirements Document (BRD)"
version: 1.5.0
status: final
created: "2026-12-11"
updated: "2026-12-11"
sources:
  - "../../README.md"
  - "../../docs/PROJECT_CONTEXT.md"
---

# Tarot IDE — Business Requirements Document

## Table of Contents

- [Summary](#summary) — What Tarot IDE changes, for whom, and why now
- [Objectives](#objectives) — Measurable goals and core product philosophy
- [Stakeholders](#stakeholders) — Sponsors, users, contributors, and affected parties
- [Scope](#scope) — Explicit in-scope and out-of-scope boundaries
- [Current and future process](#current-and-future-process) — Before/after developer and team workflows
- [Business requirements](#business-requirements) — Outcome-level requirements (`BR-1` to `BR-11`)
- [Business rules](#business-rules) — Binding governance, licensing, and safety rules (`RULE-1` to `RULE-12`)
- [Constraints and assumptions](#constraints-and-assumptions) — Platform, licensing, and operational limits
- [Cost and benefit](#cost-and-benefit) — Cost bearers and expected value
- [Traceability](#traceability) — Downstream mapping to PRD/SRS, tests, and tickets
- [Open questions](#open-questions) — Unresolved business decisions and owners
- [Approval](#approval) — Sponsor sign-off table

## Summary

**Tarot IDE** is an open-source, local-first, spec-driven agentic IDE built on `microsoft/vscode` (`Code - OSS 1.150.0`) that lets developers orchestrate their own local AI coding CLIs (`claude`, `codex`, `agy`, ACP servers) without surrendering model choice, API keys, subscriptions, or telemetry to an IDE vendor. The business objective is to deliver a production-ready `v1.0.0` release across Linux and Windows that replaces ad-hoc AI chat coding with auditable, human-gated Spec-Driven Development while preserving full upstream compatibility and zero vendor lock-in.

## Objectives

### Core Philosophy

Tarot IDE is governed by five foundational principles derived from [README.md](../../README.md) and [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md):

1. **Bring Your Own Agents (BYOA):** The IDE never ships proprietary models, proxies prompts, or meters tokens; developers use their existing local CLI agents, keys, and subscriptions.
2. **Spec-Driven Development over Chat:** Features start as structured specifications and acceptance criteria rather than disposable chat logs, keeping human intent and verification first.
3. **Local-First & Zero External Telemetry:** Nothing leaves the user's machine except what the user's chosen local agent CLI sends; external telemetry, proprietary cloud endpoints, and vendor marketplaces are excluded, while local-only observability tracks and manages local AI tools and opted-in MCP servers.
4. **Safe by Construction:** Untrusted workspaces cannot execute local automation, permissions live outside the repository, and every agent file change passes through human-reviewable gates and checkpoints.
5. **Upstream-Compatible & Brand-Agnostic:** Core editor changes stay minimal and isolated so the fork remains mergeable with upstream `microsoft/vscode`, and production artifacts stay free of third-party proprietary IDE branding.

### Measurable Objectives

| ID | Objective | Target / Measure | Status / Source |
| --- | --- | --- | --- |
| **OBJ-1** | Ship Stable `v1.0.0` on Linux x64 | Pass release gate (`tarot-release.yml`, `.deb` smoke test, `SHA256SUMS`) and complete manual screen-reader accessibility check | [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) (`0.x-beta` today) |
| **OBJ-2** | Promote Windows x64 from Preview to Stable | Configure Windows code-signing secrets and pass automated Windows smoke-test CI | [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) |
| **OBJ-3** | Zero-Telemetry & Open Ecosystem Compliance | 0 telemetry endpoints, 0 proprietary marketplace links, 100% Open VSX extension compatibility | [README.md](../../README.md), [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) |
| **OBJ-4** | Maintain Upstream Mergeability | >= 90% of new capabilities isolated in Tarot extensions; every core editor change documented in the conflict matrix | [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) |
| **OBJ-5** | Open-Source Adoption & Community Sustainability | `[ASSUMPTION: Grow active OSS users, contributors, and optional sponsorship/consulting without introducing paywalls or cloud lock-in]` | `[ASSUMPTION: Unconfirmed target metrics]` |

## Stakeholders

| Stakeholder | Role in Decision | Interest & Impact | Source |
| --- | --- | --- | --- |
| **Project Maintainer / Sponsor** (`[ASSUMPTION: Lucas Petrola (petrolal)]`) | Asks, Owns Outcome, Approves | Owns roadmap, GPL-3.0 governance, release gates, and brand integrity | [README.md](../../README.md) |
| **Solo & Professional Developers** | Primary End Users | Want multi-agent orchestration using existing CLI subscriptions without vendor lock-in or telemetry | [README.md](../../README.md) |
| **Engineering Teams & Security Leads** | Affected / Adopters | Require Workspace Trust enforcement, out-of-repo permission controls, and auditable local-only workflows | [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) |
| **OSS Contributors & Coding Agents** | Builders | Build and verify features under extension-first, upstream-sync, and security-invariant rules | [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) |
| **Upstream (`microsoft/vscode` & Open VSX)** | Affected / Ecosystem | Upstream releases dictate merge cadence; Open VSX provides extension distribution | [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) |
| **Local CLI Providers** (`claude`, `codex`, `agy`, ACP servers) | External Dependencies | Provide underlying agent execution; Tarot IDE adapts to their CLI contracts without owning billing | [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) |
| **Accessibility Users (Screen-Reader Developers)** | Affected (often omitted from room) | Depend on plain-text mode and keyboard navigation verified on Linux (Orca) | [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) |

## Scope

### In Scope

- Local BYOA orchestration across `claude`, `codex`, `agy`, custom CLIs, and ACP servers.
- Spec-Driven Development workflow (requirements, design, tasks, acceptance criteria, drift checks).
- Workspace-level agent automation (steering rules, hooks, schedules, declarative workflows, skills, powers, local memory, and multi-agent crew).
- Human-in-the-loop safety controls: Workspace Trust, Safe Mode, out-of-repo capability permissions, file-write review gates, and checkpoints.
- Read-only interoperability with external AI workspace configurations (giving precedence to `.tarot/`).
- Multi-tool Agent Skills discovery across workspace and global tool folders (`.tarot/skills/`, `.agents/skills/`, `.claude/skills/`, `.codex/skills/`, and global equivalents) with brand-agnostic source badges (`.tarot`, `.agents`, `.claude`, `.codex`, `power`, `external`) and `.tarot/` precedence.
- Native maintenance and editing of existing external SDD frameworks (e.g., BMAD, Lightweight SDD, GitHub Specs) via Tarot workflows, crew, and extensions (primary), with optional migration to `.tarot/` (secondary) *(planned — not yet implemented)*.
- Local-only telemetry and observability for local AI tools (`claude`, `codex`, `agy`, ACP) and user-opted MCP servers to support usage observation and management.
- Opt-in Tarot User Profile & Online Account integration (connecting to the Tarot-operated backend to maintain account preferences, status, plugins, and profile info) *(planned — not yet implemented)*.
- Distribution packages for Linux x64 (`.deb`/`.rpm` Stable), Windows x64 (`.zip` Preview -> Stable), macOS arm64 (local/manual build), and remote server/tunnel.

### Out of Scope

- Hosting, reselling, or proxying cloud LLM models, API keys, or token billing.
- Built-in external telemetry, cloud usage analytics, or proprietary Microsoft/GitHub Copilot cloud services (Tarot accounts do not sync code, prompts, or telemetry).
- Proprietary IDE marketplace integration (Visual Studio Marketplace is excluded in favor of Open VSX).
- Writing back into third-party proprietary AI tool configuration folders (except explicit task-completion checkboxes where documented).
- Pure browser-only local CLI execution (browser mode has no local BYOA CLI access).

## Current and future process

### Current Process (Ad-Hoc AI Coding)

Developers juggle separate terminal CLIs or vendor-locked AI IDEs that dictate model choices, collect telemetry, and apply unreviewed edits from unstructured chat logs.

```mermaid
flowchart LR
    A["Developer Idea"] --> B["Unstructured Chat / Terminal CLI"]
    B --> C["Vendor-Locked Model or Uncoordinated Edits"]
    C --> D["Manual Diff Hunt & Rework"]
    D --> E["Lost Context Across Sessions"]
```

### Future Process (Tarot IDE Spec-Driven BYOA)

Developers author intent as a spec, select any local CLI agent they already own, and execute tasks under Workspace Trust, out-of-repo permissions, and checkpointed human diff review.

```mermaid
flowchart LR
    A["Developer Intent"] --> B["Spec & Acceptance Criteria"]
    B --> C["Trusted Workspace & Permission Gate"]
    C --> D["Local BYOA CLI Execution"]
    D --> E["Checkpointed Human Diff Review"]
    E --> F["Verified Commit & Local Memory"]
```

## Business requirements

| ID | Business Requirement (Outcome) | Owner | Source | Priority | Verification |
| --- | --- | --- | --- | --- | --- |
| **BR-1** | **Preserve Model & Subscription Freedom:** Developers can switch between supported local AI CLIs without changing their IDE, specs, or workflows. | `[ASSUMPTION: Project Maintainer]` | [README.md](../../README.md) | Must | Multi-adapter test suite and live CLI smoke checks pass across `claude`, `codex`, `agy`, and ACP. |
| **BR-2** | **Enforce Zero-External-Telemetry Privacy:** No user code, prompts, or usage telemetry leave the machine to IDE-operated or external telemetry servers. | `[ASSUMPTION: Project Maintainer]` | [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) | Must | Build configuration (`enableTelemetry: false`, no Microsoft/Copilot endpoints) and network audit. |
| **BR-3** | **Guarantee Human Control Over File Changes:** Every agent-initiated file write is reviewable and reversible through checkpoints before acceptance. | `[ASSUMPTION: Project Maintainer]` | [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) | Must | Automated gate tests confirm review and checkpoint restoration on success, error, and cancellation. |
| **BR-4** | **Prevent Repository-Borne Privilege Escalation:** Cloning or opening an untrusted repository cannot auto-execute hooks, scripts, or elevated agent permissions. | `[ASSUMPTION: Project Maintainer]` | [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) | Must | Security tests confirm Safe Mode / Trust gates and out-of-repo permission storage (`deny`/`ask` only in repo). |
| **BR-5** | **Maintain Upstream & Open VSX Viability:** The IDE remains mergeable with `microsoft/vscode` releases and distributes extensions via Open VSX under GPL-3.0. | `[ASSUMPTION: Project Maintainer]` | [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) | Must | Conflict matrix stays current; core editor changes stay minimal; `product.json` passes Open VSX checks. |
| **BR-6** | **Provide Frictionless Migration from External Tools:** Developers coming from other AI IDEs can reuse existing rules and workspaces without forced lock-in. | `[ASSUMPTION: Project Maintainer]` | [README.md](../../README.md) | Should | Read-only interop tests confirm external rules load as fallback while Tarot writes only to `.tarot/`. |
| **BR-7** | **Achieve Cross-Platform Release Readiness:** Linux x64 and Windows x64 builds pass automated smoke tests and accessibility validation for `v1.0.0`. | `[ASSUMPTION: Project Maintainer]` | [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md) | Should | CI release gates green for Linux `.deb` and Windows `.zip`; manual screen-reader checklist signed off. |
| **BR-8** | **Support & Maintain External SDD Frameworks *(Planned)*:** Projects already using an external SDD framework (e.g., BMAD, Lightweight SDD, GitHub Specs) can be maintained and edited natively via Tarot workflows, crew, and extensions (primary), or optionally migrated to `.tarot/` (secondary). | `[ASSUMPTION: Project Maintainer]` | User input (2026-12-11) | Should | Integration tests verify in-place SDD editing via Tarot workflows/crew and non-destructive migration to `.tarot/`. |
| **BR-9** | **Observe & Control Local AI Tools and Opt-In MCP Servers:** Users can observe and manage usage, health, and configuration of local AI tools and opted-in MCP servers through a unified local Control Center and local-only telemetry without emitting data externally. | `[ASSUMPTION: Project Maintainer]` | User input (2026-12-11) | Should | Telemetry and UI tests verify local capture and unified Control Center management for AI CLIs and opted-in MCP servers with 0 external network calls. |
| **BR-10** | **Support Opt-In Tarot Account & Profile Sync *(Planned)*:** Users can optionally sign into a Tarot-specific account (backed by the Tarot backend) to sync preferences, status, plugins, and profile info across devices while keeping full offline/signed-out IDE functionality. | `[ASSUMPTION: Project Maintainer]` | User input (2026-12-11) | Could | Integration tests verify opt-in sign-in, profile/preferences/plugin sync, and full local operation when signed out. |
| **BR-11** | **Multi-Tool Agent Skill Discovery & Source Attribution:** Developers using multiple local AI CLIs see workspace and global skills in one unified list with brand-agnostic source badges (`.tarot`, `.agents`, `.claude`, `.codex`, `power`, `external`) while `.tarot/` keeps precedence and external skill folders remain read-only. | `[ASSUMPTION: Project Maintainer]` | User input (2026-12-11) | Should | Skill discovery and UI tests verify unified workspace/global listing, brand-agnostic source badges, `.tarot/` precedence, and read-only enforcement on external skill folders. |

## Business rules

- **RULE-1 — GPL-3.0 & Open VSX Exclusivity:** All Tarot IDE distributions must be licensed under GNU GPL v3.0 and configured exclusively for Open VSX, never Visual Studio Marketplace or Microsoft telemetry endpoints. *Owner: `[ASSUMPTION: Project Maintainer]` · Source: [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md).*
- **RULE-2 — Zero Cloud Brokerage:** Tarot IDE must never host, proxy, meter, or bill LLM inference; all agent execution happens via user-supplied local CLIs or user-configured ACP servers. *Owner: `[ASSUMPTION: Project Maintainer]` · Source: [README.md](../../README.md).*
- **RULE-3 — Workspace Trust & Safe Mode Precedence:** No workspace-defined `.tarot/` hooks, agents, workflows, or external interop configs may load or execute unless Workspace Trust is granted and Safe Mode is inactive. *Owner: `[ASSUMPTION: Project Maintainer]` · Source: [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md).*
- **RULE-4 — Out-of-Repo Permission Authority:** Granting `allow` permissions is restricted to user-local storage outside the repository; repository-committed agent configs may only declare `deny` or `ask` rules. *Owner: `[ASSUMPTION: Project Maintainer]` · Source: [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md).*
- **RULE-5 — Non-Bypassable Write Review:** Agent file writes must always pass through the review gate—even on errors, cancellations, scheduled runs, or multi-agent executions—and checkpoint restoration must never delete Git-tracked files. *Owner: `[ASSUMPTION: Project Maintainer]` · Source: [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md).*
- **RULE-6 — Brand Neutrality:** Production manifests, UI strings, themes, agent catalogs, and generated `.tarot/` artifacts must remain brand-agnostic and never expose third-party proprietary IDE names. *Owner: `[ASSUMPTION: Project Maintainer]` · Source: [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md).*
- **RULE-7 — Extension-First Isolation:** At least 90% of new Tarot functionality must live in Tarot extensions; core editor edits are permitted only when impossible via the Extension API and must be recorded in the upstream sync conflict matrix. *Owner: `[ASSUMPTION: Project Maintainer]` · Source: [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md).*
- **RULE-8 — Local-First Language & Interop Boundary:** External AI tool configs are read-only fallbacks behind `.tarot/`, and Tarot writes exclusively to `.tarot/` (except as extended for SDD frameworks by `RULE-9`); user-facing UI chrome is in English, while engineering docs and `.tarot/` agent templates are in PT-BR (`README.md` in English). *Owner: `[ASSUMPTION: Project Maintainer]` · Source: [PROJECT_CONTEXT.md](../../docs/PROJECT_CONTEXT.md).*
- **RULE-9 — External SDD Framework Coexistence & Migration *(Planned — not yet implemented)*:** When a project already uses an external SDD framework (such as BMAD, Lightweight SDD, or GitHub Specs), Tarot IDE must allow maintaining and editing that framework's artifacts in place using Tarot workflows, crew, and extensions as the primary mode, and offer migration to `.tarot/` as a secondary option without forcing migration. *Owner: `[ASSUMPTION: Project Maintainer]` · Source: User input (2026-12-11).*
- **RULE-10 — Local-Only AI & MCP Observability:** Tarot IDE must never send telemetry to external or vendor-operated servers, and must collect local-only telemetry for local AI tools and user-opted MCP servers (and future local tools) solely for local usage observation and management. *Owner: `[ASSUMPTION: Project Maintainer]` · Source: User input (2026-12-11).*
- **RULE-11 — Opt-In Tarot Account & Profile Boundary *(Planned — not yet implemented)*:** Tarot IDE may integrate with a Tarot-operated account backend to maintain user profile info, preferences, status, and plugins, provided that sign-in is strictly opt-in (full IDE functionality works signed-out/offline), credentials are stored securely, and no user code, prompts, or local telemetry are uploaded to the account backend. *Owner: `[ASSUMPTION: Project Maintainer]` · Source: User input (2026-12-11).*
- **RULE-12 — Multi-Tool Skill Discovery, Precedence & Read-Only Boundary:** Tarot IDE must discover skills across `.tarot/skills/` and supported external tool directories (workspace and global `.agents/`, `.claude/`, `.codex/`, legacy external) under Workspace Trust, Safe Mode, `pathGuard` symlink checks, and `tarot.interop.externalTools.enabled`, displaying brand-agnostic source badges (`.tarot`, `.agents`, `.claude`, `.codex`, `power`, `external`) while keeping `.tarot/` highest precedence and restricting writes exclusively to `.tarot/skills/` and `~/.tarot/skills/`. *Owner: `[ASSUMPTION: Project Maintainer]` · Source: User input (2026-12-11).*

## Constraints and assumptions

### Constraints

- **Licensing:** Must preserve `microsoft/vscode` MIT notices while distributing Tarot IDE under GNU GPL v3.0.
- **Runtime & Toolchain:** Requires Node `24.22.3` (`.nvmrc`) and `pnpm` exclusively (`npm` is blocked).
- **CI & Platform Limits:** macOS arm64 lacks an automated CI runner; Windows x64 promotion from Preview to Stable requires code-signing secrets (`WINDOWS_PFX_BASE64`, `WINDOWS_PFX_PASSWORD`).
- **Upstream Preservation:** Upstream directories (`extensions/copilot/`, `extensions/theme-*`, `src/vs/sessions/`) cannot be deleted without breaking lockfiles and upstream merges.

### Assumptions

- `[ASSUMPTION: Individual developers and small engineering teams already pay for or run at least one local AI CLI (Claude Code, Codex, Antigravity, or ACP) and prefer owning their keys over an all-in-one subscription.]`
- `[ASSUMPTION: Maintaining upstream compatibility with microsoft/vscode 1.150+ remains tractable without a full fork divergence.]`
- `[ASSUMPTION: No external vendor contract or regulatory compliance regime (e.g., SOC2/HIPAA) is currently mandated beyond GPL-3.0 and local-first security invariants.]`

## Cost and benefit

*(Included because no separate Business Case document exists.)*

| Dimension | Description | Who Bears / Receives | Source |
| --- | --- | --- | --- |
| **Development & Maintenance Cost** | `[ASSUMPTION: Maintainer engineering time for extension development, upstream VS Code rebases, and cross-platform CI runners]` | Project Maintainer & OSS Contributors | `[ASSUMPTION]` |
| **Runtime AI Cost** | $0 borne by Tarot IDE; users pay their chosen CLI/LLM providers directly | End Users | [README.md](../../README.md) |
| **Direct User Benefit** | Zero vendor lock-in, full privacy/zero telemetry, auditable spec-driven workflows, and multi-CLI comparison | End Users & Teams | [README.md](../../README.md) |
| **Strategic Benefit** | `[ASSUMPTION: Credible open-source alternative to proprietary AI IDEs, creating a foundation for community adoption and optional enterprise support/consulting]` | Project Maintainer | `[ASSUMPTION]` |

## Traceability

| BR ID | Requirement Handle | Downstream PRD / SRS Line | Verification / Test | Ticket |
| --- | --- | --- | --- | --- |
| **BR-1** | Preserve Model & Subscription Freedom | — | — | — |
| **BR-2** | Enforce Zero-Telemetry Privacy | — | — | — |
| **BR-3** | Guarantee Human Control Over File Changes | — | — | — |
| **BR-4** | Prevent Repository-Borne Privilege Escalation | — | — | — |
| **BR-5** | Maintain Upstream & Open VSX Viability | — | — | — |
| **BR-6** | Provide Frictionless Migration from External Tools | — | — | — |
| **BR-7** | Achieve Cross-Platform Release Readiness | — | — | — |
| **BR-8** | Support & Maintain External SDD Frameworks *(Planned)* | — | — | — |
| **BR-9** | Observe & Control Local AI Tools and Opt-In MCP Servers | — | — | — |
| **BR-10** | Support Opt-In Tarot Account & Profile Sync *(Planned)* | — | — | — |
| **BR-11** | Multi-Tool Agent Skill Discovery & Source Attribution | — | — | — |

## Open questions

| Question | Owner | Blocks |
| --- | --- | --- |
| Who is the formal business sponsor / signatory for the Approval table, and is this BRD governing internal/OSS development or an external delivery team? | `[ASSUMPTION: Project Maintainer]` | Approval sign-off (`Approval`) |
| What are the concrete post-`v1.0.0` adoption or sustainability targets (e.g., community metrics, sponsorship, or commercial support)? | `[ASSUMPTION: Project Maintainer]` | `OBJ-5` & `Cost and benefit` |
| When will Windows code-signing secrets and manual Linux Orca accessibility validation be completed for `v1.0.0`? | `[ASSUMPTION: Project Maintainer]` | `OBJ-1`, `OBJ-2`, `BR-7` |
| Which external SDD frameworks are in the initial supported set for `BR-8` / `RULE-9` (e.g., BMAD, Lightweight SDD, GitHub Specs), and how are in-place writes scoped under Workspace Trust? | `[ASSUMPTION: Project Maintainer]` | `BR-8`, `RULE-9` |
| What retention window, local storage format, and management controls apply to local AI/MCP telemetry (`BR-9` / `RULE-10`)? | `[ASSUMPTION: Project Maintainer]` | `BR-9`, `RULE-10` |
| What authentication flow (e.g., OAuth/device-code/token), v1 sync conflict policy (local vs. remote), and backend API contract govern Tarot Accounts (`BR-10` / `RULE-11`)? | `[ASSUMPTION: Project Maintainer]` | `BR-10`, `RULE-11` |

## Approval

| Name | Role | Decision | Date |
| --- | --- | --- | --- |
| `[ASSUMPTION: Lucas Petrola (petrolal)]` | Project Maintainer / Sponsor | *Pending* | — |
