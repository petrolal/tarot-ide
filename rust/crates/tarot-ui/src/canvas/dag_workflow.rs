use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DagNodeKind {
    Trigger,
    Agent,
    Loop { max_iterations: u8 },
    Gate,
    Notify,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DagNodeStatus {
    Pending,
    Running,
    AwaitingApproval,
    Passed,
    Failed,
    Rewound,
}

impl DagNodeStatus {
    pub fn label(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Running => "running",
            Self::AwaitingApproval => "awaiting_approval",
            Self::Passed => "passed",
            Self::Failed => "failed",
            Self::Rewound => "rewound",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DagNode {
    pub id: String,
    pub kind: DagNodeKind,
    pub label: String,
    pub subtitle: String,
    pub status: DagNodeStatus,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DagEdge {
    pub from: String,
    pub to: String,
    pub bounded_by: Option<String>,
}

#[derive(Debug, Clone)]
pub struct WorkflowDagState {
    pub flow_id: String,
    pub nodes: Vec<DagNode>,
    pub edges: Vec<DagEdge>,
}

impl WorkflowDagState {
    pub fn default_spec_to_pr() -> Self {
        Self {
            flow_id: "spec-to-pr".into(),
            nodes: vec![
                DagNode {
                    id: "trigger_spec".into(),
                    kind: DagNodeKind::Trigger,
                    label: "Trigger: Spec".into(),
                    subtitle: "auth-oauth2".into(),
                    status: DagNodeStatus::Passed,
                },
                DagNode {
                    id: "agent_design".into(),
                    kind: DagNodeKind::Agent,
                    label: "Agent: Design".into(),
                    subtitle: "claude-3-5".into(),
                    status: DagNodeStatus::Running,
                },
                DagNode {
                    id: "loop_tests".into(),
                    kind: DagNodeKind::Loop { max_iterations: 3 },
                    label: "Loop: Tests".into(),
                    subtitle: "14 passed".into(),
                    status: DagNodeStatus::Passed,
                },
                DagNode {
                    id: "gate_review".into(),
                    kind: DagNodeKind::Gate,
                    label: "Gate: Review".into(),
                    subtitle: "Awaiting Approval".into(),
                    status: DagNodeStatus::AwaitingApproval,
                },
                DagNode {
                    id: "notify_pr".into(),
                    kind: DagNodeKind::Notify,
                    label: "Notify: PR".into(),
                    subtitle: "pending".into(),
                    status: DagNodeStatus::Pending,
                },
            ],
            edges: vec![
                DagEdge {
                    from: "trigger_spec".into(),
                    to: "agent_design".into(),
                    bounded_by: None,
                },
                DagEdge {
                    from: "agent_design".into(),
                    to: "loop_tests".into(),
                    bounded_by: None,
                },
                DagEdge {
                    from: "loop_tests".into(),
                    to: "agent_design".into(),
                    bounded_by: Some("loop_tests".into()),
                },
                DagEdge {
                    from: "loop_tests".into(),
                    to: "gate_review".into(),
                    bounded_by: None,
                },
                DagEdge {
                    from: "gate_review".into(),
                    to: "notify_pr".into(),
                    bounded_by: None,
                },
            ],
        }
    }

    /// Validates that every cycle in the graph is explicitly anchored to a `Loop { max_iterations >= 1 }` node.
    pub fn validate(&self) -> Result<(), String> {
        let mut loop_nodes = HashSet::new();
        for node in &self.nodes {
            if let DagNodeKind::Loop { max_iterations } = node.kind {
                if max_iterations == 0 {
                    return Err(format!(
                        "Loop node '{}' must have max_iterations >= 1",
                        node.id
                    ));
                }
                loop_nodes.insert(node.id.as_str());
            }
        }

        let mut adj: HashMap<&str, Vec<&str>> = HashMap::new();
        for edge in &self.edges {
            if let Some(ref anchor) = edge.bounded_by {
                if !loop_nodes.contains(anchor.as_str()) {
                    return Err(format!(
                        "Edge {} -> {} references invalid Loop anchor '{}'",
                        edge.from, edge.to, anchor
                    ));
                }
                // Bounded retry back-edges are permitted and excluded from acyclic check.
                continue;
            }
            adj.entry(edge.from.as_str())
                .or_default()
                .push(edge.to.as_str());
        }

        let mut state: HashMap<&str, u8> = HashMap::new(); // 0=unvisited, 1=visiting, 2=done
        fn dfs<'a>(
            node: &'a str,
            adj: &HashMap<&'a str, Vec<&'a str>>,
            state: &mut HashMap<&'a str, u8>,
        ) -> Result<(), String> {
            state.insert(node, 1);
            if let Some(neighbors) = adj.get(node) {
                for &next in neighbors {
                    match state.get(next).copied().unwrap_or(0) {
                        1 => return Err(format!("Unbounded DAG cycle detected at '{next}'")),
                        0 => dfs(next, adj, state)?,
                        _ => {}
                    }
                }
            }
            state.insert(node, 2);
            Ok(())
        }

        for node in &self.nodes {
            if state.get(node.id.as_str()).copied().unwrap_or(0) == 0 {
                dfs(node.id.as_str(), &adj, &mut state)?;
            }
        }
        Ok(())
    }

    pub fn transition_node(&mut self, id: &str, next: DagNodeStatus) -> bool {
        if let Some(node) = self.nodes.iter_mut().find(|n| n.id == id) {
            node.status = next;
            node.subtitle = next.label().to_string();
            return true;
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_spec_to_pr_dag_is_valid() {
        let mut dag = WorkflowDagState::default_spec_to_pr();
        assert!(dag.validate().is_ok());
        assert!(dag.transition_node("gate_review", DagNodeStatus::Passed));
        assert_eq!(dag.nodes[3].status, DagNodeStatus::Passed);
    }

    #[test]
    fn rejects_unbounded_cycle_and_zero_max_iterations() {
        let mut unbounded = WorkflowDagState::default_spec_to_pr();
        unbounded.edges.push(DagEdge {
            from: "gate_review".into(),
            to: "agent_design".into(),
            bounded_by: None,
        });
        assert!(unbounded.validate().is_err());

        let mut zero_loop = WorkflowDagState::default_spec_to_pr();
        zero_loop.nodes[2].kind = DagNodeKind::Loop { max_iterations: 0 };
        assert!(zero_loop.validate().is_err());
    }
}
