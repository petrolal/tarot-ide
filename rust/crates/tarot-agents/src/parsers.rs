use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use tarot_protocol::sessions::TurnUsageTelemetry;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentEventType {
    Text,
    Thought,
    ToolStart,
    ToolEnd,
    Diff,
    Status,
    Error,
    Done,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentEvent {
    pub r#type: AgentEventType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metadata: Option<serde_json::Value>,
}

impl AgentEvent {
    pub fn text(content: impl Into<String>) -> Self {
        Self {
            r#type: AgentEventType::Text,
            content: Some(content.into()),
            tool_name: None,
            metadata: None,
        }
    }

    pub fn thought(content: impl Into<String>) -> Self {
        Self {
            r#type: AgentEventType::Thought,
            content: Some(content.into()),
            tool_name: None,
            metadata: None,
        }
    }

    pub fn tool_start(name: impl Into<String>) -> Self {
        Self {
            r#type: AgentEventType::ToolStart,
            content: None,
            tool_name: Some(name.into()),
            metadata: None,
        }
    }

    pub fn tool_end(name: impl Into<String>, is_error: bool) -> Self {
        Self {
            r#type: AgentEventType::ToolEnd,
            content: None,
            tool_name: Some(name.into()),
            metadata: Some(serde_json::json!({ "isError": is_error })),
        }
    }

    pub fn error(content: impl Into<String>) -> Self {
        Self {
            r#type: AgentEventType::Error,
            content: Some(content.into()),
            tool_name: None,
            metadata: None,
        }
    }
}

/// Pure parser for a single `--output-format stream-json` NDJSON line from Claude Code CLI.
pub fn parse_claude_stream_json_line(
    line: &str,
    pending_tool_uses: &mut HashMap<String, String>,
    already_emitted_text: bool,
) -> (Vec<AgentEvent>, bool) {
    let trimmed = line.trim();
    if !trimmed.starts_with('{') {
        return (Vec::new(), false);
    }
    let Ok(payload) = serde_json::from_str::<serde_json::Value>(trimmed) else {
        return (Vec::new(), false);
    };
    let Some(obj) = payload.as_object() else {
        return (Vec::new(), false);
    };
    let msg_type = obj.get("type").and_then(|v| v.as_str()).unwrap_or("");
    let mut events = Vec::new();
    let mut emitted_text = false;

    match msg_type {
        "assistant" => {
            if let Some(blocks) = obj
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(|c| c.as_array())
            {
                for block in blocks {
                    let btype = block.get("type").and_then(|v| v.as_str()).unwrap_or("");
                    if btype == "text" {
                        if let Some(text) = block
                            .get("text")
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                        {
                            let prefix = if (already_emitted_text || emitted_text)
                                && !text.starts_with('\n')
                            {
                                "\n\n"
                            } else {
                                ""
                            };
                            events.push(AgentEvent::text(format!("{prefix}{text}")));
                            emitted_text = true;
                        }
                    } else if btype == "tool_use" {
                        if let Some(name) = block
                            .get("name")
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                        {
                            if let Some(id) = block.get("id").and_then(|v| v.as_str()) {
                                pending_tool_uses.insert(id.to_string(), name.to_string());
                            }
                            events.push(AgentEvent::tool_start(name));
                        }
                    }
                }
            }
        }
        "user" => {
            if let Some(blocks) = obj
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(|c| c.as_array())
            {
                for block in blocks {
                    let btype = block.get("type").and_then(|v| v.as_str()).unwrap_or("");
                    if btype == "tool_result" {
                        if let Some(id) = block.get("tool_use_id").and_then(|v| v.as_str()) {
                            if let Some(name) = pending_tool_uses.remove(id) {
                                let is_err = block
                                    .get("is_error")
                                    .and_then(|v| v.as_bool())
                                    .unwrap_or(false);
                                events.push(AgentEvent::tool_end(name, is_err));
                            }
                        }
                    }
                }
            }
        }
        "content_block_delta" => {
            if let Some(text) = obj
                .get("delta")
                .and_then(|d| d.get("text"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
            {
                events.push(AgentEvent::text(text));
                emitted_text = true;
            }
        }
        "result" => {
            if let Some(usage) = obj.get("usage").and_then(|u| u.as_object()) {
                let turn_usage = TurnUsageTelemetry {
                    input_tokens: usage.get("input_tokens").and_then(|v| v.as_u64()),
                    output_tokens: usage.get("output_tokens").and_then(|v| v.as_u64()),
                    cache_read_tokens: usage
                        .get("cache_read_input_tokens")
                        .and_then(|v| v.as_u64()),
                    cache_creation_tokens: usage
                        .get("cache_creation_input_tokens")
                        .and_then(|v| v.as_u64()),
                    total_tokens: None,
                    cost_usd: obj.get("total_cost_usd").and_then(|v| v.as_f64()),
                    cost_is_estimated: Some(false),
                    reported_duration_ms: obj.get("duration_ms").and_then(|v| v.as_u64()),
                };
                events.push(AgentEvent {
                    r#type: AgentEventType::Status,
                    content: None,
                    tool_name: None,
                    metadata: Some(serde_json::json!({ "turnUsage": turn_usage })),
                });
            }
            let result_text = obj.get("result").and_then(|v| v.as_str()).unwrap_or("");
            let is_err = obj
                .get("is_error")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if is_err && !result_text.is_empty() {
                events.push(AgentEvent::error(result_text));
                emitted_text = true;
            } else if !result_text.is_empty() && !already_emitted_text {
                events.push(AgentEvent::text(result_text));
                emitted_text = true;
            }
        }
        _ => {}
    }

    (events, emitted_text)
}

#[derive(Debug, Default)]
pub struct AgyStreamParseState {
    pub emitted_text: bool,
    pub streamed_text: String,
    pub seen_tool_steps: HashSet<i64>,
}

pub fn parse_agy_stream_line(line: &str, state: &mut AgyStreamParseState) -> Vec<AgentEvent> {
    let trimmed = line.trim();
    if !trimmed.starts_with('{') {
        return Vec::new();
    }
    let Ok(payload) = serde_json::from_str::<serde_json::Value>(trimmed) else {
        return Vec::new();
    };
    let Some(obj) = payload.as_object() else {
        return Vec::new();
    };
    let event_name = obj.get("event").and_then(|v| v.as_str()).unwrap_or("");
    let mut events = Vec::new();

    if event_name == "step_update" {
        if let Some(su) = obj.get("step_update").and_then(|v| v.as_object()) {
            let thinking = su
                .get("thinking_delta")
                .or_else(|| su.get("thought_delta"))
                .or_else(|| su.get("thinking"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if !thinking.is_empty() {
                events.push(AgentEvent::thought(thinking));
            }
            if let Some(text) = su
                .get("text_delta")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
            {
                state.emitted_text = true;
                state.streamed_text.push_str(text);
                events.push(AgentEvent::text(text));
            }
            if let Some(tool) = su
                .get("tool_name")
                .or_else(|| su.get("name"))
                .and_then(|v| v.as_str())
            {
                let idx = su.get("step_index").and_then(|v| v.as_i64()).unwrap_or(-1);
                if state.seen_tool_steps.insert(idx) {
                    events.push(AgentEvent::tool_start(tool));
                }
            }
        }
    }

    events
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AcpAgentCapabilities {
    pub load_session: bool,
    pub supports_image_prompt: bool,
    pub extension_methods: Vec<String>,
}

pub fn parse_acp_capabilities(init_result: Option<&serde_json::Value>) -> AcpAgentCapabilities {
    let caps = init_result.and_then(|r| r.get("agentCapabilities"));
    let load_session = caps
        .and_then(|c| c.get("loadSession"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let supports_image_prompt = caps
        .and_then(|c| c.get("promptCapabilities"))
        .and_then(|p| p.get("image"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let extension_methods = caps
        .and_then(|c| c.get("_meta"))
        .and_then(|m| {
            m.get("kiro")
                .and_then(|k| k.get("extensionMethods"))
                .or_else(|| m.get("extensionMethods"))
        })
        .and_then(|a| a.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| {
                    v.as_str()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string)
                })
                .collect()
        })
        .unwrap_or_default();

    AcpAgentCapabilities {
        load_session,
        supports_image_prompt,
        extension_methods,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_claude_assistant_and_tool_events() {
        let mut pending = HashMap::new();
        let line = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t1","name":"Bash"},{"type":"text","text":"Running check"}]}}"#;
        let (events, emitted) = parse_claude_stream_json_line(line, &mut pending, false);
        assert!(emitted);
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].r#type, AgentEventType::ToolStart);
        assert_eq!(events[0].tool_name.as_deref(), Some("Bash"));
        assert_eq!(events[1].r#type, AgentEventType::Text);
    }

    #[test]
    fn parses_acp_capabilities() {
        let val = serde_json::json!({
            "agentCapabilities": {
                "loadSession": true,
                "promptCapabilities": { "image": true },
                "_meta": { "extensionMethods": ["session/metadata"] }
            }
        });
        let caps = parse_acp_capabilities(Some(&val));
        assert!(caps.load_session);
        assert!(caps.supports_image_prompt);
        assert_eq!(caps.extension_methods, vec!["session/metadata"]);
    }
}
