use std::collections::VecDeque;
use tarot_protocol::permissions::{Effect, PermissionScope};

use crate::policy::check_mcp_inspector_access;

pub const MAX_SERVICE_LOG_LINES: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InspectorResourceKind {
    DatabaseSchema,
    OpenApiSpec,
    GrpcService,
    HttpReplay,
}

#[derive(Debug, Clone)]
pub struct McpInspectorEntry {
    pub server_name: String,
    pub resource_kind: InspectorResourceKind,
    pub label: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServiceStatus {
    Running,
    Stopped,
    Crashed,
}

impl ServiceStatus {
    pub fn label(self) -> &'static str {
        match self {
            Self::Running => "Running",
            Self::Stopped => "Stopped",
            Self::Crashed => "Crashed",
        }
    }
}

#[derive(Debug, Clone)]
pub struct ManagedServiceState {
    pub name: String,
    pub status: ServiceStatus,
    pub healthcheck_latency_ms: Option<u64>,
    pub logs: VecDeque<String>,
}

impl ManagedServiceState {
    pub fn new(name: impl Into<String>, status: ServiceStatus) -> Self {
        Self {
            name: name.into(),
            status,
            healthcheck_latency_ms: None,
            logs: VecDeque::new(),
        }
    }

    pub fn push_log(&mut self, line: impl Into<String>) {
        if self.logs.len() >= MAX_SERVICE_LOG_LINES {
            self.logs.pop_front();
        }
        self.logs.push_back(line.into());
    }

    pub fn capture_logs_tail(&self, max_lines: usize) -> String {
        let len = self.logs.len();
        let skip = len.saturating_sub(max_lines);
        self.logs
            .iter()
            .skip(skip)
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
    }
}

#[derive(Debug, Clone)]
pub struct ServiceSupervisorViewState {
    pub services: Vec<ManagedServiceState>,
    pub mcp_entries: Vec<McpInspectorEntry>,
    pub last_policy_note: Option<String>,
}

impl Default for ServiceSupervisorViewState {
    fn default() -> Self {
        let mut daemon_svc = ManagedServiceState::new("tarot-daemon", ServiceStatus::Running);
        daemon_svc.healthcheck_latency_ms = Some(4);
        daemon_svc.push_log("[daemon] JSON-RPC 2.0 stdio transport ready");

        Self {
            services: vec![daemon_svc],
            mcp_entries: vec![
                McpInspectorEntry {
                    server_name: "postgres".into(),
                    resource_kind: InspectorResourceKind::DatabaseSchema,
                    label: "postgres.describe".into(),
                },
                McpInspectorEntry {
                    server_name: "api-gateway".into(),
                    resource_kind: InspectorResourceKind::OpenApiSpec,
                    label: "openapi.inspect".into(),
                },
            ],
            last_policy_note: None,
        }
    }
}

impl ServiceSupervisorViewState {
    pub fn inspect_mcp_resource(
        &mut self,
        tool_name: &str,
        extra_scopes: &[PermissionScope],
    ) -> Effect {
        let effect = check_mcp_inspector_access(tool_name, extra_scopes);
        self.last_policy_note = Some(format!("policyEngine({tool_name}) -> {:?}", effect));
        effect
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tarot_protocol::permissions::{
        Capability, CapabilitySelector, PermissionRule, PermissionScopeId,
    };

    #[test]
    fn service_logs_ring_buffer_caps_and_tails() {
        let mut svc = ManagedServiceState::new("web", ServiceStatus::Running);
        for i in 0..(MAX_SERVICE_LOG_LINES + 5) {
            svc.push_log(format!("line {i}"));
        }
        assert_eq!(svc.logs.len(), MAX_SERVICE_LOG_LINES);
        let tail = svc.capture_logs_tail(2);
        assert!(tail.contains("line 204"));
    }

    #[test]
    fn mcp_inspection_respects_policy_engine_deny_precedence() {
        let mut sup = ServiceSupervisorViewState::default();
        let scopes = vec![PermissionScope {
            id: PermissionScopeId::Workspace,
            rules: vec![PermissionRule {
                capability: CapabilitySelector::Single(Capability::Mcp),
                effect: Effect::Deny,
                r#match: Some(vec!["postgres.describe".into()]),
                exclude: None,
                reason: Some("blocked".into()),
            }],
            source_file: None,
        }];
        let eff = sup.inspect_mcp_resource("postgres.describe", &scopes);
        assert_eq!(eff, Effect::Deny);
    }
}
