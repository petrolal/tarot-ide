use std::path::{Path, PathBuf};
use std::time::Duration;
use tarot_agents::process_runner::{exec_simple, resolve_binary_path};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorktreeInfo {
    pub path: PathBuf,
    pub branch: Option<String>,
}

pub struct WorktreeManager;

impl WorktreeManager {
    pub async fn list(repo_root: &Path) -> anyhow::Result<Vec<WorktreeInfo>> {
        let git = resolve_binary_path("git", None)
            .ok_or_else(|| anyhow::anyhow!("git binary not found"))?;
        let res = exec_simple(
            &git,
            &[
                "-C".into(),
                repo_root.to_string_lossy().to_string(),
                "worktree".into(),
                "list".into(),
                "--porcelain".into(),
            ],
            None,
            Duration::from_secs(10),
        )
        .await?;

        let mut worktrees = Vec::new();
        let mut current_path: Option<PathBuf> = None;
        let mut current_branch: Option<String> = None;
        for line in res.stdout.lines() {
            if let Some(p) = line.strip_prefix("worktree ") {
                if let Some(prev) = current_path.take() {
                    worktrees.push(WorktreeInfo {
                        path: prev,
                        branch: current_branch.take(),
                    });
                }
                current_path = Some(PathBuf::from(p));
            } else if let Some(b) = line.strip_prefix("branch ") {
                current_branch = Some(b.to_string());
            }
        }
        if let Some(prev) = current_path {
            worktrees.push(WorktreeInfo {
                path: prev,
                branch: current_branch,
            });
        }
        Ok(worktrees)
    }

    pub async fn create(
        repo_root: &Path,
        worktree_path: &Path,
        branch: &str,
    ) -> anyhow::Result<()> {
        let git = resolve_binary_path("git", None)
            .ok_or_else(|| anyhow::anyhow!("git binary not found"))?;
        let res = exec_simple(
            &git,
            &[
                "-C".into(),
                repo_root.to_string_lossy().to_string(),
                "worktree".into(),
                "add".into(),
                "-b".into(),
                branch.to_string(),
                worktree_path.to_string_lossy().to_string(),
            ],
            None,
            Duration::from_secs(15),
        )
        .await?;
        if res.exit_code != Some(0) {
            anyhow::bail!("git worktree add failed: {}", res.stderr);
        }
        Ok(())
    }

    pub async fn remove(repo_root: &Path, worktree_path: &Path) -> anyhow::Result<()> {
        let git = resolve_binary_path("git", None)
            .ok_or_else(|| anyhow::anyhow!("git binary not found"))?;
        let res = exec_simple(
            &git,
            &[
                "-C".into(),
                repo_root.to_string_lossy().to_string(),
                "worktree".into(),
                "remove".into(),
                "--force".into(),
                worktree_path.to_string_lossy().to_string(),
            ],
            None,
            Duration::from_secs(15),
        )
        .await?;
        if res.exit_code != Some(0) {
            anyhow::bail!("git worktree remove failed: {}", res.stderr);
        }
        Ok(())
    }
}
