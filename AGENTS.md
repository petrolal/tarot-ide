<!-- bmad:context -->
<!-- Verified 2026-12-11 against bc51d8751f8. Managed by bmad-project-context; edits inside this block are replaced on refresh. Keep anything you want preserved outside the markers. -->

## tarot-ide

Agentic IDE fork of `microsoft/vscode` (`Code - OSS 1.150.0`, working branch `tarot-main`) with BYOA orchestration (`claude`, `codex`, `agy`, ACP servers). TypeScript/Node, `pnpm`, built-in extension `extensions/tarot-core/`. Living engineering handbooks live in `docs/`.

## Policy

- `AGENTS.md` and `docs/PROJECT_CONTEXT.md` override `.github/copilot-instructions.md` and `.github/instructions/*.instructions.md` on conflict; never delete or rewrite upstream instruction files.
- Work on `tarot-main` or feature branches from it — never commit directly to `main` (upstream mirror).
- Keep 90%+ of new features in `extensions/tarot-core/` (or sibling `extensions/tarot-*`). Only edit `src/vs/` when technically impossible via Extension API, with the smallest diff, and update `docs/PROJECT_CONTEXT.md` (§5) and `docs/UPSTREAM_SYNC.md` (Conflict Matrix) in the same cycle.
- Never do global find-and-replace of "VS Code" in `src/vs/` or `extensions/*/package.nls.json` — UI rebranding is centralized in `src/vs/nls.ts` (`_rebrandMessage`).
- Never restore `defaultChatAgent`, `enableTelemetry: true`, `aiConfig`, `tasConfig`, Microsoft endpoints, or Visual Studio Marketplace URLs in `product.json` (Open VSX only). Never delete `extensions/copilot/` (breaks `pnpm-lock.yaml` and upstream merges).
- Keep production brand-agnostic: never put third-party proprietary IDE names ("Kiro") in `package.json`, `package.nls.json`, `agentCatalog.ts`, toasts, webview CSS, or generated `.tarot/` files.
- Execute CLIs via `spawn(bin, args, { shell: false })` only — never concatenate user prompts into shell strings.
- Check Workspace Trust (`vscode.workspace.isTrusted`) and Safe Mode (`isTarotSafeModeActive()`) before loading or running anything from `.tarot/` or external directories. Repo-versioned agent configs (`.tarot/agents/` and external) may only use `deny`/`ask` rules, never `allow`.
- Webviews require strict `nonce` CSP and safe DOM/textContent rendering — never `innerHTML` with LLM/CLI output. Never log or persist tokens/credentials (`tarot.mcp.approvedEnvVars` defaults to `[]`).
- Update `docs/PROJECT_CONTEXT.md` and `docs/UPSTREAM_SYNC.md` (if `src/vs/` changed) in the same delivery.

## Where things are

- Engineering handbook, CLI matrix, `.tarot/` contracts, P0 invariants, `src/vs/` diff map, and active backlog: `docs/PROJECT_CONTEXT.md` (read before planning or editing)
- Upstream `microsoft/vscode` sync protocol & conflict matrix: `docs/UPSTREAM_SYNC.md`
- `extensions/tarot-core/` architecture, Arcana palette, and BYOA patterns: `.github/instructions/tarot-ide.instructions.md`
- Reusable milestone/feature/sync prompts: `.github/prompts/tarot-{execute-milestone,new-feature,upstream-sync}.prompt.md`
- Permissions live outside the repo: `~/.tarot/settings/permissions.yaml` and `~/.tarot-ide/workspace-roots/<hash>/permissions.yaml`

## Running and verifying

- Use Node `24.22.3` (`.nvmrc`) and `pnpm` exclusively — `build/npm/preinstall.ts` blocks `npm`.
- Compile & bundle `tarot-core` before finishing: `pnpm exec gulp compile-extension:tarot-core` and `node extensions/tarot-core/esbuild.mts`.
- Run `tarot-core` tests: `node --test "extensions/tarot-core/out/test/**/*.test.js"`.
- If `src/vs/` changed, also run `node build/next/index.ts transpile` and `pnpm run typecheck-client` (use `pnpm run compile-tarot` / `watch-tarot` / `watch-tarot-fast`, which skip Copilot).
- Verify security & brand invariants return 0 matches:
  - `! rg -n "innerHTML|shell:\s*true" extensions/tarot-core/src extensions/tarot-core/media extensions/tarot-core/bin`
  - `! rg -n -i "kiro" extensions/tarot-core/package.json extensions/tarot-core/package.nls.json extensions/tarot-core/media/ extensions/tarot-core/src/agents/agentCatalog.ts`
- Validate any edited JSON/manifest files (`package.json`, `product.json`, `*.nls.json`, themes).

## Conventions that differ from defaults

- Language split: docs (`docs/`, specs) in PT-BR (`README.md` in English); code, identifiers, technical comments, and code commit messages in English; UI chrome in English via `vscode.l10n.t()` / `package.nls.json` / `window.__tarotL10n` (`t(key, ...)` in webviews); agent prompts and generated `.tarot/` templates in PT-BR.
- Use `CancellationToken`/`CancellationTokenSource` internally; adapt `AbortSignal` only at native/third-party boundaries.
- External tool interop (`tarot.interop.externalTools.enabled`) is read-only fallback only; `.tarot/` always wins and Tarot writes only to `.tarot/`.

## Known pitfalls

- `reviewFileWritesForTurn` (`review/fileWriteReviewGate.ts`) must never be skipped on error, cancellation, Cron, Crew, or Subagent DAG; `rejectHunk` must not zero pre-existing files without snapshot, and `restoreCheckpointFiles` must not delete tracked files.
- `pathGuard` requires directory separator + `fs.realpath` (symlink escape); repo `.tarotignore` negations (`!pattern`) must never override global `~/.tarot/settings/tarotignore`.
- Child processes (hooks, watch, ACP, adapters) must use process-group kill (`SIGTERM` → `SIGKILL`) and bounded buffers; webview streaming must use `requestAnimationFrame` and `sessionSync.ts` uses `mtime/size` cache.

<!-- /bmad:context -->
