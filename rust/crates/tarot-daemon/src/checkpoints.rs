use chrono::Utc;
use std::path::{Path, PathBuf};
use tarot_protocol::checkpoints::{
    CheckpointDiffEntry, CheckpointFileEntry, CheckpointManifest, DiffFileStatus, RevertFilesResult,
};
use tarot_security::path_guard::is_canonical_path_inside_root;
use uuid::Uuid;

fn is_tarot_bookkeeping(rel: &str) -> bool {
    let norm = rel.replace('\\', "/");
    norm.starts_with(".tarot/checkpoints/") || norm.starts_with(".tarot/sessions/")
}

pub struct CheckpointService;

impl CheckpointService {
    pub fn create_checkpoint(
        workspace_root: &Path,
        session_id: &str,
        dirty_rel_paths: &[String],
    ) -> anyhow::Result<String> {
        let id = format!(
            "cp-{}-{}",
            Utc::now().timestamp_millis(),
            &Uuid::new_v4().to_string()[..4]
        );
        let cp_dir = workspace_root
            .join(".tarot")
            .join("checkpoints")
            .join(session_id)
            .join(&id);
        let files_dir = cp_dir.join("files");
        std::fs::create_dir_all(&files_dir)?;

        let mut entries = Vec::new();
        let mut counter = 0usize;
        for rel in dirty_rel_paths {
            if is_tarot_bookkeeping(rel) {
                continue;
            }
            let abs = workspace_root.join(rel);
            if !is_canonical_path_inside_root(&abs, workspace_root).unwrap_or(false) {
                continue;
            }
            if abs.is_file() {
                let backup_name = format!("f_{counter}.bak");
                counter += 1;
                std::fs::copy(&abs, files_dir.join(&backup_name))?;
                entries.push(CheckpointFileEntry {
                    relative_path: rel.clone(),
                    existed: true,
                    backup_name: Some(backup_name),
                });
            } else {
                entries.push(CheckpointFileEntry {
                    relative_path: rel.clone(),
                    existed: false,
                    backup_name: None,
                });
            }
        }

        let manifest = CheckpointManifest {
            id: id.clone(),
            session_id: session_id.to_string(),
            created_at: Utc::now().to_rfc3339(),
            workspace_root: workspace_root.to_string_lossy().to_string(),
            files: entries,
            baseline: None,
        };
        std::fs::write(
            cp_dir.join("manifest.json"),
            serde_json::to_string_pretty(&manifest)?,
        )?;
        Ok(id)
    }

    pub fn load_manifest(
        workspace_root: &Path,
        session_id: &str,
        checkpoint_id: &str,
    ) -> anyhow::Result<CheckpointManifest> {
        let manifest_path = workspace_root
            .join(".tarot")
            .join("checkpoints")
            .join(session_id)
            .join(checkpoint_id)
            .join("manifest.json");
        let raw = std::fs::read_to_string(manifest_path)?;
        Ok(serde_json::from_str(&raw)?)
    }

    pub fn get_checkpoint_diff(
        workspace_root: &Path,
        session_id: &str,
        checkpoint_id: &str,
        current_dirty_paths: &[String],
    ) -> anyhow::Result<Vec<CheckpointDiffEntry>> {
        let manifest = Self::load_manifest(workspace_root, session_id, checkpoint_id)?;
        let files_dir = workspace_root
            .join(".tarot")
            .join("checkpoints")
            .join(session_id)
            .join(checkpoint_id)
            .join("files");

        let mut diffs = Vec::new();
        for rel in current_dirty_paths {
            if is_tarot_bookkeeping(rel) {
                continue;
            }
            let abs = workspace_root.join(rel);
            let entry = manifest.files.iter().find(|f| f.relative_path == *rel);
            match (entry, abs.exists()) {
                (Some(e), true) if e.existed => {
                    let backup_abs_path = e
                        .backup_name
                        .as_ref()
                        .map(|b| files_dir.join(b).to_string_lossy().to_string());
                    diffs.push(CheckpointDiffEntry {
                        relative_path: rel.clone(),
                        status: DiffFileStatus::Modified,
                        backup_abs_path,
                    });
                }
                (Some(e), false) if e.existed => {
                    let backup_abs_path = e
                        .backup_name
                        .as_ref()
                        .map(|b| files_dir.join(b).to_string_lossy().to_string());
                    diffs.push(CheckpointDiffEntry {
                        relative_path: rel.clone(),
                        status: DiffFileStatus::Deleted,
                        backup_abs_path,
                    });
                }
                (_, true) => {
                    diffs.push(CheckpointDiffEntry {
                        relative_path: rel.clone(),
                        status: DiffFileStatus::Added,
                        backup_abs_path: None,
                    });
                }
                _ => {}
            }
        }
        Ok(diffs)
    }

    /// Restores files to their pre-checkpoint state. Never deletes tracked/pre-existing files
    /// that lack a recoverable backup (`skipped` instead of deleting real content).
    pub fn restore_checkpoint_files(
        workspace_root: &Path,
        session_id: &str,
        checkpoint_id: &str,
        target_rel_paths: &[String],
    ) -> anyhow::Result<RevertFilesResult> {
        let manifest = Self::load_manifest(workspace_root, session_id, checkpoint_id)?;
        let files_dir = workspace_root
            .join(".tarot")
            .join("checkpoints")
            .join(session_id)
            .join(checkpoint_id)
            .join("files");

        let mut reverted = Vec::new();
        let mut skipped = Vec::new();

        for rel in target_rel_paths {
            let abs: PathBuf = workspace_root.join(rel);
            if !is_canonical_path_inside_root(&abs, workspace_root).unwrap_or(false) {
                skipped.push(rel.clone());
                continue;
            }
            if let Some(entry) = manifest.files.iter().find(|f| f.relative_path == *rel) {
                if !entry.existed {
                    if abs.exists() {
                        std::fs::remove_file(&abs)?;
                    }
                    reverted.push(rel.clone());
                } else if let Some(ref backup) = entry.backup_name {
                    let backup_path = files_dir.join(backup);
                    if backup_path.is_file() {
                        if let Some(parent) = abs.parent() {
                            std::fs::create_dir_all(parent)?;
                        }
                        std::fs::copy(&backup_path, &abs)?;
                        reverted.push(rel.clone());
                    } else {
                        skipped.push(rel.clone());
                    }
                } else {
                    skipped.push(rel.clone());
                }
            } else {
                // Unknown pre-checkpoint state — never delete blindly.
                skipped.push(rel.clone());
            }
        }

        Ok(RevertFilesResult { reverted, skipped })
    }
}
