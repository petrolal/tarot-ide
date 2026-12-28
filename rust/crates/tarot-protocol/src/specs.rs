use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SpecKind {
    Feature,
    Bugfix,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SpecPhase {
    Requirements,
    Bugfix,
    Design,
    Tasks,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SpecWorkflowType {
    RequirementsFirst,
    DesignFirst,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KiroSpecConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spec_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spec_type: Option<SpecKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workflow_type: Option<SpecWorkflowType>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpecTaskProperty {
    pub number: String,
    pub description: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpecTask {
    pub line_index: usize,
    pub index: usize,
    pub title: String,
    pub completed: bool,
    pub raw_line: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub number_label: Option<String>,
    pub optional: bool,
    #[serde(default)]
    pub requirement_refs: Vec<String>,
    #[serde(default)]
    pub depends_on: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub property: Option<SpecTaskProperty>,
    #[serde(default)]
    pub validates: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpecTaskSummary {
    pub total: usize,
    pub done: usize,
    pub tasks: Vec<SpecTask>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpecInfo {
    pub slug: String,
    pub dir_path: String,
    pub kind: SpecKind,
    pub files: Vec<String>,
    pub task_summary: SpecTaskSummary,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub framework: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub framework_label: Option<String>,
}
