use crate::sessions::ReasoningEffort;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkflowInputHint {
    Prompt,
    File,
    String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CompletionSignal {
    Success,
    NeedInput,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RepeatMaxAction {
    Abort,
    Continue,
    Pause,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ParallelJoinPolicy {
    All,
    AllSettled,
    Any,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum WatchHandlerKind {
    #[serde(rename = "github-pr")]
    GithubPr,
    #[serde(rename = "command")]
    Command,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkflowRunStatus {
    Pending,
    Running,
    Paused,
    Completed,
    Failed,
    Aborted,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkflowPauseReason {
    NeedsInput,
    Boundary,
    IterationCap,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkflowStepStatus {
    Pending,
    Running,
    Paused,
    Completed,
    Failed,
    Skipped,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StopConditionFileCheck {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub json_path: Option<String>,
    pub value: serde_json::Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepeatStopCondition {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contains_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub completion_signal: Option<CompletionSignal>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_check: Option<StopConditionFileCheck>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum WorkflowNode {
    #[serde(rename_all = "camelCase")]
    Step {
        id: String,
        agent: String,
        prompt: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        artifacts: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        capture_output: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        completion: Option<CompletionSignal>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        model_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        effort_level: Option<ReasoningEffort>,
    },
    #[serde(rename_all = "camelCase")]
    Sequence {
        id: String,
        steps: Vec<WorkflowNode>,
    },
    #[serde(rename_all = "camelCase")]
    Repeat {
        id: String,
        max_iterations: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        on_max_iterations: Option<RepeatMaxAction>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stop_condition: Option<RepeatStopCondition>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stop_when: Option<String>,
        steps: Vec<WorkflowNode>,
    },
    #[serde(rename_all = "camelCase")]
    Parallel {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        join_policy: Option<ParallelJoinPolicy>,
        branches: Vec<WorkflowNode>,
    },
    #[serde(rename_all = "camelCase")]
    Watch {
        id: String,
        handler: WatchHandlerKind,
        config: HashMap<String, serde_json::Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        idle_timeout_sec: Option<u64>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowRecipe {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inputs: Option<HashMap<String, WorkflowInputHint>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort_level: Option<ReasoningEffort>,
    pub steps: Vec<WorkflowNode>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendMessageSignal {
    pub severity: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowStepState {
    pub id: String,
    pub status: WorkflowStepStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub signal: Option<SendMessageSignal>,
    pub iterations: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowRunState {
    pub id: String,
    pub recipe_name: String,
    pub created_at: String,
    pub updated_at: String,
    pub status: WorkflowRunStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pause_reason: Option<WorkflowPauseReason>,
    #[serde(default)]
    pub inputs: HashMap<String, String>,
    #[serde(default)]
    pub step_states: HashMap<String, WorkflowStepState>,
    #[serde(default)]
    pub outputs: HashMap<String, String>,
    #[serde(default)]
    pub artifacts: HashMap<String, String>,
    #[serde(default)]
    pub repeat_progress: HashMap<String, u32>,
    #[serde(default)]
    pub watch_cursors: HashMap<String, serde_json::Value>,
    #[serde(default)]
    pub watch_terminal: HashMap<String, bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}
