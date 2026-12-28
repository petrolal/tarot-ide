use crate::task_parser::parse_tasks_markdown;
use std::path::Path;
use tarot_protocol::specs::{SpecInfo, SpecKind, SpecPhase, SpecTaskSummary};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpecStepperStep {
    pub index: usize,
    pub phase: SpecPhase,
    pub file_name: &'static str,
    pub label: &'static str,
    pub active: bool,
}

pub fn compute_spec_stepper_steps(
    active_file_name: &str,
    kind: SpecKind,
    design_first: bool,
) -> Vec<SpecStepperStep> {
    let base: [(SpecPhase, &'static str, &'static str); 3] = match (kind, design_first) {
        (SpecKind::Bugfix, _) => [
            (SpecPhase::Bugfix, "bugfix.md", "Bugfix"),
            (SpecPhase::Design, "design.md", "Design"),
            (SpecPhase::Tasks, "tasks.md", "Task list"),
        ],
        (SpecKind::Feature, true) => [
            (SpecPhase::Design, "design.md", "Design"),
            (SpecPhase::Requirements, "requirements.md", "Requirements"),
            (SpecPhase::Tasks, "tasks.md", "Task list"),
        ],
        (SpecKind::Feature, false) => [
            (SpecPhase::Requirements, "requirements.md", "Requirements"),
            (SpecPhase::Design, "design.md", "Design"),
            (SpecPhase::Tasks, "tasks.md", "Task list"),
        ],
    };

    base.into_iter()
        .enumerate()
        .map(|(idx, (phase, file_name, label))| SpecStepperStep {
            index: idx + 1,
            phase,
            file_name,
            label,
            active: file_name == active_file_name,
        })
        .collect()
}

/// Discovers `.tarot/specs/<slug>/` entries under `workspace_root`.
pub fn list_workspace_specs(workspace_root: &Path) -> std::io::Result<Vec<SpecInfo>> {
    let specs_dir = workspace_root.join(".tarot").join("specs");
    if !specs_dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for entry in std::fs::read_dir(&specs_dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let slug = entry.file_name().to_string_lossy().to_string();
        let mut files = Vec::new();
        for f in ["requirements.md", "bugfix.md", "design.md", "tasks.md"] {
            if path.join(f).is_file() {
                files.push(f.to_string());
            }
        }
        let kind = if files.iter().any(|f| f == "bugfix.md") {
            SpecKind::Bugfix
        } else {
            SpecKind::Feature
        };
        let task_summary = if let Ok(tasks_md) = std::fs::read_to_string(path.join("tasks.md")) {
            parse_tasks_markdown(&tasks_md)
        } else {
            SpecTaskSummary {
                total: 0,
                done: 0,
                tasks: Vec::new(),
            }
        };
        out.push(SpecInfo {
            slug,
            dir_path: path.to_string_lossy().to_string(),
            kind,
            files,
            task_summary,
            source: Some("tarot".to_string()),
            framework: Some("tarot".to_string()),
            framework_label: Some("Tarot".to_string()),
        });
    }
    out.sort_by(|a, b| a.slug.cmp(&b.slug));
    Ok(out)
}
