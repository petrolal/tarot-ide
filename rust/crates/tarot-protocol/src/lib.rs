//! Core protocol schemas, `.tarot/` artifact models, and JSON-RPC 2.0 contracts for Tarot IDE.

pub mod checkpoints;
pub mod hooks;
pub mod mcp;
pub mod permissions;
pub mod rpc;
pub mod sessions;
pub mod specs;
pub mod steering;
pub mod workflows;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hooks::HookTrigger;
    use crate::mcp::McpConfigFile;
    use crate::permissions::{
        Capability, CapabilitySelector, Effect, MetaCapability, PermissionsFileV1,
    };
    use crate::rpc::{JSONRPC_VERSION, JsonRpcRequest, JsonRpcResponse, RequestId};
    use crate::workflows::{WorkflowNode, WorkflowRecipe};

    #[test]
    fn permission_yaml_roundtrip_and_expansion() {
        let yaml = r#"
version: 1
rules:
  - capability: shell
    effect: deny
    match: ["rm -rf *"]
    reason: "Never allow recursive force delete"
  - capability: filesystem
    effect: allow
"#;
        let parsed: PermissionsFileV1 =
            serde_yaml_ng::from_str(yaml).expect("valid permissions yaml");
        assert_eq!(parsed.version, 1);
        assert_eq!(parsed.rules.len(), 2);
        assert_eq!(parsed.rules[0].effect, Effect::Deny);
        assert!(Effect::Deny.is_more_restrictive_than(Effect::Ask));
        assert!(Effect::Ask.is_more_restrictive_than(Effect::Allow));

        let expanded = parsed.rules[1].capability.expand();
        assert_eq!(expanded, vec![Capability::FsRead, Capability::FsWrite]);

        let all_expanded = CapabilitySelector::Meta(MetaCapability::All).expand();
        assert!(!all_expanded.contains(&Capability::SandboxNetwork));
        assert!(!all_expanded.contains(&Capability::ExternalTrigger));
        assert!(all_expanded.contains(&Capability::Shell));
    }

    #[test]
    fn hook_trigger_normalization_aliases() {
        assert_eq!(
            HookTrigger::parse_normalized("UserPromptSubmit"),
            Some(HookTrigger::PromptSubmit)
        );
        assert_eq!(
            HookTrigger::parse_normalized("AgentStop"),
            Some(HookTrigger::Stop)
        );
        assert_eq!(
            HookTrigger::parse_normalized("fileEdited"),
            Some(HookTrigger::PostFileSave)
        );
        assert_eq!(
            HookTrigger::parse_normalized("on: pre-commit"),
            Some(HookTrigger::OnPreCommit)
        );
        assert_eq!(
            HookTrigger::parse_normalized("GitPush"),
            Some(HookTrigger::OnPush)
        );
        assert_eq!(
            HookTrigger::parse_normalized("pr"),
            Some(HookTrigger::OnPullRequest)
        );
        assert_eq!(HookTrigger::parse_normalized("unknown-trigger"), None);
    }

    #[test]
    fn workflow_recipe_serde_roundtrip() {
        let json = r#"{
            "name": "tdd-loop",
            "steps": [
                {
                    "type": "repeat",
                    "id": "loop",
                    "maxIterations": 3,
                    "steps": [
                        {
                            "type": "step",
                            "id": "code",
                            "agent": "wf-coder",
                            "prompt": "Implement task"
                        }
                    ]
                }
            ]
        }"#;
        let recipe: WorkflowRecipe = serde_json::from_str(json).expect("valid workflow recipe");
        assert_eq!(recipe.name, "tdd-loop");
        assert!(matches!(
            recipe.steps[0],
            WorkflowNode::Repeat {
                max_iterations: 3,
                ..
            }
        ));
    }

    #[test]
    fn mcp_config_serde_roundtrip() {
        let json = r#"{
            "mcpServers": {
                "postgres": {
                    "type": "stdio",
                    "command": "npx",
                    "args": ["-y", "@modelcontextprotocol/server-postgres"],
                    "disabledTools": ["drop_*"]
                }
            }
        }"#;
        let cfg: McpConfigFile = serde_json::from_str(json).expect("valid mcp.json");
        let pg = cfg.mcp_servers.get("postgres").expect("postgres server");
        assert_eq!(pg.command.as_deref(), Some("npx"));
        assert_eq!(
            pg.disabled_tools.as_deref(),
            Some(&["drop_*".to_string()][..])
        );
    }

    #[test]
    fn jsonrpc_request_response_roundtrip() {
        let req = JsonRpcRequest {
            jsonrpc: JSONRPC_VERSION.to_string(),
            id: RequestId::Number(42),
            method: rpc::methods::SPEC_LIST.to_string(),
            params: None,
        };
        let encoded = serde_json::to_string(&req).unwrap();
        let decoded: JsonRpcRequest = serde_json::from_str(&encoded).unwrap();
        assert_eq!(decoded, req);

        let resp = JsonRpcResponse::ok(RequestId::Number(42), serde_json::json!({ "specs": [] }));
        assert!(resp.error.is_none());
        assert!(resp.result.is_some());
    }
}
