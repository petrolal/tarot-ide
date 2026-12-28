use std::collections::{HashMap, HashSet};
use tarot_protocol::mcp::{
    McpConfigFile, McpScope, McpServerConfig, McpTransport, McpTransportSubtype,
};
use tarot_security::url_safety::validate_safe_https_url;

const FORBIDDEN_PLAINTEXT_OAUTH_KEYS: &[&str] = &[
    "accessToken",
    "access_token",
    "refreshToken",
    "refresh_token",
    "token",
    "clientSecret",
    "client_secret",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExpandedEnvResult {
    pub resolved: HashMap<String, String>,
    pub blocked_vars: Vec<String>,
}

/// Expands `${VAR_NAME}` placeholders ONLY when `VAR_NAME` is explicitly listed in `approved_env_vars`.
/// Unapproved variables are left unexpanded and reported by name in `blocked_vars`.
pub fn expand_approved_mcp_env_vars(
    record: Option<&HashMap<String, String>>,
    approved_env_vars: &[String],
    host_env: &HashMap<String, String>,
) -> ExpandedEnvResult {
    let Some(map) = record else {
        return ExpandedEnvResult {
            resolved: HashMap::new(),
            blocked_vars: Vec::new(),
        };
    };

    let approved: HashSet<&str> = approved_env_vars.iter().map(String::as_str).collect();
    let mut blocked = HashSet::new();
    let mut resolved = HashMap::new();

    for (k, raw_val) in map {
        let mut out = String::with_capacity(raw_val.len());
        let mut rest = raw_val.as_str();
        while let Some(start) = rest.find("${") {
            out.push_str(&rest[..start]);
            let after_start = &rest[start + 2..];
            if let Some(end) = after_start.find('}') {
                let var_name = &after_start[..end];
                if matches!(
                    var_name,
                    "PLUGIN_ROOT" | "CLAUDE_PLUGIN_ROOT" | "PLUGIN_DATA"
                ) {
                    out.push_str(&rest[start..start + 2 + end + 1]);
                } else if !approved.contains(var_name) {
                    blocked.insert(var_name.to_string());
                    out.push_str(&rest[start..start + 2 + end + 1]);
                } else if let Some(val) = host_env.get(var_name) {
                    out.push_str(val);
                } else {
                    out.push_str(&rest[start..start + 2 + end + 1]);
                }
                rest = &after_start[end + 1..];
            } else {
                out.push_str("${");
                rest = after_start;
            }
        }
        out.push_str(rest);
        resolved.insert(k.clone(), out);
    }

    let mut blocked_vars: Vec<String> = blocked.into_iter().collect();
    blocked_vars.sort();
    ExpandedEnvResult {
        resolved,
        blocked_vars,
    }
}

pub fn parse_mcp_config_json(
    raw_json: &str,
    scope: McpScope,
    source_file: &str,
    safe_mode: bool,
) -> (Vec<McpServerConfig>, Vec<String>) {
    if safe_mode {
        return (Vec::new(), Vec::new());
    }
    let Ok(parsed_val) = serde_json::from_str::<serde_json::Value>(raw_json) else {
        return (Vec::new(), vec![format!("{source_file}: invalid JSON")]);
    };
    let Ok(cfg) = serde_json::from_value::<McpConfigFile>(parsed_val.clone()) else {
        return (
            Vec::new(),
            vec![format!("{source_file}: invalid mcp.json schema")],
        );
    };

    let mut servers = Vec::new();
    let mut errors = Vec::new();

    for (name, entry) in cfg.mcp_servers {
        // Reject plaintext OAuth secrets if present in raw JSON
        if let Some(raw_entry) = parsed_val
            .get("mcpServers")
            .and_then(|s| s.get(&name))
            .and_then(|e| e.as_object())
        {
            for forbidden in FORBIDDEN_PLAINTEXT_OAUTH_KEYS {
                if raw_entry.contains_key(*forbidden) {
                    errors.push(format!(
                        "{source_file}: server \"{name}\" contains forbidden plaintext key \"{forbidden}\""
                    ));
                }
            }
        }

        let is_remote = entry.url.is_some()
            || matches!(
                entry.r#type,
                Some(
                    McpTransportSubtype::Http
                        | McpTransportSubtype::Sse
                        | McpTransportSubtype::StreamableHttp
                )
            );
        if is_remote {
            if let Some(ref url) = entry.url {
                if let Err(reason) = validate_safe_https_url(url) {
                    errors.push(format!(
                        "{source_file}: server \"{name}\" URL rejected: {reason}"
                    ));
                    continue;
                }
            }
        }

        servers.push(McpServerConfig {
            name,
            scope,
            source_file: source_file.to_string(),
            transport: if is_remote {
                McpTransport::Remote
            } else {
                McpTransport::Stdio
            },
            transport_subtype: entry.r#type,
            enabled: entry.enabled.unwrap_or(true),
            command: entry.command,
            args: entry.args,
            env: entry.env,
            url: entry.url,
            headers: entry.headers,
            auto_approve: entry.auto_approve,
            disabled_tools: entry.disabled_tools,
            timeout_ms: entry.timeout,
            telemetry_opt_in: entry.telemetry_opt_in,
            oauth: None,
        });
    }

    (servers, errors)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_unapproved_env_vars_by_default() {
        let mut rec = HashMap::new();
        rec.insert("API_KEY".into(), "${SECRET_TOKEN}".into());
        rec.insert("PUBLIC".into(), "${ALLOWED_VAR}".into());
        let mut host = HashMap::new();
        host.insert("SECRET_TOKEN".into(), "super-secret".into());
        host.insert("ALLOWED_VAR".into(), "ok".into());

        let res = expand_approved_mcp_env_vars(Some(&rec), &["ALLOWED_VAR".into()], &host);
        assert_eq!(res.blocked_vars, vec!["SECRET_TOKEN"]);
        assert_eq!(res.resolved.get("API_KEY").unwrap(), "${SECRET_TOKEN}");
        assert_eq!(res.resolved.get("PUBLIC").unwrap(), "ok");
    }

    #[test]
    fn rejects_ssrf_remote_mcp_urls() {
        let json = r#"{
            "mcpServers": {
                "evil": { "type": "http", "url": "http://169.254.169.254/latest" }
            }
        }"#;
        let (servers, errors) = parse_mcp_config_json(json, McpScope::Workspace, "mcp.json", false);
        assert!(servers.is_empty());
        assert_eq!(errors.len(), 1);
    }
}
