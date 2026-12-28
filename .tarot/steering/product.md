# Product Steering — Tarot IDE

## Vision

**Tarot IDE** is a native Rust (`gpui`) editor and **AI Dev Control Plane** combining:
1. **Zed-speed editing & terminal ergonomics**: Sub-16ms (`60fps`) rendering, Rope + Tree-sitter incremental parsing, and an embedded `portable-pty` terminal.
2. **Spec-First Engineering (SDD)**: EARS requirements, architectural design, and dependency-ordered task waves (`.tarot/specs/`) pinned alongside live agent execution.
3. **Visual DAG Workflows (n8n-style Control Plane)**: Typed workflow graphs (`.tarot/flows/`) uniting triggers, BYOA/ACP agent nodes, bounded retry loops, human-in-the-loop policy gates, and notifications.
4. **System-of-Record Objects (Salesforce-style Object Registry)**: Future typed domain objects, relations, and audit trails surfaced in the Left Rail and Center Canvas under `policyEngine` governance.

## Target Users

- Systems and full-stack engineers orchestrating local coding CLIs (`claude`, `codex`, `agy`, `hermes`, ACP servers) without cloud vendor lock-in.
- Platform and DevEx teams building repeatable, auditable spec-to-PR workflows with strict local security boundaries.

## Non-Goals

- Cloud-hosted LLM proxy, telemetry collection, or subscription billing.
- Electron/Chromium shell dependencies or VS Code `.vsix` extension-host compatibility.
- Unbounded autonomous execution bypassing `policyEngine` or `fileWriteReviewGate`.
