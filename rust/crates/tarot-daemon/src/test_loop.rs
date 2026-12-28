use std::path::Path;
use std::time::Duration;
use tarot_agents::process_runner::{exec_simple, resolve_binary_path};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TestRunnerKind {
    CargoTest,
    Pytest,
    GoTest,
}

impl TestRunnerKind {
    pub fn binary(&self) -> &'static str {
        match self {
            Self::CargoTest => "cargo",
            Self::Pytest => "pytest",
            Self::GoTest => "go",
        }
    }

    pub fn args(&self) -> Vec<String> {
        match self {
            Self::CargoTest => vec!["test".into()],
            Self::Pytest => vec![],
            Self::GoTest => vec!["test".into(), "./...".into()],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerificationLoopResult {
    pub passed: bool,
    pub exit_code: Option<i32>,
    pub feedback_summary: String,
}

/// Runs a configured language test-runner (`cargo test`, `pytest`, `go test`) in `worktree_dir`
/// and produces bounded feedback for automatic agent turn self-correction.
pub async fn run_verification_check(
    kind: TestRunnerKind,
    worktree_dir: &Path,
    lsp_errors: &[String],
) -> anyhow::Result<VerificationLoopResult> {
    if !lsp_errors.is_empty() {
        let summary = format!(
            "LSP reported {} error(s):\n{}",
            lsp_errors.len(),
            lsp_errors.join("\n")
        );
        return Ok(VerificationLoopResult {
            passed: false,
            exit_code: None,
            feedback_summary: summary,
        });
    }

    let bin = resolve_binary_path(kind.binary(), None)
        .ok_or_else(|| anyhow::anyhow!("Test runner binary '{}' not found", kind.binary()))?;
    let res = exec_simple(
        &bin,
        &kind.args(),
        Some(worktree_dir),
        Duration::from_secs(180),
    )
    .await?;
    let passed = res.exit_code == Some(0);
    let combined = format!("{}\n{}", res.stdout, res.stderr);
    let tail: Vec<&str> = combined.lines().rev().take(40).collect();
    let feedback_summary = tail.into_iter().rev().collect::<Vec<_>>().join("\n");

    Ok(VerificationLoopResult {
        passed,
        exit_code: res.exit_code,
        feedback_summary,
    })
}
