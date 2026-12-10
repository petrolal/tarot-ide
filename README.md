# Tarot IDE

[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue.svg)](LICENSE)
[![Upstream: Code - OSS 1.148.0](https://img.shields.io/badge/upstream-Code%20--%20OSS%201.148.0-informational.svg)](https://github.com/microsoft/vscode)
[![Marketplace: Open VSX](https://img.shields.io/badge/marketplace-Open%20VSX-purple.svg)](https://open-vsx.org)

**Arcana Code Environment** — a spec-driven, agent-first IDE built as a fork of [Code - OSS](https://github.com/microsoft/vscode).

Tarot IDE keeps the editor you already know and rebuilds the workflow around it: you describe intent in a spec, the IDE decomposes it into tasks, and a local AI agent CLI of your choice executes them — under your review, with checkpoints you can roll back.

> **Status:** `0.x-beta` — **Phases 1–7 (`M6.1–M6.34`, `M7.1–M7.10`), Release Gate `G1`/`G2`/`G4`/`G6`, and External Tool Interoperability (`KI-01–KI-23`) are 100% complete** (**512/512** unit/contract tests + **28/28** live `TAROT_REAL_CLI=1` adapter checks). Only the CI `.deb` smoke job (`G3`/`G5`) and manual Linux checklist remain before tagging Stable `v1.0.0`. See [Roadmap](#roadmap).

---

## Why another agentic IDE?

Most AI IDEs want to own your model, your tokens and your telemetry. Tarot IDE takes the opposite position:

- **BYOA — Bring Your Own Agents.** Tarot IDE does not ship a model and does not proxy your prompts. It orchestrates the CLI agents already installed on your machine — `claude`, `codex`, `agy` (Antigravity) — plus any custom CLI you declare. You keep your subscriptions, your keys and your local configuration.
- **Spec-Driven Development.** Features start as a spec (`requirements.md`, `design.md`, `tasks.md`) written in [EARS notation](https://en.wikipedia.org/wiki/Ears_(requirements)), not as a chat log. Tasks carry acceptance criteria, appear as CodeLens actions in the editor, and run one by one.
- **Local-first, zero telemetry.** `enableTelemetry: false`, no Microsoft endpoints, no `defaultChatAgent`. The marketplace is [Open VSX](https://open-vsx.org). Nothing about your work leaves the machine unless the agent CLI you chose sends it.
- **Safe by construction.** Every agent CLI is launched with `spawn(bin, args, { shell: false })`; workspace artifacts under `.tarot/` only load in a **trusted workspace**; webviews use a strict CSP with `nonce` and never render model output through `innerHTML`.
- **Upstream-compatible.** No global find-and-replace across the codebase. The fork stays mergeable with `microsoft/vscode` releases, and every core change is tracked in a conflict matrix.

## Features

### Specs (Spec-Driven Development)

Author a spec in `.tarot/specs/<slug>/` and Tarot IDE drives the rest: an approval gate after requirements, automatic task-list generation, task parsing with acceptance criteria, and CodeLens actions in `tasks.md` to run a single task or a task with its dependencies.

### Steering

Persistent project conventions in `.tarot/steering/` — your coding standards, architecture rules and review expectations — scoped as `always`, `fileMatch` (glob), `auto` or `manual`, and injected into every agent prompt that matches. The Steering view can generate a starter document with an agent or hand you a blank one to edit.

### Agent Hooks (`v1` schema) & Schedules

Automate the work around the work. `.tarot/hooks/*.json` supports `v1` hooks with regex `matcher`, timeouts, `command` or `agent` actions, triggers across file create/save/delete, tool use, prompt submit, compaction, task execution, and `SubagentStop`, automatic log offloading (`> 3,000` chars), and natural-language hook/schedule creation. Command actions receive event JSON on STDIN (`exit 0` injects output as context; `exit 2` blocks the operation) and respect Workspace Trust + `permissions.yaml`.

### Inline Diff Review, Quick Edit (`Ctrl+K`) & Terminal AI

- **Cursor-style Inline Diff Review**: Native Monaco overlay with per-hunk and per-file `Accept`/`Reject` (Git and non-Git workspaces), inline diff cards in chat, and post-edit diagnostic auto-detection (`✦ Fix N errors`).
- **Inline Quick Edit (`Ctrl+K`) & CodeActions**: Edit selections inline with diff review, plus `✦ Fix / Explain / Refactor with Tarot`.
- **Terminal AI**: Natural Language to Shell (`Ctrl+Shift+K`) gated by `permissions.yaml`, clickable pending shell command cards in chat, and Terminal Quick Fix.

### External Tool Interoperability, Local Memory, Linux Sandbox & Tarot Crew

- **Tool-Agnostic Interoperability (`tarot.interop.externalTools.enabled`)**: Silently reads external AI workspace artifacts (`CLAUDE.md`, `.cursor/rules/*.mdc`, `.cursorrules`, `.windsurfrules`, `.github/copilot-instructions.md`, and external workspace folders/ignore files) alongside `.tarot/` (`.tarot/` always takes precedence; Tarot writes exclusively to `.tarot/`), with one-click workspace & external permissions importers.
- **Local Cross-Session Memory (`/memory`)**: 100% local, auditable Markdown memory store (`.tarot/memory/` + `~/.tarot/memory/`, zero cloud) with `always | relevant | off` recall across every local AI CLI.
- **Opt-in Linux OS Sandbox (`tarot.sandbox.*`)**: Kernel-level Bubblewrap (`bwrap`) isolation (`shell: false`, `--unshare-net`, workspace-write / read-only) for hook commands, workflow watch handlers, and local `stdio` MCP servers.
- **Multi-CLI Comparator (`Run on all` / `/compare`) & Headless CLI**: Run the same prompt across 2–3 local CLIs in isolated git worktrees side by side, or execute workflows & Specs in CI via `bin/tarot-cli.mts` (`ask = deny`).
- **Multi-Agent Workflows, Skills, Powers & Tarot Crew**: Declarative DAG workflows (`step`, `sequence`, `repeat`, `parallel`, `watch`) with 7 bundled recipes, progressive-disclosure `SKILL.md`, 20 offline curated Powers (Agent Plugins 1.0/1.1), MCP `disabledTools`/`streamable-http`/`approvedEnvVars`, capability-based `permissions.yaml` (stored outside the repo), persistent Crewmates, hybrid semantic search, Heartbeat daemon, HMAC webhooks, and SSH remotes.

### Context providers

Attach repo context to a prompt with `#` providers (`#file`, `#folder`, `#spec`, `#steering`, `#problems`, `#gitDiff`, `#terminal`, `#codebase`, `#mcp`, `#current`, `#code`, `#url`, `#repository`, `#docs`) or inline `@`/`#` fuzzy autocomplete directly in the composer.

### Agent panel

A dedicated Agent panel in the Secondary Side Bar ("Agent First" layout) with streaming output, a context-usage ring, tool-call summaries, elapsed time, an autonomy selector (`vibe` / `spec`), a **Focus Mode** that hides everything but the conversation, and session persistence so a run survives an editor restart.

### Review Queue, Checkpoints & Commit Messages

Review the agent's file changes in bulk before they land, open per-file diffs, revert individual files, restore whole checkpoints, and generate a commit message from the staged diff with `tarot.git.generateCommitMessage`.

### Themes

Ships **Tarot Arcana Dark** and **Tarot Arcana Light** color themes plus the **Tarot Arcana** file icon theme, tuned for long agent sessions.

## Requirements

- **Node.js 24.22.1** — the version pinned in [`.nvmrc`](.nvmrc).
- **pnpm 12.16.0** — pinned via `packageManager`. This repository uses pnpm exclusively; `npm install` is actively blocked by `build/npm/preinstall.ts`.
- Platform toolchains for building Electron (see the [upstream prerequisites](https://github.com/microsoft/vscode/wiki/How-to-Contribute#prerequisites) for your OS), plus `git`.
- Optional: one or more agent CLIs on your `PATH` — `claude`, `codex`, `agy`. Tarot IDE starts and reports missing ones instead of failing.

## Getting Started

```bash
git clone https://github.com/petrolal/tarot-ide.git
cd tarot-ide
pnpm install
```

Then build and launch the desktop app:

```bash
# Terminal 1 — build everything once
pnpm run compile-tarot

# Terminal 2 — launch
./scripts/code.sh
```

For day-to-day work, prefer the watch task so rebuilds are incremental (keep it running, launch in another terminal):

```bash
pnpm run watch-tarot
```

If you are only touching the Tarot extension, the fast loop is:

```bash
pnpm run watch-tarot-core          # gulp watch for extensions/tarot-core
# or, one-shot:
pnpm exec gulp compile-extension:tarot-core
```

Inside the repository, use the **Launch VS Code** Run and Debug configuration for the full debugger experience.

### Troubleshooting

- **Electron fails to start on Linux** — install the shared-library prerequisites listed in the [upstream prerequisites](https://github.com/microsoft/vscode/wiki/How-to-Contribute#prerequisites) for your distribution; missing `libnss3`/`libasound2`-class packages are the usual cause.
- **`npm install` refuses to run** — expected. Use `pnpm install`.
- **`./scripts/code.sh` starts but nothing loads** — the client output is stale or missing; run `pnpm run compile-tarot` (or start `pnpm run watch-tarot`) first.

## Key Settings *(29 contributed in `package.json`)*

| Setting | Default | Description |
| --- | --- | --- |
| `tarot.ui.openAgentPanelOnStartup` | `true` | Open the Tarot Agent panel in the right Secondary Side Bar on startup. |
| `tarot.agents.default` | `"auto"` | Default local agent CLI; `auto` picks the first available installed CLI. |
| `tarot.agents.paths.{claude,agy,codex}` | `""` | Optional custom executable paths for local CLIs. |
| `tarot.agents.timeoutMs` | `300000` | Maximum execution timeout for a single agent run, in milliseconds. |
| `tarot.agents.custom` | `[]` | Additional custom local CLI or ACP agents (`protocol: "acp"`). |
| `tarot.interop.externalTools.enabled` | `true` | Silent read-only discovery of external AI tool rules, workspaces, and ignore files alongside `.tarot/` (`.tarot/` wins). |
| `tarot.mcp.approvedEnvVars` | `[]` | Explicit allowlist of env var names permitted for `${VAR_NAME}` expansion in MCP configs. |
| `tarot.memory.autoRecall` | `true` | Inject matching local cross-session `.tarot/memory/` & `~/.tarot/memory/` entries into prompts. |
| `tarot.sandbox.{enabled,required,fsMode,networkMode}` | `false` / `workspace-write` / `none` | Opt-in Linux Bubblewrap (`bwrap`) sandbox for hooks, watch handlers, and `stdio` MCP servers. |

### Key Commands *(141 contributed in `package.json`)*

`tarot.welcome` · `tarot.doctor` · `tarot.agentPanel.open` · `tarot.agents.runOnAll` · `tarot.agents.upgradeLegacy` · `tarot.agent.sendSelection` (`Ctrl+L` / `Cmd+L`) · `tarot.editor.inlineEdit` (`Ctrl+K`) · `tarot.terminal.nlToShell` (`Ctrl+Shift+K`) · `tarot.agent.toggleFocusMode` · `tarot.agent.rewind` · `tarot.agent.exportZip` · `tarot.memory.manage` · `tarot.workspace.importExternal` · `tarot.workspace.exportCompatible` · `tarot.permissions.importExternal` · `tarot.powers.doctor` · `tarot.browserPreview.open` · `tarot.review.acceptFile` (`Alt+Y`) · `tarot.review.rejectFile` (`Alt+N`) · `tarot.git.prePrReview` · `tarot.git.generateCommitMessage` · `tarot.specs.create` · `tarot.specs.checkDrift` · `tarot.workflows.runRecipe` · `tarot.steering.importExternalRules` · `tarot.hooks.create`

## Architecture

Tarot IDE follows an **Extension-First** rule: everything the product adds lives in [`extensions/tarot-core/`](extensions/tarot-core/) as a built-in extension, and `src/vs/` is touched only when a feature is technically impossible through the Extension API — always with the smallest possible diff, recorded in the project docs.

```
extensions/tarot-core/src/
├── agents/         # CLI/ACP adapters (claude, codex, agy, custom, acp), permissionBridge, multiRun comparator, runtime, sessions, subagents
├── checkpoints/    # Turn snapshots (Git & non-Git), restore & workspace pathGuard
├── cli/            # Headless/CI runner (bin/tarot-cli.mts) over workflows, Specs & permissions (ask = deny)
├── commands/       # Domain command registrars, slashCommandRegistry, NL hooks/shell, pendingShellCard
├── common/         # Shared pure helpers (html, ids, fs)
├── config/         # Typed tarot.* settings access & external interop gate
├── context/        # '#' providers, '@' mentions, .tarotignore privacy filter, images/PDFs, Guided/Auto Compaction, .zip export, SSRF urlSafety
├── crew/           # Tarot Crew (crewmates, hybrid semantic search, heartbeat, webhooks, apps, SSH, devServers)
├── editors/        # Inline Quick Edit (Ctrl+K), CodeActions, Terminal Quick Fix, opt-in Tab FIM
├── git/            # Pre-PR Review Queue, AI Commit Message, Git Worktrees
├── hooks/          # Agent Hooks v1 engine, structured JSON stdout, KeyedHookQueue, >3k log offloading, SubagentStop, Git/PR triggers
├── interop/        # Bidirectional workspace config import/export with validation reports
├── mcp/            # Hierarchical mcp.json discovery, disabledTools, streamable-http, approvedEnvVars, deferred OAuth & workspace catalog
├── memory/         # Local cross-session Markdown memory store (.tarot/memory/ & ~/.tarot/memory/)
├── permissions/    # Capability-based permissions.yaml engine, shellParser, Safe Mode, Linux bwrap sandbox, external importer & trustService
├── powers/         # On-demand Agent Plugins 1.0/1.1 (20 offline curated Powers, plugin tokens & powersDoctor)
├── review/         # Cursor-style Inline Diff Review state, hunk engine, PR Review Agent & post-turn fs_write gate
├── schedule/       # Cron scheduler & digests
├── skills/         # Progressive-disclosure Agent Skills (SKILL.md)
├── specs/          # EARS Feature/Design-First/Bugfix Specs, PBT, Markdown Review, taskGraph/taskRunner, CodeLens, Drift & Evidence Summary
├── steering/       # Hierarchical Steering, AGENTS.md, external rules, Output Styles & lessons
├── views/          # 17 TreeViews, Agent Panel, Multi-CLI Comparator, resizable Focus Mode, /rewind, Workflow Run Editor, visual config editors
├── workflows/      # Declarative multi-agent DAG engine & bundled recipes
└── extension.ts    # Activation & composition root
```

Per-workspace artifacts live in `.tarot/` (specs, steering, hooks, memory, sessions, checkpoints, `settings/mcp.json`), while permission files stay outside the repository, under `~/.tarot/` and the IDE's own data directory.

## Roadmap

| Phase | Scope | Status |
| --- | --- | --- |
| 1–2 | Fork identity, branding, themes, agent runtime, agent panel | ✅ Done |
| 3 | Agentic core: Specs (EARS/PBT), Steering, Hooks v1, Capability Permissions, Workflows, Skills/Powers, Sub-agents, Focus Mode, Schedules | ✅ Done |
| 4 | Packaging and distribution (`.deb`/`.rpm`/ZIP CI/CD, Open VSX) | ✅ Done |
| 5 | Tarot Crew (Crewmates, Hybrid Semantic Search, Heartbeat, HMAC Webhooks, Apps SDK, SSH Remotes) | ✅ Done |
| 6 | Agentic Evolution v2 (`M6.1–M6.34`): Inline Diff Review, `Ctrl+K`, `/commands`, `/rewind`, Resizable Focus Mode, Portable `.zip` Export, Spec Drift Check, Live Browser Preview, Parallel Spec Task Waves, `@` mentions, Prompt Queue, Guided/Auto Compaction, External Rules, Parallel Worktrees, Tab FIM, Bugbot PR Review, Safe Mode, Accessibility Mode | ✅ Done |
| 7 | Stabilization & CLI-first Parity (`TD-41–TD-48`, `M7.1–M7.10`, Release Gate `G1`/`G2`/`G4`/`G6`): Playwright E2E, live CLI matrix (`claude`/`codex`/`agy`/`opencode` ACP), PBT, Markdown Review, pre-write permission bridges, 20 offline Powers + doctor, Multi-CLI Comparator, Headless CLI | ✅ Done *(CI `.deb` smoke & manual checklist pending for `v1.0.0`)* |
| Interop | Brand-agnostic External Tool Interoperability (`KI-01–KI-23`): silent read-only fallback, `.tarotignore`, MCP `disabledTools`/`streamable-http`/`approvedEnvVars`, ACP `session/load` + images + telemetry, structured hook JSON, confined resource globs + `knowledge://`, Linux `bwrap` sandbox, `/upgrade-agent`, workspace migration & local `/memory` | ✅ Done |

## Documentation

| Document | Contents |
| --- | --- |
| [`AGENTS.md`](AGENTS.md) | Entry point for AI agents working in this repository: invariants, precedence, workflow. |
| [`docs/PROJECT_CONTEXT.md`](docs/PROJECT_CONTEXT.md) | Product vision, stack, guardrails, use cases, `src/vs/` change map, module structure. |
| [`docs/EVOLUTION_PLAN_V2.md`](docs/EVOLUTION_PLAN_V2.md) | Completed Phase 6–7 roadmap (`M6.1–M6.34`, `M7.1–M7.10`) and technical debt tracker (`TD-01–TD-48`). |
| [`docs/STABILITY_CHECKLIST.md`](docs/STABILITY_CHECKLIST.md) | Linux Stable Release Gate (`G1–G6`), live CLI version matrix, and manual smoke checklist. |
| [`docs/KIRO_INTEROP_PLAN.md`](docs/KIRO_INTEROP_PLAN.md) | Completed external tool interoperability checklist (`KI-01–KI-23`, 100% BYOA & brand-agnostic UI). |
| [`docs/MIGRATION_PLAN.md`](docs/MIGRATION_PLAN.md) | Completed Phases 1–5 record and upstream sync conflict matrix. |
| [`docs/KIRO_ARCHITECTURE_REFERENCE.md`](docs/KIRO_ARCHITECTURE_REFERENCE.md) | Architecture reference and `M7.7` parity audit. |

> The project documentation is written in **Portuguese (pt-BR)**. The product UI, code, identifiers and commit messages are in **English**.

## Contributing

Contributions are welcome. Before opening a pull request:

1. Read [`AGENTS.md`](AGENTS.md) — it defines the non-negotiable invariants (Extension-First, pnpm only, Workspace Trust before loading `.tarot/`, no `shell: true`, no `innerHTML` with model output, never commit on `main`).
2. Work on a branch created from `tarot-main`, not `main`. `main` mirrors `upstream/main` and exists only for syncing.
3. Keep `docs/` in sync with behavioral changes in the same pull request.
4. Validate what you changed: `pnpm exec gulp compile-extension:tarot-core`, plus `pnpm run typecheck-client` if you touched `src/vs/`.

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for the full workflow. Security issues should follow [`SECURITY.md`](SECURITY.md) rather than the public issue tracker.

Because this fork preserves the complete upstream Git history — deliberately, so `git log`/`git blame` stay meaningful and upstream attribution survives — this repository's contributor graph also lists the authors of Visual Studio Code. That is expected and not something we can or wish to remove.

## License & Attribution

**Tarot IDE** is Copyright (c) 2026 **Lucas Petrola**, licensed under the **GNU General Public License v3.0** — see [`LICENSE`](LICENSE).

It is a derivative work of **Visual Studio Code (Code - OSS)**:

- Copyright (c) 2015–present **Microsoft Corporation**, originally released under the **MIT License**.
- The verbatim upstream MIT license text is preserved in [`LICENSE-VSCODE-MIT.txt`](LICENSE-VSCODE-MIT.txt); additional third-party notices are in [`ThirdPartyNotices.txt`](ThirdPartyNotices.txt).

If you fork or redistribute Tarot IDE, GPL-3.0 §§ 4, 5 and 7(b) require you to keep the copyright and author attribution, state prominent notices of your changes with dates, ship the complete corresponding source under the same license, and preserve the upstream third-party notices. The full terms are in [`NOTICE.md`](NOTICE.md).

Tarot IDE is an independent project. It is **not affiliated with, endorsed by or sponsored by Microsoft**, and it is **not affiliated with Kiro or Amazon Web Services**; those names are used only to describe interoperability and design inspiration.
