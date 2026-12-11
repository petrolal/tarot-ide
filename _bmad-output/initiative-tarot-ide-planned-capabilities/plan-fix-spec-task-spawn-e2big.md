---
title: 'Fix spawn E2BIG when starting spec tasks on large specs'
type: bugfix
ticket: ''
created: '2026-12-11'
status: built
baseline_revision: 'e73eec3d8c7bab7f6dc42d594333e75e0dcd2274'
route: full
route_source: auto
risk: medium
review: quick
review_source: pinned
lenses_ran:
  - quick
review_loop_iteration: 0
context:
  - AGENTS.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Starting a spec task on a large specification with steering docs passes the entire combined prompt as a single CLI argument, exceeding the Linux `execve` per-argument limit (`MAX_ARG_STRLEN`, 128 KB) and failing with `[Error] spawn E2BIG` while bypassing `checkCommandLineLength`'s 400,000-char total check.

**Approach:** Deliver prompts via `stdinText` in CLI adapters that natively read stdin (`ClaudeCodeAdapter` and `CodexAdapter`), and tighten `checkCommandLineLength` with a conservative per-argument UTF-8 byte ceiling so argv-based adapters fail fast with an actionable message instead of `spawn E2BIG`.

**Success signal:** Clicking "Run Task" on a spec whose combined prompt exceeds 128 KB launches `claude` or `codex` without `E2BIG`, and `checkCommandLineLength` rejects oversized single arguments on POSIX.

## Boundaries & Constraints

**Always:**
- Execute all CLIs via `spawn(bin, args, { shell: false })` only (`AGENTS.md`).
- Reuse `StreamingSpawnOptions.stdinText` in `extensions/tarot-core/src/agents/processRunner.ts`.
- Preserve all existing CLI flags (`--output-format stream-json`, `--permission-mode`, `--effort`, `--model`, `--disallowedTools`, etc.).

**Never:**
- Do not enable `shell: true` or write prompt temp files in the workspace.
- Do not modify `AcpAgentAdapter` (already uses JSON-RPC over stdio).
- Do not truncate `request.prompt` in `promptBuilder.ts` for stdin-capable adapters.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| BUG-01 | Large prompt on `claude` | Prompt > 131,072 bytes (`stdinText`) | `claude -p --output-format stream-json --verbose ...` spawned without prompt in `argv`; full prompt written to `stdin` | No `E2BIG`; surfaces CLI error if non-zero exit |
| BUG-02 | Large prompt on `codex` | Prompt > 131,072 bytes (`stdinText`) | `codex exec --json --skip-git-repo-check ... -` spawned without prompt in `argv`; full prompt written to `stdin` | No `E2BIG`; surfaces CLI error if non-zero exit |
| BUG-03 | Oversized single arg on POSIX | `args = ['--print=' + 'a'.repeat(130_000)]` | `checkCommandLineLength` returns `ok: false` with `limit` and `totalChars` | `spawnStreaming` rejects with actionable length error before `cp.spawn` |
| BUG-04 | Total argv within limits on Windows/POSIX | Short args under total & per-arg limits | `checkCommandLineLength` returns `ok: true` | No error expected |

</frozen-after-approval>

## Code Map

- `extensions/tarot-core/src/agents/processRunner.ts` -- `spawnStreaming` (`:177-295`) already pipes `options.stdinText` to `child.stdin` (`:196, 265-271`) and calls `checkCommandLineLength` (`:184`). Do not change `execSimple`.
- `extensions/tarot-core/src/agents/commandLineLimits.ts` -- `checkCommandLineLength` (`:25-34`) checks total chars (`400_000` POSIX / `30_000` Windows) but lacks per-argument byte limit (`POSIX_SINGLE_ARG_BYTES_LIMIT`, e.g. `120_000` under Linux 128 KB `MAX_ARG_STRLEN`).
- `extensions/tarot-core/src/agents/adapters/claudeAdapter.ts` -- `ClaudeCodeAdapter.run` (`:58-59, 127`) passes `['-p', prompt, ...]`. Change to `['-p', ...]` + `stdinText: prompt`.
- `extensions/tarot-core/src/agents/adapters/codexAdapter.ts` -- `CodexAdapter.run` (`:47, 84, 93`) pushes `prompt` to `args`. Change to `args.push('-')` + `stdinText: prompt`.
- `extensions/tarot-core/src/test/fixtures/fake-cli.cjs` & `extensions/tarot-core/src/test/fakeCliHelper.ts` -- extend fake CLI fixture to optionally record `stdin` to `TAROT_FAKE_CLI_STDIN_FILE` for contract tests.
- `extensions/tarot-core/src/test/commandLineLimits.test.ts`, `claudeAdapter.test.ts`, `codexAdapter.test.ts` -- update argv assertions and add >128 KB prompt / per-arg limit regression tests.

## Tasks & Acceptance

**Execution:**
- [x] `extensions/tarot-core/src/agents/commandLineLimits.ts` -- Add per-argument UTF-8 byte ceiling (`120_000` bytes on POSIX, keeping `30_000` total on Windows) in `checkCommandLineLength` -- Prevents `E2BIG` on any adapter that still passes prompt via `argv`.
- [x] `extensions/tarot-core/src/agents/adapters/claudeAdapter.ts` -- Pass `prompt` via `stdinText` instead of `-p <prompt>` argv (keep `-p` flag) -- Eliminates `E2BIG` for Claude spec task runs of any size.
- [x] `extensions/tarot-core/src/agents/adapters/codexAdapter.ts` -- Pass `'-'` in `args` and `prompt` via `stdinText` -- Eliminates `E2BIG` for Codex spec task runs of any size.
- [x] `extensions/tarot-core/src/test/fixtures/fake-cli.cjs`, `fakeCliHelper.ts`, `commandLineLimits.test.ts`, `claudeAdapter.test.ts`, `codexAdapter.test.ts` -- Record `stdin` in fake CLI, update existing adapter argv tests, and add regression tests for >131 KB prompts and POSIX single-arg limit -- Proves `stdin` delivery and `E2BIG` prevention.

**Acceptance Criteria:**
- BUG-01: WHEN `ClaudeCodeAdapter.run` executes with a prompt exceeding 131,072 bytes, `spawnStreaming` shall pass `-p` without the prompt in `args` and deliver the full prompt via `stdinText`.
- BUG-02: WHEN `CodexAdapter.run` executes with a prompt exceeding 131,072 bytes, `spawnStreaming` shall pass `-` in `args` and deliver the full prompt via `stdinText`.
- BUG-03: WHEN `checkCommandLineLength` evaluates a POSIX argument exceeding 120,000 UTF-8 bytes, it shall return `ok: false`.

## Implementation Notes

## Plan Change Log

## Review Triage Log

- **Pass 1 (`quick`)** — Verdicts: `0 high / 0 medium / 1 low / 0 false / 0 maybe-false`
  - `extensions/tarot-core/src/agents/commandLineLimits.ts#L42-L48` & `processRunner.ts#L184-L191`: **verdict: `low`**, **route: `patch`** — When a single POSIX arg fails `Buffer.byteLength(arg, 'utf8') > POSIX_SINGLE_ARG_BYTES_LIMIT` due to multibyte UTF-8 chars, `totalChars` is still UTF-16 length (`70,021 < 120,000`), producing a contradictory error message in `spawnStreaming`. Fix by returning `argBytes` in `totalChars` on that branch so `totalChars > limit` holds.

## Design Notes

- **Why `stdinText` for `claude` and `codex`:** Both CLIs natively read the prompt from `stdin` in non-interactive mode (`claude -p` with default `--input-format text`; `codex exec -`), and `spawnStreaming` in `processRunner.ts` already implements `stdinText` piping with EPIPE handling. Passing via stdin avoids arbitrary truncation of spec documents or steering docs.
- **Why per-arg byte check in `commandLineLimits.ts`:** `agyAdapter.ts` (`--print=...`), `hermesAdapter.ts`, and `customAdapter.ts` still pass prompts in `argv`. Checking `Buffer.byteLength(arg, 'utf8')` against `120_000` on POSIX ensures `spawnStreaming` fails fast with an actionable message rather than an opaque `spawn E2BIG`.

## Verification

**Commands:**
- `pnpm exec gulp compile-extension:tarot-core && node extensions/tarot-core/esbuild.mts` -- expected: clean compile and bundle with 0 errors
- `node --test "extensions/tarot-core/out/test/**/*.test.js"` -- expected: all `tarot-core` unit tests pass
- `! rg -n "innerHTML|shell:\s*true" extensions/tarot-core/src extensions/tarot-core/media extensions/tarot-core/bin` -- expected: 0 matches
