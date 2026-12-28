# agent-dock Specification

## Purpose

Define the `320px` collapsible Right Dock (`Agent` | `Run Log`), virtualized BYOA/ACP streaming thread, `policyEngine` precedence (`deny > ask > allow`), and pinned `#`-mention / `/` slash-command composer with SSRF protection.

## ADDED Requirements

### Requirement: Virtualized Streaming Thread for BYOA and ACP Agents
The Right Dock SHALL stream turns from `claude`, `codex`, `agy`, and `hermes` into a virtualized thread rendering collapsible `--accent-amethyst` thought blocks (`> Thought (0.8s)`), compact `tool_start`/`tool_end` rows (`✓ fs.read jwt.rs`), LSP warning banners (`⚠ LSP: 1 warning`), and Verification Loop cards.

#### Scenario: Coalescing streaming agent chunks at 16ms cadence
- **WHEN** `tarot-daemon` emits `agent/chunk` thought and `tool_start`/`tool_end` notifications
- **THEN** the Right Dock SHALL coalesce updates at 16ms frame cadence and render collapsible thought and tool rows without blocking the `gpui` UI thread

### Requirement: Inline PolicyEngine Cards with Strict Precedence
WHEN an action requires approval or is blocked, the Right Dock SHALL render an inline `policyEngine` permission card (`Deny` / `Allow`) enforcing `deny > ask > allow` precedence across `Org > Workspace > Node` scopes.

#### Scenario: Enforcing deny over allow across Org, Workspace, and Node scopes
- **WHEN** `Org` or `Workspace` specifies `deny` for a capability and target while `Node` specifies `allow`
- **THEN** `policyEngine` SHALL resolve the effective decision to `deny` and disable the `[Allow]` button

### Requirement: Structured Composer Chips, Slash Commands, and #url SSRF Guard
The pinned composer SHALL support `#`-mention chips (`#spec`, `#diff`, `#diagnostics`, `#terminal`, `#logs`, `#url`) and slash commands (`/rewind`, `/spec`, `/review`, `/clear`, `/compact`), and SHALL reject any `#url` targeting `http://`, embedded credentials, loopback, link-local (`169.254.169.254`), or private RFC1918/ULA addresses.

#### Scenario: Rejecting plain HTTP and private IP ranges in #url
- **WHEN** the user enters `#url:http://169.254.169.254/latest` or `#url:https://10.0.0.5/internal`
- **THEN** the composer SHALL reject the attachment inline with a security error and SHALL NOT dispatch a fetch or agent turn
