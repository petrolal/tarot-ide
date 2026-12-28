use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Semaphore;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SubagentStatus {
    Pending,
    Running,
    Completed,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone)]
pub struct SubagentRunRecord {
    pub id: String,
    pub role: String,
    pub agent_id: String,
    pub status: SubagentStatus,
    pub output: Option<String>,
}

/// Coordinates bounded parallel subagent execution and multi-run fan-out.
pub struct SubagentManager {
    semaphore: Arc<Semaphore>,
    runs: HashMap<String, SubagentRunRecord>,
}

impl SubagentManager {
    pub fn new(max_concurrent: usize) -> Self {
        Self {
            semaphore: Arc::new(Semaphore::new(max_concurrent.max(1))),
            runs: HashMap::new(),
        }
    }

    pub fn register_run(
        &mut self,
        id: impl Into<String>,
        role: impl Into<String>,
        agent_id: impl Into<String>,
    ) {
        let id = id.into();
        self.runs.insert(
            id.clone(),
            SubagentRunRecord {
                id,
                role: role.into(),
                agent_id: agent_id.into(),
                status: SubagentStatus::Pending,
                output: None,
            },
        );
    }

    pub fn update_status(&mut self, id: &str, status: SubagentStatus, output: Option<String>) {
        if let Some(rec) = self.runs.get_mut(id) {
            rec.status = status;
            if output.is_some() {
                rec.output = output;
            }
        }
    }

    pub fn semaphore(&self) -> Arc<Semaphore> {
        Arc::clone(&self.semaphore)
    }

    pub fn get(&self, id: &str) -> Option<&SubagentRunRecord> {
        self.runs.get(id)
    }
}
