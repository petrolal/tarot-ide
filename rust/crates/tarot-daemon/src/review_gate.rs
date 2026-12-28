use crate::checkpoints::CheckpointService;
use std::path::Path;
use tarot_protocol::checkpoints::CheckpointDiffEntry;
use tarot_protocol::permissions::{Capability, Effect, PermissionScope};
use tarot_protocol::sessions::AutonomyMode;
use tarot_security::policy_engine::{EvaluationOptions, evaluate_capability};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileWriteApprovalGate {
    pub session_id: String,
    pub checkpoint_id: String,
    pub files: Vec<String>,
    pub enforcement_kind: &'static str,
}

#[derive(Debug, Clone)]
pub struct FileWriteReviewResult {
    pub gate: Option<FileWriteApprovalGate>,
    pub diff_entries: Vec<CheckpointDiffEntry>,
    pub denied_reverted: Vec<String>,
    pub denied_skipped: Vec<String>,
}

/// Re-checks every file a turn wrote against the `fs_write` permission policy,
/// auto-reverting anything `deny` covers (and `ask` when `headless == true`).
pub fn review_file_writes_for_turn(
    workspace_root: &Path,
    session_id: &str,
    checkpoint_id: &str,
    scopes: &[PermissionScope],
    dirty_paths: &[String],
    autonomy: AutonomyMode,
    headless: bool,
) -> anyhow::Result<Option<FileWriteReviewResult>> {
    let diff = CheckpointService::get_checkpoint_diff(
        workspace_root,
        session_id,
        checkpoint_id,
        dirty_paths,
    )?;
    if diff.is_empty() {
        return Ok(None);
    }

    let opts = EvaluationOptions { headless };
    let mut denied = Vec::new();
    let mut asked = Vec::new();

    for entry in &diff {
        let decision = evaluate_capability(
            scopes,
            Capability::FsWrite,
            Some(&entry.relative_path),
            opts,
        );
        match decision.effect {
            Effect::Deny => denied.push(entry.relative_path.clone()),
            Effect::Ask => {
                if !decision.defaulted || autonomy == AutonomyMode::Supervised {
                    asked.push(entry.relative_path.clone());
                }
            }
            Effect::Allow | Effect::Evaluate => {}
        }
    }

    let (denied_reverted, denied_skipped) = if !denied.is_empty() {
        let res = CheckpointService::restore_checkpoint_files(
            workspace_root,
            session_id,
            checkpoint_id,
            &denied,
        )?;
        (res.reverted, res.skipped)
    } else {
        (Vec::new(), Vec::new())
    };

    let diff_entries = diff
        .into_iter()
        .filter(|e| !denied.contains(&e.relative_path))
        .collect();

    Ok(Some(FileWriteReviewResult {
        gate: (!asked.is_empty()).then_some(FileWriteApprovalGate {
            session_id: session_id.to_string(),
            checkpoint_id: checkpoint_id.to_string(),
            files: asked,
            enforcement_kind: "advisory",
        }),
        diff_entries,
        denied_reverted,
        denied_skipped,
    }))
}
