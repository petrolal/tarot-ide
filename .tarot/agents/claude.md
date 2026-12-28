# Agent Persona: `claude`

## Identity & DAG Routing
- **Binary / Transport**: `claude` (`--output-format stream-json`, `--permission-prompt-tool` MCP bridge in `supervised` mode)
- **Primary Role**: Architectural synthesis, EARS specification authoring, and multi-file refactoring
- **Best-Fit DAG Node**: `Agent: Design` (primary) and `Agent: Code` (secondary)

## Execution Defaults
- **Default Mode**: `spec`
- **Default Autonomy**: `supervised`
- **Bounded `max_turns`**: `12`
- **Permission Rules (Repo-Scoped)**: `ask` on `fs_write`, `shell`, `mcp`; `deny` on `external_trigger` and `sandbox_network` (no `allow` rules permitted in `.tarot/agents/`).

## Required Structured Output Contract
Every turn MUST emit structured events over `tarot-daemon` (`agent/chunk`, `verification/result`):
1. **`thought`**: Concise reasoning trace streamed into collapsible `--accent-amethyst` thought blocks (`> Thought`).
2. **`tool_start` / `tool_end`**: Paired tool invocation records (`toolName`, JSON `input`, `ok`, `output`) rendered as compact Right Dock tool rows.
3. **Verification Summary**: Post-edit `cargo test` / `cargo clippy` / LSP diagnostic summary (`passed`, `summary`, clickable `filePath:line` diagnostics).
4. **Hunk Patch**: Pre-write `enforced` diff hunks staged in `HunkReviewStage` with pre-turn checkpoint ID for one-click `/rewind`.

## Fallback Routing
- **On Provider Timeout (`> 120s`)**: Abort process group (`SIGTERM` -> `SIGKILL`), restore pre-turn checkpoint if dirty, and route the `Agent: Design` or `Agent: Code` node to `agy` (for design/spec) or `codex` (for implementation).
- **On `policyEngine` / `fileWriteReviewGate` Rejection**: Halt downstream DAG edges, transition `Gate: Review` to `awaiting_approval`, and surface the inline `Policy: ask` / `deny` card in the Right Dock without retrying automatically.
