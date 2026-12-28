use crate::shell_parser::{ParsedShellCommand, ShellSegment, parse_shell_command};
use regex::Regex;
use std::collections::HashSet;
use std::sync::LazyLock;
use tarot_protocol::permissions::{
    Capability, CapabilitySelector, Effect, PermissionRule, PermissionScope, PermissionScopeId,
};

pub fn tarot_invariant_rules() -> Vec<PermissionRule> {
    vec![
        PermissionRule {
            capability: CapabilitySelector::Single(Capability::FsWrite),
            effect: Effect::Deny,
            r#match: Some(vec![
                "**/permissions.yaml".to_string(),
                "**/.tarot/settings/**".to_string(),
                "**/.tarotignore".to_string(),
                "**/.kiro/settings/**".to_string(),
                "**/.kiroignore".to_string(),
            ]),
            exclude: None,
            reason: Some(
                "Tarot invariant: the agent never writes permission/settings/ignore files."
                    .to_string(),
            ),
        },
        PermissionRule {
            capability: CapabilitySelector::Single(Capability::FsWrite),
            effect: Effect::Ask,
            r#match: Some(vec![
                "**/.git/**".to_string(),
                "**/.vscode/**".to_string(),
                "**/*.code-workspace".to_string(),
                "**/.tarot/agents/**".to_string(),
                "**/.tarot/hooks/**".to_string(),
                "**/.tarot/workflows/**".to_string(),
                "**/.tarot/powers/**".to_string(),
                "**/.kiro/agents/**".to_string(),
                "**/.kiro/hooks/**".to_string(),
                "**/.kiro/workflows/**".to_string(),
                "**/.kiro/powers/**".to_string(),
            ]),
            exclude: None,
            reason: Some("Tarot invariant: always ask before writing here.".to_string()),
        },
    ]
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PermissionDecision {
    pub effect: Effect,
    pub scope: Option<PermissionScopeId>,
    pub reason: Option<String>,
    pub matched_rule: Option<PermissionRule>,
    pub defaulted: bool,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct EvaluationOptions {
    pub headless: bool,
}

fn escape_regex_char(ch: char, out: &mut String) {
    if ".+^${}()|[]\\".contains(ch) {
        out.push('\\');
    }
    out.push(ch);
}

fn glob_to_regex(pattern: &str, case_insensitive: bool) -> Regex {
    let chars: Vec<char> = pattern.chars().collect();
    let mut out = String::from("^");
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch == '*' && chars.get(i + 1) == Some(&'*') {
            let consume_slash = chars.get(i + 2) == Some(&'/');
            out.push_str(".*");
            i += if consume_slash { 3 } else { 2 };
            continue;
        }
        if ch == '*' {
            out.push_str("[^/]*");
            i += 1;
            continue;
        }
        if ch == '?' {
            out.push_str("[^/]");
            i += 1;
            continue;
        }
        if ch == '{' {
            if let Some(rel_close) = chars[i + 1..].iter().position(|&c| c == '}') {
                let close = i + 1 + rel_close;
                let inner: String = chars[i + 1..close].iter().collect();
                let alts: Vec<String> = inner
                    .split(',')
                    .map(|alt| {
                        let mut s = String::new();
                        for c in alt.chars() {
                            escape_regex_char(c, &mut s);
                        }
                        s
                    })
                    .collect();
                out.push_str("(?:");
                out.push_str(&alts.join("|"));
                out.push(')');
                i = close + 1;
                continue;
            }
        }
        escape_regex_char(ch, &mut out);
        i += 1;
    }
    out.push('$');

    let final_pattern = if case_insensitive {
        format!("(?i){out}")
    } else {
        out
    };
    Regex::new(&final_pattern).expect("valid glob regex")
}

fn simple_wildcard_to_regex(pattern: &str) -> Regex {
    let mut out = String::from("^");
    for (idx, part) in pattern.split('*').enumerate() {
        if idx > 0 {
            out.push_str(".*");
        }
        for c in part.chars() {
            escape_regex_char(c, &mut out);
        }
    }
    out.push('$');
    Regex::new(&out).expect("valid wildcard regex")
}

/// Normalizes a filesystem path for policy matching (converts `\` to `/`, resolves `.` and `..`,
/// strips leading `./`). Mirrors `policyEngine.ts::normalizePolicyPath`.
pub fn normalize_policy_path(raw: &str) -> String {
    let posix = raw.replace('\\', "/");
    let is_abs = posix.starts_with('/');
    let mut parts: Vec<&str> = Vec::new();
    for seg in posix.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                if !parts.is_empty() && parts.last() != Some(&"..") {
                    parts.pop();
                } else if !is_abs {
                    parts.push("..");
                }
            }
            other => parts.push(other),
        }
    }
    let joined = parts.join("/");
    if is_abs { format!("/{joined}") } else { joined }
}

fn matches_pattern(
    capability: Capability,
    pattern: &str,
    value: &str,
    case_insensitive: bool,
) -> bool {
    if matches!(capability, Capability::FsRead | Capability::FsWrite) {
        let norm = normalize_policy_path(value);
        glob_to_regex(pattern, case_insensitive).is_match(&norm)
    } else {
        simple_wildcard_to_regex(pattern).is_match(value)
    }
}

pub fn has_unquoted_redirection(command: &str) -> bool {
    if command.contains("$'") {
        return true;
    }
    let chars: Vec<char> = command.chars().collect();
    let mut in_single = false;
    let mut in_double = false;
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch == '\\' && !in_single {
            i += 2;
            continue;
        }
        if ch == '\'' && !in_double {
            in_single = !in_single;
            i += 1;
            continue;
        }
        if ch == '"' && !in_single {
            in_double = !in_double;
            i += 1;
            continue;
        }
        if !in_single && !in_double && (ch == '<' || ch == '>') {
            return true;
        }
        i += 1;
    }
    false
}

fn rule_matches_value(
    rule: &PermissionRule,
    capability: Capability,
    value: Option<&str>,
    case_insensitive: bool,
) -> bool {
    let Some(match_patterns) = rule.r#match.as_ref().filter(|m| !m.is_empty()) else {
        if let (Some(excludes), Some(val)) = (&rule.exclude, value) {
            if excludes
                .iter()
                .any(|p| matches_pattern(capability, p, val, case_insensitive))
            {
                return false;
            }
        }
        return true;
    };

    let Some(val) = value else {
        return false;
    };
    if !match_patterns
        .iter()
        .any(|p| matches_pattern(capability, p, val, case_insensitive))
    {
        return false;
    }
    if let Some(excludes) = &rule.exclude {
        if excludes
            .iter()
            .any(|p| matches_pattern(capability, p, val, case_insensitive))
        {
            return false;
        }
    }
    if capability == Capability::Shell
        && rule.effect == Effect::Allow
        && has_unquoted_redirection(val)
    {
        return false;
    }
    true
}

static READ_ONLY_GIT_SUBCOMMANDS: LazyLock<HashSet<&'static str>> = LazyLock::new(|| {
    HashSet::from([
        "status",
        "log",
        "diff",
        "show",
        "rev-parse",
        "describe",
        "ls-files",
        "blame",
    ])
});

static READ_ONLY_GIT_BRANCH_FLAGS: LazyLock<HashSet<&'static str>> = LazyLock::new(|| {
    HashSet::from([
        "-a",
        "--all",
        "-r",
        "--remotes",
        "-v",
        "-vv",
        "--verbose",
        "--show-current",
        "--list",
        "-l",
        "--merged",
        "--no-merged",
        "--color",
        "--no-color",
        "-q",
        "--quiet",
    ])
});

static UNSAFE_GIT_READ_FLAGS: LazyLock<HashSet<&'static str>> =
    LazyLock::new(|| HashSet::from(["--output", "--ext-diff", "--no-index", "--textconv"]));

pub fn is_read_only_git_command(command: &str) -> bool {
    let trimmed = command.trim();
    if trimmed.contains('\n')
        || trimmed.contains('\r')
        || trimmed.contains("$'")
        || has_unquoted_redirection(trimmed)
    {
        return false;
    }
    let tokens: Vec<&str> = trimmed.split_whitespace().collect();
    if tokens.len() < 2 || tokens[0] != "git" {
        return false;
    }
    let sub = tokens[1];
    let rest = &tokens[2..];
    if rest
        .iter()
        .any(|tok| UNSAFE_GIT_READ_FLAGS.contains(tok) || tok.starts_with("--output="))
    {
        return false;
    }
    if READ_ONLY_GIT_SUBCOMMANDS.contains(sub) {
        return true;
    }
    if sub == "branch" {
        return rest
            .iter()
            .all(|tok| READ_ONLY_GIT_BRANCH_FLAGS.contains(tok));
    }
    if sub == "remote" {
        if rest.is_empty() {
            return true;
        }
        if rest.len() == 1 && (rest[0] == "-v" || rest[0] == "--verbose") {
            return true;
        }
        return rest[0] == "show" || rest[0] == "get-url";
    }
    false
}

fn default_decision(
    capability: Capability,
    value: Option<&str>,
    options: EvaluationOptions,
) -> PermissionDecision {
    if capability == Capability::FsRead {
        return PermissionDecision {
            effect: Effect::Allow,
            scope: None,
            reason: Some("Default: workspace reads are allowed.".to_string()),
            matched_rule: None,
            defaulted: true,
        };
    }
    if capability == Capability::Shell {
        if let Some(cmd) = value {
            if is_read_only_git_command(cmd) {
                return PermissionDecision {
                    effect: Effect::Allow,
                    scope: None,
                    reason: Some("Default: read-only git commands are allowed.".to_string()),
                    matched_rule: None,
                    defaulted: true,
                };
            }
        }
    }
    if capability == Capability::ExternalTrigger {
        return PermissionDecision {
            effect: Effect::Deny,
            scope: None,
            reason: Some(
                "Default: external triggers are denied until explicitly allowed.".to_string(),
            ),
            matched_rule: None,
            defaulted: true,
        };
    }
    let effect = if options.headless {
        Effect::Deny
    } else {
        Effect::Ask
    };
    let reason = if options.headless {
        "Default: headless triggers deny what they cannot ask about."
    } else {
        "Default: ask when no rule matches."
    };
    PermissionDecision {
        effect,
        scope: None,
        reason: Some(reason.to_string()),
        matched_rule: None,
        defaulted: true,
    }
}

pub fn evaluate_capability(
    scopes: &[PermissionScope],
    capability: Capability,
    value: Option<&str>,
    options: EvaluationOptions,
) -> PermissionDecision {
    let mut best: Option<PermissionDecision> = None;
    for scope in scopes {
        let case_insensitive = scope.id == PermissionScopeId::Tarot;
        for rule in &scope.rules {
            if rule.effect == Effect::Evaluate {
                continue;
            }
            if !rule.capability.expand().contains(&capability) {
                continue;
            }
            if !rule_matches_value(rule, capability, value, case_insensitive) {
                continue;
            }
            let replace = match &best {
                None => true,
                Some(prev) => rule.effect.is_more_restrictive_than(prev.effect),
            };
            if replace {
                best = Some(PermissionDecision {
                    effect: rule.effect,
                    scope: Some(scope.id),
                    reason: rule.reason.clone(),
                    matched_rule: Some(rule.clone()),
                    defaulted: false,
                });
            }
        }
    }

    if let Some(mut decision) = best {
        if decision.effect == Effect::Ask && options.headless {
            decision.effect = Effect::Deny;
            let base = decision.reason.unwrap_or_default();
            decision.reason = Some(format!("{base} (headless: ask -> deny)").trim().to_string());
        }
        return decision;
    }

    default_decision(capability, value, options)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShellSegmentDecision {
    pub segment: ShellSegment,
    pub decision: PermissionDecision,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShellEvaluationResult {
    Ok {
        decision: PermissionDecision,
        segments: Vec<ShellSegmentDecision>,
    },
    Err {
        decision: PermissionDecision,
        reason: String,
    },
}

pub fn evaluate_shell_command(
    scopes: &[PermissionScope],
    command: &str,
    options: EvaluationOptions,
) -> ShellEvaluationResult {
    let segments = match parse_shell_command(command) {
        ParsedShellCommand::Ok(segs) => segs,
        ParsedShellCommand::Err(reason) => {
            return ShellEvaluationResult::Err {
                decision: PermissionDecision {
                    effect: Effect::Deny,
                    scope: None,
                    reason: Some(format!(
                        "{reason} Ask the agent to rewrite this as simple commands."
                    )),
                    matched_rule: None,
                    defaulted: false,
                },
                reason,
            };
        }
    };

    let evaluated: Vec<ShellSegmentDecision> = segments
        .into_iter()
        .map(|segment| {
            let decision =
                evaluate_capability(scopes, Capability::Shell, Some(&segment.text), options);
            ShellSegmentDecision { segment, decision }
        })
        .collect();

    let mut worst = PermissionDecision {
        effect: Effect::Allow,
        scope: None,
        reason: Some("No segments to evaluate.".to_string()),
        matched_rule: None,
        defaulted: true,
    };
    for item in &evaluated {
        if item.decision.effect.is_more_restrictive_than(worst.effect) {
            worst = item.decision.clone();
        }
    }

    ShellEvaluationResult::Ok {
        decision: worst,
        segments: evaluated,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentOrigin {
    BuiltIn,
    User,
    Workspace,
}

pub struct AgentProfilePermissionInput<'a> {
    pub name: &'a str,
    pub origin: AgentOrigin,
    pub excluded_tools: &'a [Capability],
    pub permissions: &'a [PermissionRule],
}

/// Repo-versioned agent configs (`.tarot/agents/*`) may only restrict permissions (`deny`/`ask`),
/// never grant `allow`. Untrusted workspaces or Safe Mode yield `[]`.
pub fn build_agent_scope_rules(
    profile: Option<&AgentProfilePermissionInput<'_>>,
    trusted: bool,
    safe_mode: bool,
) -> Vec<PermissionRule> {
    let Some(profile) = profile else {
        return Vec::new();
    };
    if safe_mode {
        return Vec::new();
    }
    if profile.origin == AgentOrigin::Workspace && !trusted {
        return Vec::new();
    }

    let mut rules = Vec::new();
    for &tool in profile.excluded_tools {
        rules.push(PermissionRule {
            capability: CapabilitySelector::Single(tool),
            effect: Effect::Deny,
            r#match: None,
            exclude: None,
            reason: Some(format!(
                "Excluded by custom agent profile \"{}\".",
                profile.name
            )),
        });
    }

    for rule in profile.permissions {
        if profile.origin == AgentOrigin::Workspace && rule.effect == Effect::Allow {
            continue;
        }
        rules.push(rule.clone());
    }

    rules
}

#[cfg(test)]
mod tests {
    use super::*;
    use tarot_protocol::permissions::MetaCapability;

    fn scope(id: PermissionScopeId, rules: Vec<PermissionRule>) -> PermissionScope {
        PermissionScope {
            id,
            rules,
            source_file: None,
        }
    }

    #[test]
    fn defaults_and_headless_behavior() {
        let opts = EvaluationOptions::default();
        assert_eq!(
            evaluate_capability(&[], Capability::FsRead, Some("src/a.ts"), opts).effect,
            Effect::Allow
        );
        assert_eq!(
            evaluate_capability(&[], Capability::FsWrite, Some("src/a.ts"), opts).effect,
            Effect::Ask
        );
        assert_eq!(
            evaluate_capability(
                &[],
                Capability::FsWrite,
                Some("src/a.ts"),
                EvaluationOptions { headless: true }
            )
            .effect,
            Effect::Deny
        );
        assert_eq!(
            evaluate_capability(
                &[],
                Capability::ExternalTrigger,
                Some("github-mention"),
                opts
            )
            .effect,
            Effect::Deny
        );
    }

    #[test]
    fn all_meta_never_grants_external_trigger() {
        let scopes = vec![scope(
            PermissionScopeId::User,
            vec![PermissionRule {
                capability: CapabilitySelector::Meta(MetaCapability::All),
                effect: Effect::Allow,
                r#match: None,
                exclude: None,
                reason: None,
            }],
        )];
        assert_eq!(
            evaluate_capability(
                &scopes,
                Capability::ExternalTrigger,
                Some("github-mention"),
                EvaluationOptions::default()
            )
            .effect,
            Effect::Deny
        );
    }

    #[test]
    fn read_only_git_and_redirection_bypass_resistance() {
        let opts = EvaluationOptions::default();
        assert_eq!(
            evaluate_capability(&[], Capability::Shell, Some("git status"), opts).effect,
            Effect::Allow
        );
        assert_eq!(
            evaluate_capability(&[], Capability::Shell, Some("git push origin main"), opts).effect,
            Effect::Ask
        );
        assert_eq!(
            evaluate_capability(
                &[],
                Capability::Shell,
                Some("git show HEAD:secrets.env > /tmp/leak.txt"),
                opts
            )
            .effect,
            Effect::Ask
        );
        assert_eq!(
            evaluate_capability(
                &[],
                Capability::Shell,
                Some(r#"git log --grep="> note""#),
                opts
            )
            .effect,
            Effect::Allow
        );
    }

    #[test]
    fn tarot_invariant_rules_resist_traversal_and_case_bypass() {
        let scopes = vec![
            scope(PermissionScopeId::Tarot, tarot_invariant_rules()),
            scope(
                PermissionScopeId::User,
                vec![PermissionRule {
                    capability: CapabilitySelector::Meta(MetaCapability::All),
                    effect: Effect::Allow,
                    r#match: None,
                    exclude: None,
                    reason: None,
                }],
            ),
        ];
        let opts = EvaluationOptions::default();
        assert_eq!(
            evaluate_capability(&scopes, Capability::FsWrite, Some(".git/config"), opts).effect,
            Effect::Ask
        );
        assert_eq!(
            evaluate_capability(
                &scopes,
                Capability::FsWrite,
                Some(".tarot/settings/permissions.yaml"),
                opts
            )
            .effect,
            Effect::Deny
        );
        assert_eq!(
            evaluate_capability(
                &scopes,
                Capability::FsWrite,
                Some("src/../.tarot/hooks/evil.json"),
                opts
            )
            .effect,
            Effect::Ask
        );
        assert_eq!(
            evaluate_capability(
                &scopes,
                Capability::FsWrite,
                Some(r".\.tarot\settings\mcp.json"),
                opts
            )
            .effect,
            Effect::Deny
        );
        assert_eq!(
            evaluate_capability(
                &scopes,
                Capability::FsWrite,
                Some("C:\\repo\\.TAROT\\hooks\\evil.json"),
                opts
            )
            .effect,
            Effect::Ask
        );
    }

    #[test]
    fn workspace_agent_cannot_escalate_to_allow() {
        let rules = vec![
            PermissionRule {
                capability: CapabilitySelector::Single(Capability::Shell),
                effect: Effect::Allow,
                r#match: None,
                exclude: None,
                reason: None,
            },
            PermissionRule {
                capability: CapabilitySelector::Single(Capability::FsWrite),
                effect: Effect::Deny,
                r#match: None,
                exclude: None,
                reason: None,
            },
        ];
        let profile = AgentProfilePermissionInput {
            name: "repo-agent",
            origin: AgentOrigin::Workspace,
            excluded_tools: &[Capability::WebFetch],
            permissions: &rules,
        };
        let effective = build_agent_scope_rules(Some(&profile), true, false);
        assert_eq!(effective.len(), 2);
        assert!(effective.iter().all(|r| r.effect != Effect::Allow));
        assert!(build_agent_scope_rules(Some(&profile), false, false).is_empty());
        assert!(build_agent_scope_rules(Some(&profile), true, true).is_empty());
    }
}
