use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Capability {
    FsRead,
    FsWrite,
    Shell,
    WebFetch,
    WebSearch,
    Mcp,
    Subagent,
    Skill,
    Power,
    Context,
    Diagnostics,
    SandboxNetwork,
    ExternalTrigger,
}

impl Capability {
    pub const ALL: &'static [Capability] = &[
        Self::FsRead,
        Self::FsWrite,
        Self::Shell,
        Self::WebFetch,
        Self::WebSearch,
        Self::Mcp,
        Self::Subagent,
        Self::Skill,
        Self::Power,
        Self::Context,
        Self::Diagnostics,
        Self::SandboxNetwork,
        Self::ExternalTrigger,
    ];
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MetaCapability {
    All,
    Builtin,
    Filesystem,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(untagged)]
pub enum CapabilitySelector {
    Single(Capability),
    Meta(MetaCapability),
}

impl CapabilitySelector {
    pub fn expand(self) -> Vec<Capability> {
        match self {
            Self::Single(c) => vec![c],
            Self::Meta(MetaCapability::All) => Capability::ALL
                .iter()
                .copied()
                .filter(|c| !matches!(c, Capability::SandboxNetwork | Capability::ExternalTrigger))
                .collect(),
            Self::Meta(MetaCapability::Builtin) => vec![
                Capability::FsRead,
                Capability::FsWrite,
                Capability::Shell,
                Capability::Context,
                Capability::Diagnostics,
            ],
            Self::Meta(MetaCapability::Filesystem) => {
                vec![Capability::FsRead, Capability::FsWrite]
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Effect {
    Deny,
    Ask,
    Allow,
    Evaluate,
}

impl Effect {
    pub fn priority(self) -> u8 {
        match self {
            Self::Deny => 0,
            Self::Ask => 1,
            Self::Allow => 2,
            Self::Evaluate => 3,
        }
    }

    pub fn is_more_restrictive_than(self, other: Self) -> bool {
        self.priority() < other.priority()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PermissionScopeId {
    Tarot,
    Administration,
    User,
    Workspace,
    Agent,
    Session,
}

impl PermissionScopeId {
    pub const ORDER: &'static [PermissionScopeId] = &[
        Self::Tarot,
        Self::Administration,
        Self::User,
        Self::Workspace,
        Self::Agent,
        Self::Session,
    ];
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionRule {
    pub capability: CapabilitySelector,
    pub effect: Effect,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r#match: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exclude: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionScope {
    pub id: PermissionScopeId,
    pub rules: Vec<PermissionRule>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_file: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PermissionsFileV1 {
    pub version: u32,
    #[serde(default)]
    pub rules: Vec<PermissionRule>,
}
