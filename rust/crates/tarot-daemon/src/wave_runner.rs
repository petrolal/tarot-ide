use tarot_sdd::task_graph::TaskWave;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WaveTaskStatus {
    Pending,
    WorktreeReady,
    Verified,
    Failed(String),
}

#[derive(Debug, Clone)]
pub struct WaveExecutionPlan {
    pub wave_index: usize,
    pub task_labels: Vec<String>,
    pub sequential_fallback: bool,
}

pub fn build_wave_execution_plan(wave: &TaskWave) -> WaveExecutionPlan {
    let task_labels = wave
        .tasks
        .iter()
        .map(|t| {
            t.number_label
                .clone()
                .unwrap_or_else(|| format!("task-{}", t.index))
        })
        .collect();
    WaveExecutionPlan {
        wave_index: wave.index,
        task_labels,
        sequential_fallback: wave.unsatisfiable,
    }
}
