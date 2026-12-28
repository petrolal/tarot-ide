# composer-input Specification

## Purpose

Define the structured `#`-mention composer, SSRF-safe `#url` attachment rules, slash-command autocomplete, and agent/mode/autonomy footer selectors.

## ADDED Requirements

### Requirement: Structured Context Mention Chips and SSRF Guard
The composer SHALL parse and render structured context `#`-mention chips for `#spec`, `#diff`, `#diagnostics`, `#terminal`, `#logs`, and `#url`. For `#url` mentions, the system SHALL allow only `https://` URLs targeting public hosts and SHALL reject `http://`, embedded credentials, loopback, link-local (`169.254.169.254`), and private RFC1918/ULA addresses.

#### Scenario: Attaching valid and SSRF-blocked URLs
- **WHEN** the user types `#url:https://docs.example.com/guide`
- **THEN** the composer SHALL attach a `#url` context chip
- **WHEN** the user types `#url:http://169.254.169.254/latest` or `#url:https://localhost/admin`
- **THEN** the composer SHALL reject the URL with an inline security error and SHALL NOT dispatch a fetch or agent turn with that attachment

### Requirement: Slash Command Autocomplete and Dispatch
The composer SHALL provide autocomplete and dispatch for `/rewind`, `/spec`, `/review`, `/clear`, and `/compact`.

#### Scenario: Dispatching /review and /rewind
- **WHEN** the user submits `/review`
- **THEN** the Right Contextual Stage SHALL switch to the Hunk Review Stage
- **WHEN** the user submits `/rewind`
- **THEN** the system SHALL restore staged files from the active pre-turn checkpoint

### Requirement: Agent, Mode, and Autonomy Footer Controls
The composer footer SHALL provide selectors for Agent (`claude` | `codex` | `agy` | `hermes`), Mode (`vibe` | `spec` | `plan`), and Autonomy (`supervised` | `acceptFileChanges` | `approveForMe`).

#### Scenario: Switching agent and autonomy mode
- **WHEN** the user changes the footer selectors to `codex`, `spec`, and `supervised`
- **THEN** subsequent `agent/startTurn` requests SHALL carry those exact parameters
