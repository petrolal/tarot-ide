use std::path::PathBuf;
use tarot_agents::adapters::AgentRunRequest;
use tarot_agents::parsers::AgentEvent;
use tarot_agents::turn_runner::run_cli_turn;
use tarot_protocol::permissions::{PermissionScope, PermissionScopeId};
use tarot_protocol::rpc::{JSONRPC_VERSION, JsonRpcNotification};
use tarot_protocol::sessions::{AgentMode, AutonomyMode};
use tarot_security::policy_engine::tarot_invariant_rules;
use tokio::sync::mpsc;

use crate::checkpoints::CheckpointService;
use crate::review_gate::{FileWriteReviewResult, review_file_writes_for_turn};
use crate::test_loop::{TestRunnerKind, run_verification_check};

pub struct OrchestratedTurnInput {
    pub workspace_root: PathBuf,
    pub session_id: String,
    pub agent_id: String,
    pub prompt: String,
    pub mode: AgentMode,
    pub autonomy: AutonomyMode,
    pub dirty_paths_before: Vec<String>,
    pub dirty_paths_after: Vec<String>,
    pub test_runner: Option<TestRunnerKind>,
    pub max_retries: usize,
    pub headless: bool,
}

pub struct OrchestratedTurnOutcome {
    pub checkpoint_id: String,
    pub exit_code: Option<i32>,
    pub review: Option<FileWriteReviewResult>,
    pub verification_passed: bool,
}

/// Runs a full agent turn with pre-turn checkpointing, optional LSP + test-runner retry loop,
/// and mandatory `review_file_writes_for_turn` (even when the turn errors or times out).
pub async fn run_orchestrated_turn(
    input: OrchestratedTurnInput,
    notif_tx: mpsc::Sender<JsonRpcNotification>,
) -> anyhow::Result<OrchestratedTurnOutcome> {
    let checkpoint_id = CheckpointService::create_checkpoint(
        &input.workspace_root,
        &input.session_id,
        &input.dirty_paths_before,
    )?;

    let mut current_prompt = input.prompt.clone();
    let mut last_exit_code = None;
    let mut verification_passed = true;

    let attempts = input.max_retries.saturating_add(1);
    for attempt in 0..attempts {
        let (ev_tx, mut ev_rx) = mpsc::channel::<AgentEvent>(128);
        let sid = input.session_id.clone();
        let ntx = notif_tx.clone();
        let forward_task = tokio::spawn(async move {
            while let Some(ev) = ev_rx.recv().await {
                let notif = JsonRpcNotification {
                    jsonrpc: JSONRPC_VERSION.to_string(),
                    method: "agent/chunk".to_string(),
                    params: Some(serde_json::json!({
                        "sessionId": sid,
                        "event": ev,
                    })),
                };
                let _ = ntx.send(notif).await;
            }
        });

        let req = AgentRunRequest {
            agent_id: input.agent_id.clone(),
            prompt: current_prompt.clone(),
            mode: input.mode,
            autonomy: input.autonomy,
            model: None,
            effort: None,
            cwd: input.workspace_root.clone(),
            disallowed_mcp_tools: Vec::new(),
            acp_session_id: None,
            timeout_ms: 120_000,
        };

        last_exit_code = run_cli_turn(&req, None, ev_tx).await.ok().flatten();
        let _ = forward_task.await;

        if let Some(ref runner) = input.test_runner {
            let check = run_verification_check(runner.clone(), &input.workspace_root, &[]).await?;
            verification_passed = check.passed;
            if check.passed || attempt + 1 >= attempts {
                break;
            }
            current_prompt = format!(
                "{}\n\nVerification failed on previous attempt. Fix these errors:\n{}",
                input.prompt, check.feedback_summary
            );
        } else {
            break;
        }
    }

    // Invariant: `review_file_writes_for_turn` must NEVER be skipped on error or cancellation.
    let scopes = vec![PermissionScope {
        id: PermissionScopeId::Tarot,
        rules: tarot_invariant_rules(),
        source_file: None,
    }];
    let review = review_file_writes_for_turn(
        &input.workspace_root,
        &input.session_id,
        &checkpoint_id,
        &scopes,
        &input.dirty_paths_after,
        input.autonomy,
        input.headless,
    )?;

    if let Some(ref rev) = review {
        let _ = notif_tx
            .send(JsonRpcNotification {
                jsonrpc: JSONRPC_VERSION.to_string(),
                method: "review/changesetUpdated".to_string(),
                params: Some(serde_json::json!({
                    "sessionId": input.session_id,
                    "checkpointId": checkpoint_id,
                    "changedFiles": rev.diff_entries,
                    "deniedReverted": rev.denied_reverted,
                })),
            })
            .await;
    }

    Ok(OrchestratedTurnOutcome {
        checkpoint_id,
        exit_code: last_exit_code,
        review,
        verification_passed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn orchestrated_turn_enforces_review_gate_even_when_agent_binary_missing() {
        let tmp = std::env::temp_dir().join(format!("tarot_orch_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(tmp.join(".tarot/settings")).unwrap();
        std::fs::write(
            tmp.join(".tarot/settings/permissions.yaml"),
            "version: 1\nrules: []\n",
        )
        .unwrap();

        let (tx, mut rx) = mpsc::channel(16);
        let outcome = run_orchestrated_turn(
            OrchestratedTurnInput {
                workspace_root: tmp.clone(),
                session_id: "s-test".into(),
                agent_id: "nonexistent-agent-bin".into(),
                prompt: "hello".into(),
                mode: AgentMode::Spec,
                autonomy: AutonomyMode::AcceptFileChanges,
                dirty_paths_before: vec![],
                dirty_paths_after: vec![".tarot/settings/permissions.yaml".into()],
                test_runner: None,
                max_retries: 0,
                headless: false,
            },
            tx,
        )
        .await
        .unwrap();

        let rev = outcome.review.expect("review gate ran");
        assert_eq!(rev.denied_skipped, vec![".tarot/settings/permissions.yaml"]);
        let notif = rx.recv().await.expect("changeset notification");
        assert_eq!(notif.method, "review/changesetUpdated");

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
