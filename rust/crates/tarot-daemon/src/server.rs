use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tarot_agents::mcp_client::parse_mcp_config_json;
use tarot_agents::process_runner::{exec_simple, resolve_binary_path};
use tarot_protocol::mcp::McpScope;
use tarot_protocol::permissions::{Capability, PermissionScope, PermissionScopeId};
use tarot_protocol::rpc::{JsonRpcRequest, JsonRpcResponse, methods};
use tarot_protocol::sessions::{AgentMode, AgentSession, AutonomyMode};
use tarot_sdd::spec_service::list_workspace_specs;
use tarot_sdd::task_graph::{TaskGraphOptions, compute_task_waves};
use tarot_security::policy_engine::{
    EvaluationOptions, evaluate_capability, tarot_invariant_rules,
};
use tarot_security::safe_mode::SafeModeController;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::Mutex;

use crate::checkpoints::CheckpointService;
use crate::dev_server::DevServerSupervisor;
use crate::diff_hunk::{compute_diff_hunks, reject_hunk};
use crate::wave_runner::build_wave_execution_plan;
use crate::worktree::WorktreeManager;

pub struct DaemonState {
    pub workspace_root: Option<PathBuf>,
    pub trusted: bool,
    pub safe_mode: SafeModeController,
    pub sessions: HashMap<String, AgentSession>,
    pub supervisor: DevServerSupervisor,
}

impl Default for DaemonState {
    fn default() -> Self {
        Self {
            workspace_root: None,
            trusted: false,
            safe_mode: SafeModeController::from_env(false),
            sessions: HashMap::new(),
            supervisor: DevServerSupervisor::new(),
        }
    }
}

fn param_str<'a>(req: &'a JsonRpcRequest, key: &str) -> Option<&'a str> {
    req.params
        .as_ref()
        .and_then(|p| p.get(key))
        .and_then(|v| v.as_str())
}

pub async fn handle_request(
    state: Arc<Mutex<DaemonState>>,
    req: JsonRpcRequest,
) -> JsonRpcResponse {
    let req_id = req.id.clone();
    match req.method.as_str() {
        methods::WORKSPACE_OPEN => {
            let Some(root_str) = param_str(&req, "workspaceRoot") else {
                return JsonRpcResponse::err(req.id, -32602, "Missing workspaceRoot");
            };
            let root_path = PathBuf::from(root_str);
            let mut guard = state.lock().await;
            guard.workspace_root = Some(root_path.clone());
            JsonRpcResponse::ok(
                req.id,
                serde_json::json!({
                    "workspaceRoot": root_path,
                    "safeMode": guard.safe_mode.is_active(),
                    "trusted": guard.trusted,
                }),
            )
        }
        methods::WORKSPACE_TRUST => {
            let trusted = req
                .params
                .as_ref()
                .and_then(|p| p.get("trusted"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let mut guard = state.lock().await;
            guard.trusted = trusted;
            JsonRpcResponse::ok(req.id, serde_json::json!({ "trusted": guard.trusted }))
        }
        methods::WORKSPACE_SAFE_MODE => {
            let guard = state.lock().await;
            JsonRpcResponse::ok(
                req.id,
                serde_json::json!({ "active": guard.safe_mode.is_active() }),
            )
        }
        methods::SPEC_LIST => {
            let guard = state.lock().await;
            let root = param_str(&req, "workspaceRoot")
                .map(PathBuf::from)
                .or_else(|| guard.workspace_root.clone());
            let Some(root_path) = root else {
                return JsonRpcResponse::err(req.id, -32602, "No workspaceRoot open");
            };
            match list_workspace_specs(&root_path) {
                Ok(specs) => JsonRpcResponse::ok(req.id, serde_json::json!({ "specs": specs })),
                Err(e) => JsonRpcResponse::err(req.id, -32000, format!("spec/list failed: {e}")),
            }
        }
        methods::SPEC_GET => {
            let Some(slug) = param_str(&req, "slug") else {
                return JsonRpcResponse::err(req.id, -32602, "Missing slug");
            };
            let guard = state.lock().await;
            let Some(root_path) = guard.workspace_root.clone() else {
                return JsonRpcResponse::err(req.id, -32602, "No workspaceRoot open");
            };
            match list_workspace_specs(&root_path) {
                Ok(specs) => {
                    if let Some(spec) = specs.into_iter().find(|s| s.slug == slug) {
                        let waves = compute_task_waves(
                            &spec.task_summary.tasks,
                            TaskGraphOptions::default(),
                        );
                        let wave_json: Vec<serde_json::Value> = waves
                            .into_iter()
                            .map(|w| {
                                serde_json::json!({
                                    "index": w.index,
                                    "unsatisfiable": w.unsatisfiable,
                                    "taskCount": w.tasks.len(),
                                    "tasks": w.tasks,
                                })
                            })
                            .collect();
                        JsonRpcResponse::ok(
                            req.id,
                            serde_json::json!({ "spec": spec, "waves": wave_json }),
                        )
                    } else {
                        JsonRpcResponse::err(req_id, -32004, format!("Spec not found: {slug}"))
                    }
                }
                Err(e) => JsonRpcResponse::err(req.id, -32000, format!("spec/get failed: {e}")),
            }
        }
        methods::SPEC_RUN_WAVE => {
            let Some(slug) = param_str(&req, "slug") else {
                return JsonRpcResponse::err(req_id, -32602, "Missing slug");
            };
            let guard = state.lock().await;
            let Some(root_path) = guard.workspace_root.clone() else {
                return JsonRpcResponse::err(req_id, -32602, "No workspaceRoot open");
            };
            match list_workspace_specs(&root_path) {
                Ok(specs) => {
                    let Some(spec) = specs.into_iter().find(|s| s.slug == slug) else {
                        return JsonRpcResponse::err(
                            req_id,
                            -32004,
                            format!("Spec not found: {slug}"),
                        );
                    };
                    let waves =
                        compute_task_waves(&spec.task_summary.tasks, TaskGraphOptions::default());
                    let Some(first_wave) = waves.first() else {
                        return JsonRpcResponse::ok(
                            req_id,
                            serde_json::json!({ "status": "all_done", "plans": [] }),
                        );
                    };
                    let plan = build_wave_execution_plan(first_wave);
                    JsonRpcResponse::ok(
                        req_id,
                        serde_json::json!({
                            "waveIndex": plan.wave_index,
                            "taskLabels": plan.task_labels,
                            "sequentialFallback": plan.sequential_fallback,
                        }),
                    )
                }
                Err(e) => JsonRpcResponse::err(req_id, -32000, format!("spec/runWave failed: {e}")),
            }
        }
        methods::AGENT_LIST_SESSIONS => {
            let guard = state.lock().await;
            let list: Vec<&AgentSession> = guard.sessions.values().collect();
            JsonRpcResponse::ok(req.id, serde_json::json!({ "sessions": list }))
        }
        methods::AGENT_START_TURN => {
            let Some(prompt) = param_str(&req, "prompt") else {
                return JsonRpcResponse::err(req.id, -32602, "Missing prompt");
            };
            let agent_id = param_str(&req, "agentId").unwrap_or("claude").to_string();
            let session_id = param_str(&req, "sessionId")
                .map(str::to_string)
                .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
            let mut guard = state.lock().await;
            let now = chrono::Utc::now().to_rfc3339();
            let repo_root = guard
                .workspace_root
                .as_ref()
                .map(|p| p.to_string_lossy().to_string());
            let session =
                guard
                    .sessions
                    .entry(session_id.clone())
                    .or_insert_with(|| AgentSession {
                        id: session_id.clone(),
                        title: prompt.chars().take(48).collect(),
                        created_at: now.clone(),
                        updated_at: now.clone(),
                        active_agent_id: agent_id.clone(),
                        mode: AgentMode::Spec,
                        autonomy: AutonomyMode::Supervised,
                        repo_root,
                        worktree_path: None,
                        worktree_branch: None,
                        output_style_id: None,
                        parked_approvals: None,
                        messages: Vec::new(),
                    });
            session.updated_at = now;
            JsonRpcResponse::ok(
                req.id,
                serde_json::json!({ "sessionId": session_id, "agentId": agent_id, "status": "queued" }),
            )
        }
        methods::REVIEW_GET_CHANGESET => {
            let before = param_str(&req, "beforeText").unwrap_or("");
            let after = param_str(&req, "afterText").unwrap_or("");
            let hunks = compute_diff_hunks(before, after);
            JsonRpcResponse::ok(req.id, serde_json::json!({ "hunks": hunks }))
        }
        methods::REVIEW_REJECT_HUNK => {
            let before = param_str(&req, "beforeText").unwrap_or("");
            let after = param_str(&req, "afterText").unwrap_or("");
            let hunk_id = req
                .params
                .as_ref()
                .and_then(|p| p.get("hunkId"))
                .and_then(|v| v.as_u64())
                .unwrap_or(0) as usize;
            match reject_hunk(before, after, hunk_id) {
                Some(updated) => {
                    JsonRpcResponse::ok(req.id, serde_json::json!({ "updatedText": updated }))
                }
                None => JsonRpcResponse::err(req.id, -32602, "Invalid hunkId"),
            }
        }
        methods::REVIEW_REWIND_CHECKPOINT => {
            let Some(session_id) = param_str(&req, "sessionId") else {
                return JsonRpcResponse::err(req.id, -32602, "Missing sessionId");
            };
            let Some(checkpoint_id) = param_str(&req, "checkpointId") else {
                return JsonRpcResponse::err(req.id, -32602, "Missing checkpointId");
            };
            let files: Vec<String> = req
                .params
                .as_ref()
                .and_then(|p| p.get("files"))
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();
            let guard = state.lock().await;
            let Some(root_path) = guard.workspace_root.clone() else {
                return JsonRpcResponse::err(req.id, -32602, "No workspaceRoot open");
            };
            match CheckpointService::restore_checkpoint_files(
                &root_path,
                session_id,
                checkpoint_id,
                &files,
            ) {
                Ok(res) => JsonRpcResponse::ok(req.id, serde_json::json!(res)),
                Err(e) => JsonRpcResponse::err(req.id, -32000, format!("rewind failed: {e}")),
            }
        }
        methods::SERVICE_START => {
            let Some(name) = param_str(&req, "name").map(str::to_string) else {
                return JsonRpcResponse::err(req_id, -32602, "Missing service name");
            };
            let Some(binary) = param_str(&req, "binary").map(str::to_string) else {
                return JsonRpcResponse::err(req_id, -32602, "Missing service binary");
            };
            let args: Vec<String> = req
                .params
                .as_ref()
                .and_then(|p| p.get("args"))
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();
            let mut guard = state.lock().await;
            let cwd = guard.workspace_root.clone();
            match guard
                .supervisor
                .start_service(&name, &binary, &args, cwd.as_deref())
            {
                Ok(()) => JsonRpcResponse::ok(
                    req_id,
                    serde_json::json!({ "name": name, "status": "Running" }),
                ),
                Err(e) => {
                    JsonRpcResponse::err(req_id, -32000, format!("service/start failed: {e}"))
                }
            }
        }
        methods::SERVICE_STATUS => {
            let Some(name) = param_str(&req, "name").map(str::to_string) else {
                return JsonRpcResponse::err(req_id, -32602, "Missing service name");
            };
            let max_lines = req
                .params
                .as_ref()
                .and_then(|p| p.get("maxLines"))
                .and_then(|v| v.as_u64())
                .unwrap_or(50) as usize;
            let guard = state.lock().await;
            let status = format!("{:?}", guard.supervisor.status(&name));
            let logs = guard.supervisor.get_logs(&name, max_lines).await;
            JsonRpcResponse::ok(
                req_id,
                serde_json::json!({ "name": name, "status": status, "logs": logs }),
            )
        }
        methods::SERVICE_STOP => {
            let Some(name) = param_str(&req, "name") else {
                return JsonRpcResponse::err(req.id, -32602, "Missing service name");
            };
            let mut guard = state.lock().await;
            let stopped = guard.supervisor.stop_service(name).await;
            JsonRpcResponse::ok(
                req_id,
                serde_json::json!({ "name": name, "stopped": stopped }),
            )
        }
        methods::MCP_LIST_SERVERS => {
            let guard = state.lock().await;
            if guard.safe_mode.is_active() || !guard.trusted {
                return JsonRpcResponse::ok(
                    req.id,
                    serde_json::json!({ "servers": [], "blockedReason": "safe_mode_or_untrusted" }),
                );
            }
            let Some(root_path) = guard.workspace_root.clone() else {
                return JsonRpcResponse::err(req.id, -32602, "No workspaceRoot open");
            };
            let mcp_path = root_path.join(".tarot").join("settings").join("mcp.json");
            if !mcp_path.is_file() {
                return JsonRpcResponse::ok(req.id, serde_json::json!({ "servers": [] }));
            }
            let raw = std::fs::read_to_string(&mcp_path).unwrap_or_default();
            let (servers, errors) = parse_mcp_config_json(
                &raw,
                McpScope::Workspace,
                &mcp_path.to_string_lossy(),
                false,
            );
            JsonRpcResponse::ok(
                req.id,
                serde_json::json!({ "servers": servers, "errors": errors }),
            )
        }
        methods::MCP_CALL_TOOL | methods::MCP_INSPECT_RESOURCE => {
            let Some(tool) = param_str(&req, "tool").or_else(|| param_str(&req, "resource")) else {
                return JsonRpcResponse::err(req_id, -32602, "Missing tool or resource");
            };
            let scopes = vec![PermissionScope {
                id: PermissionScopeId::Tarot,
                rules: tarot_invariant_rules(),
                source_file: None,
            }];
            let decision = evaluate_capability(
                &scopes,
                Capability::Mcp,
                Some(tool),
                EvaluationOptions { headless: false },
            );
            JsonRpcResponse::ok(
                req_id,
                serde_json::json!({
                    "tool": tool,
                    "policyEffect": decision.effect,
                    "reason": decision.reason,
                }),
            )
        }
        methods::WORKTREE_LIST => {
            let guard = state.lock().await;
            let Some(root_path) = guard.workspace_root.clone() else {
                return JsonRpcResponse::err(req.id, -32602, "No workspaceRoot open");
            };
            match WorktreeManager::list(&root_path).await {
                Ok(wts) => {
                    let items: Vec<serde_json::Value> = wts
                        .into_iter()
                        .map(|w| serde_json::json!({ "path": w.path, "branch": w.branch }))
                        .collect();
                    JsonRpcResponse::ok(req.id, serde_json::json!({ "worktrees": items }))
                }
                Err(e) => {
                    JsonRpcResponse::err(req.id, -32000, format!("worktree/list failed: {e}"))
                }
            }
        }
        methods::WORKTREE_VERIFY => {
            let guard = state.lock().await;
            let target = param_str(&req, "worktreePath")
                .map(PathBuf::from)
                .or_else(|| guard.workspace_root.clone());
            let Some(dir) = target else {
                return JsonRpcResponse::err(req.id, -32602, "Missing worktreePath");
            };
            let runner = param_str(&req, "command").unwrap_or("cargo");
            let Some(bin) = resolve_binary_path(runner, None) else {
                return JsonRpcResponse::err(req_id, -32000, format!("Binary not found: {runner}"));
            };
            let args: Vec<String> = req
                .params
                .as_ref()
                .and_then(|p| p.get("args"))
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_else(|| vec!["test".to_string()]);
            match exec_simple(&bin, &args, Some(&dir), std::time::Duration::from_secs(120)).await {
                Ok(res) => JsonRpcResponse::ok(
                    req.id,
                    serde_json::json!({
                        "passed": res.exit_code == Some(0),
                        "exitCode": res.exit_code,
                        "stdout": res.stdout,
                        "stderr": res.stderr,
                    }),
                ),
                Err(e) => JsonRpcResponse::err(req.id, -32000, format!("verify failed: {e}")),
            }
        }
        other => JsonRpcResponse::err(req.id, -32601, format!("Method not found: {other}")),
    }
}

pub async fn serve_stdio(state: Arc<Mutex<DaemonState>>) -> anyhow::Result<()> {
    let stdin = tokio::io::stdin();
    let mut stdout = tokio::io::stdout();
    let mut lines = BufReader::new(stdin).lines();

    while let Some(line) = lines.next_line().await? {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let resp = match serde_json::from_str::<JsonRpcRequest>(trimmed) {
            Ok(req) => handle_request(Arc::clone(&state), req).await,
            Err(e) => JsonRpcResponse::err(
                tarot_protocol::rpc::RequestId::Number(0),
                -32700,
                format!("Parse error: {e}"),
            ),
        };
        let encoded = serde_json::to_string(&resp)?;
        stdout.write_all(encoded.as_bytes()).await?;
        stdout.write_all(b"\n").await?;
        stdout.flush().await?;
    }
    Ok(())
}

#[cfg(unix)]
pub async fn serve_unix_socket(
    state: Arc<Mutex<DaemonState>>,
    socket_path: PathBuf,
) -> anyhow::Result<()> {
    if socket_path.exists() {
        let _ = std::fs::remove_file(&socket_path);
    }
    if let Some(parent) = socket_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let listener = tokio::net::UnixListener::bind(&socket_path)?;
    loop {
        let (stream, _) = listener.accept().await?;
        let st = Arc::clone(&state);
        tokio::spawn(async move {
            let (reader, mut writer) = stream.into_split();
            let mut lines = BufReader::new(reader).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let resp = match serde_json::from_str::<JsonRpcRequest>(trimmed) {
                    Ok(req) => handle_request(Arc::clone(&st), req).await,
                    Err(e) => JsonRpcResponse::err(
                        tarot_protocol::rpc::RequestId::Number(0),
                        -32700,
                        format!("Parse error: {e}"),
                    ),
                };
                if let Ok(encoded) = serde_json::to_string(&resp) {
                    let _ = writer.write_all(encoded.as_bytes()).await;
                    let _ = writer.write_all(b"\n").await;
                    let _ = writer.flush().await;
                }
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tarot_protocol::rpc::{JSONRPC_VERSION, RequestId};

    #[tokio::test]
    async fn handles_workspace_open_and_spec_list() {
        let state = Arc::new(Mutex::new(DaemonState::default()));
        let tmp = std::env::temp_dir().join(format!("tarot_daemon_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(tmp.join(".tarot/specs/demo")).unwrap();
        std::fs::write(tmp.join(".tarot/specs/demo/tasks.md"), "- [ ] 1.1 Demo\n").unwrap();

        let open_req = JsonRpcRequest {
            jsonrpc: JSONRPC_VERSION.into(),
            id: RequestId::Number(1),
            method: methods::WORKSPACE_OPEN.into(),
            params: Some(serde_json::json!({ "workspaceRoot": tmp })),
        };
        let open_resp = handle_request(Arc::clone(&state), open_req).await;
        assert!(open_resp.error.is_none());

        let list_req = JsonRpcRequest {
            jsonrpc: JSONRPC_VERSION.into(),
            id: RequestId::Number(2),
            method: methods::SPEC_LIST.into(),
            params: None,
        };
        let list_resp = handle_request(Arc::clone(&state), list_req).await;
        let specs = list_resp.result.unwrap()["specs"].as_array().unwrap().len();
        assert_eq!(specs, 1);

        let get_req = JsonRpcRequest {
            jsonrpc: JSONRPC_VERSION.into(),
            id: RequestId::Number(3),
            method: methods::SPEC_GET.into(),
            params: Some(serde_json::json!({ "slug": "demo" })),
        };
        let get_resp = handle_request(Arc::clone(&state), get_req).await;
        assert_eq!(
            get_resp.result.unwrap()["waves"].as_array().unwrap().len(),
            1
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn handles_review_hunks_and_mcp_policy() {
        let state = Arc::new(Mutex::new(DaemonState::default()));
        let diff_req = JsonRpcRequest {
            jsonrpc: JSONRPC_VERSION.into(),
            id: RequestId::Number(10),
            method: methods::REVIEW_GET_CHANGESET.into(),
            params: Some(serde_json::json!({ "beforeText": "a\nb\n", "afterText": "a\nc\n" })),
        };
        let diff_resp = handle_request(Arc::clone(&state), diff_req).await;
        assert_eq!(
            diff_resp.result.unwrap()["hunks"].as_array().unwrap().len(),
            1
        );

        let mcp_req = JsonRpcRequest {
            jsonrpc: JSONRPC_VERSION.into(),
            id: RequestId::Number(11),
            method: methods::MCP_CALL_TOOL.into(),
            params: Some(serde_json::json!({ "tool": "postgres.query" })),
        };
        let mcp_resp = handle_request(Arc::clone(&state), mcp_req).await;
        assert_eq!(mcp_resp.result.unwrap()["policyEffect"], "ask");
    }
}
