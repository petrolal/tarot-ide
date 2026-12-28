use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum GitHookTrigger {
    #[serde(rename = "on:pre-commit")]
    PreCommit,
    #[serde(rename = "on:push")]
    Push,
    #[serde(rename = "on:pull_request")]
    PullRequest,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum HookTrigger {
    PromptSubmit,
    Stop,
    SubagentStop,
    SessionStart,
    SessionEnd,
    PreCompaction,
    PostCompaction,
    PreToolUse,
    PostToolUse,
    PermissionRequest,
    PostFileCreate,
    PostFileSave,
    PostFileDelete,
    PreTaskExecution,
    PostTaskExecution,
    #[serde(rename = "on:pre-commit")]
    OnPreCommit,
    #[serde(rename = "on:push")]
    OnPush,
    #[serde(rename = "on:pull_request")]
    OnPullRequest,
}

impl HookTrigger {
    pub fn is_git_hook(self) -> bool {
        matches!(self, Self::OnPreCommit | Self::OnPush | Self::OnPullRequest)
    }

    /// Normalizes canonical names and legacy/Kiro/git aliases to a canonical `HookTrigger`.
    pub fn parse_normalized(raw: &str) -> Option<Self> {
        let trimmed = raw.trim();
        let compact = if let Some(rest) = trimmed
            .strip_prefix("on:")
            .or_else(|| trimmed.strip_prefix("ON:"))
        {
            format!("on:{}", rest.trim_start())
        } else {
            trimmed.to_string()
        };

        match compact.as_str() {
            "PromptSubmit" | "UserPromptSubmit" => Some(Self::PromptSubmit),
            "Stop" | "AgentStop" => Some(Self::Stop),
            "SubagentStop" => Some(Self::SubagentStop),
            "SessionStart" => Some(Self::SessionStart),
            "SessionEnd" => Some(Self::SessionEnd),
            "PreCompaction" => Some(Self::PreCompaction),
            "PostCompaction" => Some(Self::PostCompaction),
            "PreToolUse" => Some(Self::PreToolUse),
            "PostToolUse" => Some(Self::PostToolUse),
            "PermissionRequest" => Some(Self::PermissionRequest),
            "PostFileCreate" | "fileCreated" => Some(Self::PostFileCreate),
            "PostFileSave" | "fileEdited" => Some(Self::PostFileSave),
            "PostFileDelete" | "fileDeleted" => Some(Self::PostFileDelete),
            "PreTaskExecution" | "PreTaskExec" => Some(Self::PreTaskExecution),
            "PostTaskExecution" | "PostTaskExec" => Some(Self::PostTaskExecution),
            "on:pre-commit" => Some(Self::OnPreCommit),
            "on:push" => Some(Self::OnPush),
            "on:pull_request" => Some(Self::OnPullRequest),
            other => match other.to_ascii_lowercase().as_str() {
                "pre-commit" | "pre_commit" | "git:pre-commit" | "gitprecommit" | "precommit" => {
                    Some(Self::OnPreCommit)
                }
                "push" | "git:push" | "gitpush" | "prepush" | "postpush" => Some(Self::OnPush),
                "pull_request" | "pull-request" | "pr" | "git:pull_request" | "gitpullrequest"
                | "pullrequest" => Some(Self::OnPullRequest),
                _ => None,
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HookConfirmOption {
    pub id: String,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HookConfirmConfig {
    pub question: String,
    pub options: Vec<HookConfirmOption>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirm_command: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HookActionType {
    Command,
    Agent,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HookAction {
    pub r#type: HookActionType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirm: Option<HookConfirmConfig>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HookScope {
    Workspace,
    Global,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HookDefinition {
    pub id: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub enabled: bool,
    pub trigger: HookTrigger,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matcher: Option<String>,
    pub timeout: u64,
    pub action: HookAction,
    pub scope: HookScope,
    pub source_file: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HookFileV1 {
    pub version: String,
    #[serde(default)]
    pub hooks: Vec<serde_json::Value>,
}
