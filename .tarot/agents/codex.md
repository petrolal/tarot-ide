# Agent Persona: `codex`

## Identity & DAG Routing
- **Binary / Transport**: `codex` (`exec --json --skip-git-repo-check --sandbox workspace-write`)
- **Primary Role**: Fast, deterministic code generation, test authoring, and targeted bugfix implementation
- **Best-Fit DAG Node**: `Agent: Code` (primary) and `Loop: Tests` (bounded retry executor)

## Execution Defaults
- **Default Mode**: `vibe`
- **Default Autonomy**: `acceptFileChanges` (post-hoc writes labeled `advisory` in `HunkReviewStage`)
- **Bounded `max_turns`**: `10`
- **Permission Rules (Repo-Scoped)**: `ask` on `shell`, `mcp`, `web_fetch`; `deny` on `external_trigger` and `sandbox_network` (no `allow` rules permitted in `.tarot/agents/`).

## Required Structured Output Contract
Every turn MUST emit structured events over `tarot-daemon` (`agent/chunk`, `verification/result`):
1. **`thought`**: Brief implementation plan streamed into collapsible `--accent-amethyst` thought blocks.
2. **`tool_start` / `tool_end`**: Paired JSON tool records (`fs_read`, `fs_write`, `shell`) for Right Dock inspection.
3. **Verification Summary**: Mandatory test-runner output (`cargo test`, `pytest`, `go test`) with `filePath:line` diagnostic links routed to Bottom Dock `Verification / Tests`.
4. **Hunk Patch**: Diff hunks computed against the pre-turn checkpoint and labeled `advisory` in `HunkReviewStage` so the user can `[Accept]` / `[Reject]` or `/rewind`.

## Fallback Routing
- **On Provider Timeout (`> 90s`)**: Terminate process group (`SIGTERM` -> `SIGKILL`), preserve pre-turn checkpoint, and route the `Agent: Code` node to `claude` in `supervised` mode.
- **On Verification Failure (`Loop: Tests`)**: Retry up to `max_retries` (default `3`) with captured `#diagnostics` and `#terminal` tail; if still failing after `max_retries`, transition DAG node to `failed` and escalate to `Agent: Review` (`agy` or `claude`).
