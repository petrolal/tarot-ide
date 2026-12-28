use std::collections::{HashMap, HashSet};
use tarot_protocol::permissions::{Capability, Effect, PermissionScope, PermissionScopeId};
use tarot_protocol::rpc::JsonRpcNotification;
use tarot_protocol::sessions::{AgentMode, AutonomyMode, MessageRole, SessionMessage};
use tarot_security::policy_engine::{
    EvaluationOptions, evaluate_capability, tarot_invariant_rules,
};

pub const SUPPORTED_AGENTS: &[&str] = &["claude", "codex", "agy", "hermes"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToolExecutionStatus {
    Running,
    Success,
    Error,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ToolCallRow {
    pub name: String,
    pub status: ToolExecutionStatus,
    pub input: Option<serde_json::Value>,
    pub output: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerificationDiagnosticLink {
    pub file_path: String,
    pub line: usize,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerificationLoopCard {
    pub id: String,
    pub runner: String,
    pub passed: bool,
    pub summary: String,
    pub diagnostics: Vec<VerificationDiagnosticLink>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PolicyResolution {
    Pending,
    AllowedOnce,
    Denied,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PolicyApprovalCard {
    pub id: String,
    pub capability: Capability,
    pub target: String,
    pub effect: Effect,
    pub resolution: PolicyResolution,
}

#[derive(Debug, Clone)]
pub struct AgentThreadState {
    pub session_id: Option<String>,
    pub active_agent_id: String,
    pub mode: AgentMode,
    pub autonomy: AutonomyMode,
    pub messages: Vec<SessionMessage>,
    pub tool_rows: HashMap<String, Vec<ToolCallRow>>,
    pub expanded_thoughts: HashSet<String>,
    pub expanded_tools: HashSet<String>,
    pub verification_cards: Vec<VerificationLoopCard>,
    pub policy_cards: Vec<PolicyApprovalCard>,
}

impl Default for AgentThreadState {
    fn default() -> Self {
        Self {
            session_id: None,
            active_agent_id: "claude".to_string(),
            mode: AgentMode::Spec,
            autonomy: AutonomyMode::Supervised,
            messages: Vec::new(),
            tool_rows: HashMap::new(),
            expanded_thoughts: HashSet::new(),
            expanded_tools: HashSet::new(),
            verification_cards: Vec::new(),
            policy_cards: Vec::new(),
        }
    }
}

impl AgentThreadState {
    pub fn push_user_message(
        &mut self,
        id: impl Into<String>,
        content: impl Into<String>,
        ts: impl Into<String>,
    ) {
        self.messages.push(SessionMessage {
            id: id.into(),
            role: MessageRole::User,
            agent_id: Some(self.active_agent_id.clone()),
            mode: self.mode,
            content: content.into(),
            thought: None,
            tools: None,
            attachments: None,
            applied_steering: None,
            elapsed_ms: None,
            total_tokens: None,
            telemetry: None,
            checkpoint_id: None,
            timestamp: ts.into(),
        });
    }

    pub fn clear(&mut self) {
        self.messages.clear();
        self.tool_rows.clear();
        self.expanded_thoughts.clear();
        self.expanded_tools.clear();
        self.verification_cards.clear();
        self.policy_cards.clear();
    }

    pub fn toggle_thought(&mut self, msg_id: &str) {
        if !self.expanded_thoughts.remove(msg_id) {
            self.expanded_thoughts.insert(msg_id.to_string());
        }
    }

    pub fn toggle_tool(&mut self, tool_key: &str) {
        if !self.expanded_tools.remove(tool_key) {
            self.expanded_tools.insert(tool_key.to_string());
        }
    }

    pub fn cycle_agent(&mut self) {
        let idx = SUPPORTED_AGENTS
            .iter()
            .position(|a| *a == self.active_agent_id)
            .unwrap_or(0);
        self.active_agent_id = SUPPORTED_AGENTS[(idx + 1) % SUPPORTED_AGENTS.len()].to_string();
    }

    pub fn cycle_mode(&mut self) {
        self.mode = match self.mode {
            AgentMode::Vibe => AgentMode::Spec,
            AgentMode::Spec => AgentMode::Plan,
            AgentMode::Plan => AgentMode::Vibe,
        };
    }

    pub fn cycle_autonomy(&mut self) {
        self.autonomy = match self.autonomy {
            AutonomyMode::Supervised => AutonomyMode::AcceptFileChanges,
            AutonomyMode::AcceptFileChanges => AutonomyMode::ApproveForMe,
            AutonomyMode::ApproveForMe => AutonomyMode::Supervised,
        };
    }

    /// Evaluates a capability request through `policyEngine` (`deny > ask > allow`) and pushes an inline card if `Ask` or `Deny`.
    pub fn evaluate_and_record_policy(
        &mut self,
        id: impl Into<String>,
        capability: Capability,
        target: impl Into<String>,
        extra_scopes: &[PermissionScope],
    ) -> Effect {
        let target_str = target.into();
        let mut scopes = vec![PermissionScope {
            id: PermissionScopeId::Tarot,
            rules: tarot_invariant_rules(),
            source_file: None,
        }];
        scopes.extend(extra_scopes.iter().cloned());

        let decision = evaluate_capability(
            &scopes,
            capability,
            Some(&target_str),
            EvaluationOptions { headless: false },
        );

        if matches!(decision.effect, Effect::Ask | Effect::Deny) {
            self.policy_cards.push(PolicyApprovalCard {
                id: id.into(),
                capability,
                target: target_str,
                effect: decision.effect,
                resolution: if decision.effect == Effect::Deny {
                    PolicyResolution::Denied
                } else {
                    PolicyResolution::Pending
                },
            });
        }
        decision.effect
    }

    pub fn resolve_policy_card(&mut self, card_id: &str, allow_once: bool) -> bool {
        if let Some(card) = self.policy_cards.iter_mut().find(|c| c.id == card_id) {
            if card.effect == Effect::Deny {
                card.resolution = PolicyResolution::Denied;
                return false;
            }
            card.resolution = if allow_once {
                PolicyResolution::AllowedOnce
            } else {
                PolicyResolution::Denied
            };
            return true;
        }
        false
    }

    /// Ingests streaming JSON-RPC notifications (`agent/chunk`, `verification/result`) from `tarot-daemon`.
    pub fn ingest_notification(&mut self, notif: &JsonRpcNotification) {
        let Some(params) = notif.params.as_ref() else {
            return;
        };
        match notif.method.as_str() {
            "agent/chunk" => {
                let kind = params
                    .get("kind")
                    .and_then(|v| v.as_str())
                    .unwrap_or("text");
                let text = params
                    .get("text")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default();

                let needs_new_assistant = self
                    .messages
                    .last()
                    .is_none_or(|m| m.role != MessageRole::Assistant);
                if needs_new_assistant {
                    let id = format!("assistant-{}", self.messages.len() + 1);
                    self.messages.push(SessionMessage {
                        id,
                        role: MessageRole::Assistant,
                        agent_id: Some(self.active_agent_id.clone()),
                        mode: self.mode,
                        content: String::new(),
                        thought: None,
                        tools: None,
                        attachments: None,
                        applied_steering: None,
                        elapsed_ms: None,
                        total_tokens: None,
                        telemetry: None,
                        checkpoint_id: None,
                        timestamp: "stream".into(),
                    });
                }

                if let Some(last) = self.messages.last_mut() {
                    match kind {
                        "thought" => {
                            let buf = last.thought.get_or_insert_with(String::new);
                            buf.push_str(text);
                        }
                        "tool_start" => {
                            let name = params
                                .get("toolName")
                                .and_then(|v| v.as_str())
                                .unwrap_or("tool")
                                .to_string();
                            let input = params.get("input").cloned();
                            let tools = last.tools.get_or_insert_with(Vec::new);
                            tools.push(name.clone());
                            self.tool_rows
                                .entry(last.id.clone())
                                .or_default()
                                .push(ToolCallRow {
                                    name,
                                    status: ToolExecutionStatus::Running,
                                    input,
                                    output: None,
                                });
                        }
                        "tool_end" => {
                            let name = params
                                .get("toolName")
                                .and_then(|v| v.as_str())
                                .unwrap_or("tool");
                            let output = params
                                .get("output")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string());
                            let ok = params.get("ok").and_then(|v| v.as_bool()).unwrap_or(true);
                            let rows = self.tool_rows.entry(last.id.clone()).or_default();
                            if let Some(entry) = rows.iter_mut().rev().find(|t| {
                                t.name == name && t.status == ToolExecutionStatus::Running
                            }) {
                                entry.status = if ok {
                                    ToolExecutionStatus::Success
                                } else {
                                    ToolExecutionStatus::Error
                                };
                                entry.output = output;
                            } else {
                                rows.push(ToolCallRow {
                                    name: name.to_string(),
                                    status: if ok {
                                        ToolExecutionStatus::Success
                                    } else {
                                        ToolExecutionStatus::Error
                                    },
                                    input: None,
                                    output,
                                });
                            }
                        }
                        _ => {
                            last.content.push_str(text);
                        }
                    }
                }
            }
            "verification/result" => {
                let runner = params
                    .get("runner")
                    .and_then(|v| v.as_str())
                    .unwrap_or("cargo test")
                    .to_string();
                let passed = params
                    .get("passed")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let summary = params
                    .get("summary")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let mut diagnostics = Vec::new();
                if let Some(arr) = params.get("diagnostics").and_then(|v| v.as_array()) {
                    for d in arr {
                        let file_path = d
                            .get("filePath")
                            .and_then(|v| v.as_str())
                            .unwrap_or("src/main.rs")
                            .to_string();
                        let line = d.get("line").and_then(|v| v.as_u64()).unwrap_or(1) as usize;
                        let message = d
                            .get("message")
                            .and_then(|v| v.as_str())
                            .unwrap_or("diagnostic")
                            .to_string();
                        diagnostics.push(VerificationDiagnosticLink {
                            file_path,
                            line,
                            message,
                        });
                    }
                }
                self.verification_cards.push(VerificationLoopCard {
                    id: format!("verify-{}", self.verification_cards.len() + 1),
                    runner,
                    passed,
                    summary,
                    diagnostics,
                });
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tarot_protocol::permissions::{CapabilitySelector, PermissionRule};

    #[test]
    fn policy_card_enforces_deny_over_allow() {
        let mut thread = AgentThreadState::default();
        let scopes = vec![
            PermissionScope {
                id: PermissionScopeId::User,
                rules: vec![PermissionRule {
                    capability: CapabilitySelector::Single(Capability::Shell),
                    effect: Effect::Allow,
                    r#match: Some(vec!["cargo test".into()]),
                    exclude: None,
                    reason: None,
                }],
                source_file: None,
            },
            PermissionScope {
                id: PermissionScopeId::Workspace,
                rules: vec![PermissionRule {
                    capability: CapabilitySelector::Single(Capability::Shell),
                    effect: Effect::Deny,
                    r#match: Some(vec!["cargo test".into()]),
                    exclude: None,
                    reason: Some("blocked by workspace".into()),
                }],
                source_file: None,
            },
        ];

        let effect =
            thread.evaluate_and_record_policy("pol-1", Capability::Shell, "cargo test", &scopes);
        assert_eq!(effect, Effect::Deny);
        assert_eq!(thread.policy_cards.len(), 1);
        assert_eq!(thread.policy_cards[0].resolution, PolicyResolution::Denied);
        // Deny cannot be overridden by AllowOnce
        assert!(!thread.resolve_policy_card("pol-1", true));
        assert_eq!(thread.policy_cards[0].resolution, PolicyResolution::Denied);
    }

    #[test]
    fn streams_thought_tool_and_verification_notifications() {
        let mut thread = AgentThreadState::default();
        thread.ingest_notification(&JsonRpcNotification {
            jsonrpc: "2.0".into(),
            method: "agent/chunk".into(),
            params: Some(serde_json::json!({ "kind": "thought", "text": "Analyzing DAG..." })),
        });
        thread.ingest_notification(&JsonRpcNotification {
            jsonrpc: "2.0".into(),
            method: "agent/chunk".into(),
            params: Some(serde_json::json!({
                "kind": "tool_start",
                "toolName": "fs_read",
                "input": { "path": "src/main.rs" }
            })),
        });
        thread.ingest_notification(&JsonRpcNotification {
            jsonrpc: "2.0".into(),
            method: "agent/chunk".into(),
            params: Some(serde_json::json!({
                "kind": "tool_end",
                "toolName": "fs_read",
                "output": "ok",
                "ok": true
            })),
        });
        thread.ingest_notification(&JsonRpcNotification {
            jsonrpc: "2.0".into(),
            method: "verification/result".into(),
            params: Some(serde_json::json!({
                "runner": "cargo test",
                "passed": false,
                "summary": "1 failed",
                "diagnostics": [{ "filePath": "src/main.rs", "line": 42, "message": "expected u32" }]
            })),
        });

        assert_eq!(thread.messages.len(), 1);
        assert_eq!(
            thread.messages[0].thought.as_deref(),
            Some("Analyzing DAG...")
        );
        let tools = thread.tool_rows.get(&thread.messages[0].id).unwrap();
        assert_eq!(tools.len(), 1);
        assert_eq!(tools[0].status, ToolExecutionStatus::Success);
        assert_eq!(thread.verification_cards.len(), 1);
        assert!(!thread.verification_cards[0].passed);
        assert_eq!(thread.verification_cards[0].diagnostics[0].line, 42);
    }
}
