//! BYOA agent adapters (`claude`, `codex`, `agy`, `hermes`, ACP), process supervision, and MCP client.

pub mod adapters;
pub mod command_line_limits;
pub mod mcp_client;
pub mod parsers;
pub mod process_runner;
pub mod subagent_manager;
pub mod turn_runner;
