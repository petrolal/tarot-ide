# dag-workflow Specification

## Purpose

Define the n8n-style visual DAG workflow canvas in the Center Workspace (`DAG Canvas` tab), typed workflow nodes, curved bezier edges, bounded retry loops, pre-turn checkpointing, and deterministic node state transitions.

## ADDED Requirements

### Requirement: Typed Workflow Nodes, Bezier Edges, and State Machine
The `DAG Canvas` tab SHALL render on a dotted-grid `--bg-editor` surface with curved bezier edges and directional arrows connecting five typed nodes (`Trigger`, `Agent`, `Loop`, `Gate`, `Notify`), transitioning deterministically across `pending` -> `running` -> `awaiting_approval` -> `passed` / `failed` / `rewound`.

#### Scenario: Displaying active workflow progress and Gate pause
- **WHEN** a workflow executes `Trigger: Spec` -> `Agent: Design` -> `Loop: Tests` -> `Gate: Review` -> `Notify: PR`
- **THEN** `DAG Canvas` SHALL render each node's status dot and subtitle and SHALL pause at `Gate: Review` in `awaiting_approval` until resolved

### Requirement: Bounded Retry Cycles and Unbounded Cycle Rejection
The workflow validator SHALL require `max_iterations >= 1` on every `Loop` node and SHALL reject any graph containing an unbounded cycle before execution starts.

#### Scenario: Rejecting an unbounded cycle at validation time
- **WHEN** a `.tarot/flows/*.flow.toml` graph contains a back-edge not anchored to a `Loop` node with `max_iterations >= 1`
- **THEN** validation SHALL fail with an unbounded-cycle error and SHALL NOT schedule any node

### Requirement: Pre-Turn Checkpoint Persistence Before Mutating Agent Nodes
Before any mutating `Agent` node executes, `tarot-daemon` SHALL persist a pre-turn checkpoint in `.tarot/checkpoints/` so a failed gate or `/rewind` transitions affected nodes to `rewound` cleanly.

#### Scenario: Rewinding after a failed Gate or /rewind
- **WHEN** the user triggers `/rewind` after a mutating `Agent` node
- **THEN** `tarot-daemon` SHALL restore tracked files from the pre-turn checkpoint and transition the node state to `rewound`
