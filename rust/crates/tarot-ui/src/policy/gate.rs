use tarot_protocol::permissions::{Capability, Effect, PermissionScope, PermissionScopeId};
use tarot_security::policy_engine::{
    EvaluationOptions, evaluate_capability, tarot_invariant_rules,
};
use tarot_security::safe_mode::{SAFE_MODE_ENV_VAR, parse_safe_mode_env_flag};

pub fn is_safe_mode_from_env() -> bool {
    parse_safe_mode_env_flag(std::env::var(SAFE_MODE_ENV_VAR).ok().as_deref())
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
