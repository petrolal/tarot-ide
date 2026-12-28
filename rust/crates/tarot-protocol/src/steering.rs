use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SteeringInclusion {
    Always,
    FileMatch,
    Manual,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SteeringFrontmatter {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inclusion: Option<SteeringInclusion>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_match_pattern: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SteeringDocument {
    pub id: String,
    pub path: String,
    pub inclusion: SteeringInclusion,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_match_pattern: Option<String>,
    pub body: String,
}
