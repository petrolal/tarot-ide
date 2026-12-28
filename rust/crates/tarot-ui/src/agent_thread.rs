use tarot_protocol::sessions::{AgentMode, AutonomyMode, MessageRole, SessionMessage};

#[derive(Debug, Clone)]
pub struct AgentThreadState {
    pub session_id: Option<String>,
    pub active_agent_id: String,
    pub mode: AgentMode,
    pub autonomy: AutonomyMode,
    pub messages: Vec<SessionMessage>,
}

impl Default for AgentThreadState {
    fn default() -> Self {
        Self {
            session_id: None,
            active_agent_id: "claude".to_string(),
            mode: AgentMode::Spec,
            autonomy: AutonomyMode::Supervised,
            messages: Vec::new(),
        }
    }
}

impl AgentThreadState {
    pub fn push_user_message(
        &mut self,
        id: impl Into<String>,
        content: impl Into<String>,
        ts: impl Into<String>,
    ) {
        self.messages.push(SessionMessage {
            id: id.into(),
            role: MessageRole::User,
            agent_id: Some(self.active_agent_id.clone()),
            mode: self.mode,
            content: content.into(),
            thought: None,
            tools: None,
            attachments: None,
            applied_steering: None,
            elapsed_ms: None,
            total_tokens: None,
            telemetry: None,
            checkpoint_id: None,
            timestamp: ts.into(),
        });
    }

    pub fn clear(&mut self) {
        self.messages.clear();
    }
}
