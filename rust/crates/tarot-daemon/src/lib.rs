//! Headless `tarot-daemon` core: checkpoints, worktree manager, diff hunk engine, review gate, and JSON-RPC 2.0 server.

pub mod checkpoints;
pub mod dev_server;
pub mod diff_hunk;
pub mod review_gate;
pub mod server;
pub mod test_loop;
pub mod turn_orchestrator;
pub mod wave_runner;
pub mod worktree;
