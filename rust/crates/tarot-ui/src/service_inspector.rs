use tarot_protocol::permissions::{Capability, Effect, PermissionScope, PermissionScopeId};
use tarot_security::policy_engine::{
    EvaluationOptions, evaluate_capability, tarot_invariant_rules,
};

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

pub fn check_mcp_inspector_access(tool_name: &str, extra_scopes: &[PermissionScope]) -> Effect {
    let mut scopes = vec![PermissionScope {
        id: PermissionScopeId::Tarot,
        rules: tarot_invariant_rules(),
        source_file: None,
    }];
    scopes.extend(extra_scopes.iter().cloned());
    evaluate_capability(
        &scopes,
        Capability::Mcp,
        Some(tool_name),
        EvaluationOptions { headless: false },
    )
    .effect
}
