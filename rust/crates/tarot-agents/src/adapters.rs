use std::path::PathBuf;
use tarot_protocol::sessions::{AgentMode, AutonomyMode, ReasoningEffort};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AcpCatalogEntry {
    pub id: &'static str,
    pub display_name: &'static str,
    pub binary: &'static str,
    pub acp_args: &'static [&'static str],
    pub version_args: &'static [&'static str],
}

pub const ACP_AGENT_CATALOG: &[AcpCatalogEntry] = &[
    AcpCatalogEntry {
        id: "agy-acp",
        display_name: "Antigravity (ACP)",
        binary: "agy",
        acp_args: &["acp"],
        version_args: &["--version"],
    },
    AcpCatalogEntry {
        id: "opencode",
        display_name: "OpenCode (ACP)",
        binary: "opencode",
        acp_args: &["acp"],
        version_args: &["--version"],
    },
    AcpCatalogEntry {
        id: "goose",
        display_name: "Goose (ACP)",
        binary: "goose",
        acp_args: &["acp"],
        version_args: &["--version"],
    },
];

pub fn find_acp_catalog_entry(id: &str) -> Option<&'static AcpCatalogEntry> {
    ACP_AGENT_CATALOG.iter().find(|e| e.id == id)
}

#[derive(Debug, Clone)]
pub struct AgentRunRequest {
    pub agent_id: String,
    pub prompt: String,
    pub mode: AgentMode,
    pub autonomy: AutonomyMode,
    pub model: Option<String>,
    pub effort: Option<ReasoningEffort>,
    pub cwd: PathBuf,
    pub disallowed_mcp_tools: Vec<String>,
    pub acp_session_id: Option<String>,
    pub timeout_ms: u64,
}

/// Builds deterministic CLI arguments for built-in BYOA CLIs (`claude`, `codex`, `agy`, `hermes`).
pub fn build_cli_args(req: &AgentRunRequest) -> Vec<String> {
    match req.agent_id.as_str() {
        "claude" => {
            let mut args = vec![
                "-p".to_string(),
                req.prompt.clone(),
                "--output-format".to_string(),
                "stream-json".to_string(),
                "--verbose".to_string(),
            ];
            if let Some(m) = &req.model {
                args.push("--model".to_string());
                args.push(m.clone());
            }
            if !req.disallowed_mcp_tools.is_empty() {
                args.push("--disallowedTools".to_string());
                args.push(req.disallowed_mcp_tools.join(","));
            }
            args
        }
        "codex" => {
            let mut args = vec!["exec".to_string(), "--json".to_string()];
            if let Some(m) = &req.model {
                args.push("--model".to_string());
                args.push(m.clone());
            }
            args.push(req.prompt.clone());
            args
        }
        "agy" => {
            let mut args = vec![
                "chat".to_string(),
                "--output-format".to_string(),
                "stream-json".to_string(),
                "--mode".to_string(),
                match req.autonomy {
                    AutonomyMode::Supervised => "plan".to_string(),
                    AutonomyMode::AcceptFileChanges | AutonomyMode::ApproveForMe => {
                        "accept-edits".to_string()
                    }
                },
                req.prompt.clone(),
            ];
            if let Some(m) = &req.model {
                args.push("--model".to_string());
                args.push(m.clone());
            }
            args
        }
        "hermes" => {
            vec!["run".to_string(), "--json".to_string(), req.prompt.clone()]
        }
        _ => vec![req.prompt.clone()],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_claude_and_codex_args() {
        let req = AgentRunRequest {
            agent_id: "claude".into(),
            prompt: "hello".into(),
            mode: AgentMode::Spec,
            autonomy: AutonomyMode::Supervised,
            model: Some("sonnet".into()),
            effort: None,
            cwd: PathBuf::from("."),
            disallowed_mcp_tools: vec!["drop_table".into()],
            acp_session_id: None,
            timeout_ms: 30_000,
        };
        let args = build_cli_args(&req);
        assert!(args.contains(&"--output-format".to_string()));
        assert!(args.contains(&"--disallowedTools".to_string()));
        assert_eq!(
            find_acp_catalog_entry("opencode").unwrap().binary,
            "opencode"
        );
    }
}
