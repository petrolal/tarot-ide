use std::collections::HashSet;
use tarot_protocol::specs::SpecTask;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TaskWave {
    pub index: usize,
    pub tasks: Vec<SpecTask>,
    pub unsatisfiable: bool,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct TaskGraphOptions {
    pub include_optional: bool,
}

/// Groups incomplete, eligible tasks from `tasks.md` into dependency-ordered waves (Kahn's algorithm).
pub fn compute_task_waves(tasks: &[SpecTask], options: TaskGraphOptions) -> Vec<TaskWave> {
    let mut satisfied = HashSet::new();
    for task in tasks {
        if let Some(ref label) = task.number_label {
            if task.completed || (task.optional && !options.include_optional) {
                satisfied.insert(label.clone());
            }
        }
    }

    let mut remaining: Vec<SpecTask> = tasks
        .iter()
        .filter(|t| !t.completed && (options.include_optional || !t.optional))
        .cloned()
        .collect();

    let mut waves = Vec::new();
    while !remaining.is_empty() {
        let mut wave = Vec::new();
        let mut next_remaining = Vec::new();

        for task in remaining {
            if task.depends_on.iter().all(|dep| satisfied.contains(dep)) {
                wave.push(task);
            } else {
                next_remaining.push(task);
            }
        }

        if wave.is_empty() {
            waves.push(TaskWave {
                index: waves.len() + 1,
                tasks: next_remaining,
                unsatisfiable: true,
            });
            break;
        }

        for t in &wave {
            if let Some(ref label) = t.number_label {
                satisfied.insert(label.clone());
            }
        }

        waves.push(TaskWave {
            index: waves.len() + 1,
            tasks: wave,
            unsatisfiable: false,
        });
        remaining = next_remaining;
    }

    waves
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::task_parser::parse_tasks_markdown;

    #[test]
    fn computes_dependency_waves_and_detects_cycles() {
        let md = "\
- [ ] 1.1 Base
- [ ] 1.2 Second
  _Depends: 1.1_
- [ ] 1.3 * Optional
  _Depends: 1.1_
";
        let summary = parse_tasks_markdown(md);
        let waves = compute_task_waves(&summary.tasks, TaskGraphOptions::default());
        assert_eq!(waves.len(), 2);
        assert_eq!(waves[0].tasks.len(), 1);
        assert_eq!(waves[0].tasks[0].number_label.as_deref(), Some("1.1"));
        assert_eq!(waves[1].tasks.len(), 1);
        assert_eq!(waves[1].tasks[0].number_label.as_deref(), Some("1.2"));

        let cycle_md = "\
- [ ] 2.1 A
  _Depends: 2.2_
- [ ] 2.2 B
  _Depends: 2.1_
";
        let cycle_summary = parse_tasks_markdown(cycle_md);
        let cycle_waves = compute_task_waves(&cycle_summary.tasks, TaskGraphOptions::default());
        assert_eq!(cycle_waves.len(), 1);
        assert!(cycle_waves[0].unsatisfiable);
    }
}
