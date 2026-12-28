use tarot_protocol::specs::{SpecInfo, SpecKind, SpecPhase};
use tarot_sdd::spec_service::{SpecStepperStep, compute_spec_stepper_steps};
use tarot_sdd::task_graph::{TaskGraphOptions, TaskWave, compute_task_waves};

#[derive(Debug, Clone)]
pub struct SpecCanvasState {
    pub active_spec: Option<SpecInfo>,
    pub active_phase: SpecPhase,
    pub stepper: Vec<SpecStepperStep>,
    pub waves: Vec<TaskWave>,
}

impl SpecCanvasState {
    pub fn from_spec(spec: SpecInfo, active_file: &str) -> Self {
        let active_phase = match active_file {
            "bugfix.md" => SpecPhase::Bugfix,
            "design.md" => SpecPhase::Design,
            "tasks.md" => SpecPhase::Tasks,
            _ => SpecPhase::Requirements,
        };
        let stepper = compute_spec_stepper_steps(active_file, spec.kind, false);
        let waves = compute_task_waves(&spec.task_summary.tasks, TaskGraphOptions::default());
        Self {
            active_spec: Some(spec),
            active_phase,
            stepper,
            waves,
        }
    }

    pub fn empty() -> Self {
        Self {
            active_spec: None,
            active_phase: SpecPhase::Requirements,
            stepper: compute_spec_stepper_steps("requirements.md", SpecKind::Feature, false),
            waves: Vec::new(),
        }
    }

    pub fn has_cycle_fallback(&self) -> bool {
        self.waves.iter().any(|w| w.unsatisfiable)
    }

    pub fn current_wave_number(&self) -> usize {
        self.waves.first().map(|w| w.index).unwrap_or(1)
    }

    pub fn progress_counts(&self) -> (usize, usize) {
        self.active_spec
            .as_ref()
            .map(|s| (s.task_summary.done, s.task_summary.total))
            .unwrap_or((0, 0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tarot_sdd::task_parser::parse_tasks_markdown;

    fn make_spec_with_tasks(md: &str) -> SpecInfo {
        let summary = parse_tasks_markdown(md);
        SpecInfo {
            slug: "demo-spec".into(),
            dir_path: ".tarot/specs/demo-spec".into(),
            kind: SpecKind::Feature,
            files: vec![
                "requirements.md".into(),
                "design.md".into(),
                "tasks.md".into(),
            ],
            task_summary: summary,
            source: None,
            framework: None,
            framework_label: None,
        }
    }

    #[test]
    fn acyclic_spec_computes_waves_without_cycle_warning() {
        let spec = make_spec_with_tasks("- [x] 1.1 Done\n- [ ] 1.2 Next\n  _Depends: 1.1_\n");
        let canvas = SpecCanvasState::from_spec(spec, "tasks.md");
        assert_eq!(canvas.progress_counts(), (1, 2));
        assert_eq!(canvas.waves.len(), 1);
        assert!(!canvas.has_cycle_fallback());
        assert_eq!(canvas.current_wave_number(), 1);
    }

    #[test]
    fn cyclic_dag_triggers_sequential_fallback_warning() {
        let spec =
            make_spec_with_tasks("- [ ] 2.1 A\n  _Depends: 2.2_\n- [ ] 2.2 B\n  _Depends: 2.1_\n");
        let canvas = SpecCanvasState::from_spec(spec, "tasks.md");
        assert!(canvas.has_cycle_fallback());
    }
}
