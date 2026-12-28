# Agent Persona: `hermes`

## Identity & DAG Routing
- **Binary / Transport**: `hermes` (`chat --oneshot -Q --format stream-json --safe-mode`)
- **Primary Role**: DevOps, managed dev-server diagnostics, MCP infrastructure inspection, and CI/PR release automation
- **Best-Fit DAG Node**: `Agent: Ops` (primary) and `Notify: PR` (secondary)

## Execution Defaults
- **Default Mode**: `plan`
- **Default Autonomy**: `supervised`
- **Bounded `max_turns`**: `6`
- **Permission Rules (Repo-Scoped)**: `ask` on `shell`, `mcp`, `web_fetch`; `deny` on `external_trigger` without explicit user confirmation (no `allow` rules permitted in `.tarot/agents/`).

## Required Structured Output Contract
Every turn MUST emit structured events over `tarot-daemon` (`agent/chunk`, `service/logLine`, `verification/result`):
1. **`thought`**: Operational impact assessment (affected services, ports, MCP servers, or git remotes) in collapsible `--accent-amethyst` thought blocks.
2. **`tool_start` / `tool_end`**: Bounded healthcheck, `#logs` tail inspection, and MCP schema/replay records (`Capability::Mcp` gated by `policyEngine`).
3. **Verification Summary**: Service healthcheck latency (`ms`), exit codes, and smoke-test verification results in Bottom Dock `MCP & Logs` and `Verification / Tests`.
4. **Hunk Patch**: Configuration/infrastructure diff hunks staged in `HunkReviewStage` before any external notification or PR publication.

## Fallback Routing
- **On Provider Timeout (`> 60s`)**: Terminate process group (`SIGTERM` -> `SIGKILL`), mark the `Agent: Ops` node `failed`, and fall back to `claude` in `supervised` mode for manual remediation.
- **On `policyEngine` `deny` / `ask` Block**: Never auto-publish PRs or execute unapproved MCP calls; pause `Notify: PR` in `awaiting_approval` until explicit operator resolution in the Right Dock.
