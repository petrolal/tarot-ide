use serde::{Deserialize, Serialize};

pub const JSONRPC_VERSION: &str = "2.0";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum RequestId {
    Number(i64),
    String(String),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct JsonRpcRequest {
    pub jsonrpc: String,
    pub id: RequestId,
    pub method: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub params: Option<serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct JsonRpcNotification {
    pub jsonrpc: String,
    pub method: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub params: Option<serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct JsonRpcError {
    pub code: i32,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct JsonRpcResponse {
    pub jsonrpc: String,
    pub id: RequestId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<JsonRpcError>,
}

impl JsonRpcResponse {
    pub fn ok(id: RequestId, result: serde_json::Value) -> Self {
        Self {
            jsonrpc: JSONRPC_VERSION.to_string(),
            id,
            result: Some(result),
            error: None,
        }
    }

    pub fn err(id: RequestId, code: i32, message: impl Into<String>) -> Self {
        Self {
            jsonrpc: JSONRPC_VERSION.to_string(),
            id,
            result: None,
            error: Some(JsonRpcError {
                code,
                message: message.into(),
                data: None,
            }),
        }
    }
}

pub mod methods {
    pub const WORKSPACE_OPEN: &str = "workspace/open";
    pub const WORKSPACE_TRUST: &str = "workspace/trust";
    pub const WORKSPACE_SAFE_MODE: &str = "workspace/safeMode";

    pub const SPEC_LIST: &str = "spec/list";
    pub const SPEC_GET: &str = "spec/get";
    pub const SPEC_ADVANCE_PHASE: &str = "spec/advancePhase";
    pub const SPEC_RUN_WAVE: &str = "spec/runWave";
    pub const SPEC_DRIFT_CHECK: &str = "spec/driftCheck";

    pub const AGENT_START_TURN: &str = "agent/startTurn";
    pub const AGENT_CANCEL_TURN: &str = "agent/cancelTurn";
    pub const AGENT_LIST_SESSIONS: &str = "agent/listSessions";
    pub const AGENT_LOAD_SESSION: &str = "agent/loadSession";
    pub const AGENT_APPROVE_PERMISSION: &str = "agent/approvePermission";

    pub const REVIEW_GET_CHANGESET: &str = "review/getChangeset";
    pub const REVIEW_ACCEPT_HUNK: &str = "review/acceptHunk";
    pub const REVIEW_REJECT_HUNK: &str = "review/rejectHunk";
    pub const REVIEW_REWIND_CHECKPOINT: &str = "review/rewindCheckpoint";

    pub const SERVICE_START: &str = "service/start";
    pub const SERVICE_STOP: &str = "service/stop";
    pub const SERVICE_RESTART: &str = "service/restart";
    pub const SERVICE_STATUS: &str = "service/status";

    pub const MCP_LIST_SERVERS: &str = "mcp/listServers";
    pub const MCP_LIST_TOOLS: &str = "mcp/listTools";
    pub const MCP_CALL_TOOL: &str = "mcp/callTool";
    pub const MCP_INSPECT_RESOURCE: &str = "mcp/inspectResource";

    pub const WORKTREE_LIST: &str = "worktree/list";
    pub const WORKTREE_CREATE: &str = "worktree/create";
    pub const WORKTREE_VERIFY: &str = "worktree/verify";
    pub const WORKTREE_MERGE: &str = "worktree/merge";
    pub const WORKTREE_CLEANUP: &str = "worktree/cleanup";
}
