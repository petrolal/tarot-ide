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
}
