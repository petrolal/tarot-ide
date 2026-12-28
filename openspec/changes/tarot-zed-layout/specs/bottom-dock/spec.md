# bottom-dock Specification

## Purpose

Define the Center-anchored collapsible Bottom Dock (`Ctrl+\``) hosting the embedded `portable-pty` GPU terminal, Verification / Tests summary view, and MCP & Logs ring-buffer inspector.

## ADDED Requirements

### Requirement: Embedded PTY Terminal with Capture #terminal Tail
The Bottom Dock `Terminal` tab (`32px` tab bar, active underline) SHALL embed a `portable-pty` terminal rendering monospace output and SHALL provide a one-click `Capture #terminal Tail` action that attaches recent PTY lines as a `#terminal` chip in the Right Dock composer.

#### Scenario: Attaching PTY output into the composer
- **WHEN** the user clicks `Capture #terminal Tail` after running `cargo test --lib auth`
- **THEN** the recent PTY lines SHALL attach as a `#terminal` context chip in the Right Dock composer

### Requirement: Verification / Tests Summary and MCP & Logs Ring Buffer
The `Verification / Tests` tab SHALL render test-runner summaries (`cargo test`, `pytest`, `go test`) with clickable diagnostic links that jump the Center Editor to the target line, and the `MCP & Logs` tab SHALL display a bounded service log ring buffer (`MAX_SERVICE_LOG_LINES = 200`) alongside `policyEngine`-gated MCP resource inspection (`Capability::Mcp`).

#### Scenario: Jumping from a failing test diagnostic and gating MCP inspection
- **WHEN** the user clicks a diagnostic link in `Verification / Tests`
- **THEN** the Center Workspace SHALL activate the Editor tab and focus the reported line
- **WHEN** the user triggers an MCP inspection in `MCP & Logs`
- **THEN** `policyEngine` SHALL evaluate `Capability::Mcp` under `deny > ask > allow` before executing the call
