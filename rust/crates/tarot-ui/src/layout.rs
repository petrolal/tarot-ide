use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PaneKind {
    SpecCanvas,
    AgentThread,
    CodeEditor,
    HunkReview,
    Terminal,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SplitAxis {
    Horizontal,
    Vertical,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum LayoutNode {
    Leaf {
        id: String,
        kind: PaneKind,
        title: String,
    },
    Split {
        axis: SplitAxis,
        ratio: f32,
        first: Box<LayoutNode>,
        second: Box<LayoutNode>,
    },
}

impl LayoutNode {
    /// Default agentic-first layout: Spec & Conversation Canvas primary, contextual code/review/PTY drawer.
    pub fn default_agentic_workspace() -> Self {
        Self::Split {
            axis: SplitAxis::Horizontal,
            ratio: 0.55,
            first: Box::new(Self::Split {
                axis: SplitAxis::Vertical,
                ratio: 0.45,
                first: Box::new(Self::Leaf {
                    id: "spec-canvas".into(),
                    kind: PaneKind::SpecCanvas,
                    title: "Spec Canvas".into(),
                }),
                second: Box::new(Self::Leaf {
                    id: "agent-thread".into(),
                    kind: PaneKind::AgentThread,
                    title: "Agent Thread".into(),
                }),
            }),
            second: Box::new(Self::Split {
                axis: SplitAxis::Vertical,
                ratio: 0.7,
                first: Box::new(Self::Leaf {
                    id: "code-editor".into(),
                    kind: PaneKind::CodeEditor,
                    title: "Context Editor".into(),
                }),
                second: Box::new(Self::Leaf {
                    id: "terminal".into(),
                    kind: PaneKind::Terminal,
                    title: "Terminal".into(),
                }),
            }),
        }
    }

    pub fn count_panes(&self) -> usize {
        match self {
            Self::Leaf { .. } => 1,
            Self::Split { first, second, .. } => first.count_panes() + second.count_panes(),
        }
    }
}
