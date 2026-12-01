# Contributing to Tarot IDE

Thank you for your interest in contributing to **Tarot IDE** — an open-source, 100% agentic IDE forked from Code - OSS (`microsoft/vscode`) with **BYOA** (*Bring Your Own Agents*) orchestration.

## Core Principles

Before opening a pull request, please review [AGENTS.md](AGENTS.md) and [docs/PROJECT_CONTEXT.md](docs/PROJECT_CONTEXT.md). The key invariants are:

1. **Extension-First (90%+)**: All new features live in `extensions/tarot-core/` (or sibling `extensions/tarot-*` extensions). Only touch `src/vs/` when technically impossible via the VS Code Extension API, keeping the diff minimal and updating the conflict matrix in [docs/MIGRATION_PLAN.md](docs/MIGRATION_PLAN.md) and [docs/PROJECT_CONTEXT.md](docs/PROJECT_CONTEXT.md).
2. **Package manager**: Always use **`pnpm`** (`npm` is blocked by `build/npm/preinstall.ts`).
3. **Privacy & Marketplace**: Never restore `defaultChatAgent`, `enableTelemetry: true`, `aiConfig`, `tasConfig`, or Microsoft marketplace/telemetry endpoints in `product.json`. The marketplace is strictly **Open VSX**. Never delete `extensions/copilot/` (it preserves `pnpm-lock.yaml` and upstream mergeability).
4. **BYOA & Webview Security**:
   - Always invoke CLIs with `spawn(bin, args, { shell: false })`.
   - Enforce **Workspace Trust** (`vscode.workspace.isTrusted`) before loading or executing anything under `.tarot/`.
   - Webviews must use a strict CSP with cryptographic nonces and safe DOM manipulation (never `innerHTML` with LLM/CLI output).
5. **Localization & Language**:
   - UI chrome strings must be English externalized via `vscode.l10n.t()` and `package.nls.json`.
   - Code, identifiers, technical comments, and code commit messages are in English.
   - Internal docs under `docs/` and agent prompts/templates are in PT-BR; public repository files (`README.md`, `CONTRIBUTING.md`, `SECURITY.md`) are in English.

## Development Setup

### Prerequisites
- Node.js matching `.nvmrc`
- `pnpm` (Corepack or standalone)
- Standard native build toolchain for your OS (C++ compiler, Python 3, `libx11-dev`, `libxkbfile-dev`, `libsecret-1-dev`, `libkrb5-dev` on Linux)

### Install & Build
```bash
pnpm install
pnpm run compile-tarot
```

To watch only the Tarot core extension while iterating:
```bash
pnpm run watch-tarot-core
```

To launch Tarot IDE from sources:
```bash
./scripts/code.sh    # Linux / macOS
.\scripts\code.bat   # Windows
```

### Verification Checklist
Before submitting a PR, make sure all checks pass:
```bash
pnpm exec gulp compile-extension:tarot-core
node --test "extensions/tarot-core/out/test/**/*.test.js"
```
If you modified any file under `src/vs/`:
```bash
node build/next/index.ts transpile
pnpm run typecheck-client
```

## Git Workflow
- Base your feature branches off `tarot-main` (never commit directly to `main`, which mirrors `upstream/main`).
- Keep commits atomic and update relevant documentation in the same PR.

## Licensing
By contributing to Tarot IDE, you agree that your contributions will be licensed under the **GNU General Public License v3.0 (GPL-3.0)** (see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md)). Upstream Code - OSS files remain under the MIT license ([LICENSE-VSCODE-MIT.txt](LICENSE-VSCODE-MIT.txt)).
