use std::collections::HashMap;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;

use crate::adapters::{AgentRunRequest, build_cli_args};
use crate::command_line_limits::check_command_line_length;
use crate::parsers::{
    AgentEvent, AgentEventType, AgyStreamParseState, parse_agy_stream_line,
    parse_claude_stream_json_line,
};
use crate::process_runner::{resolve_binary_path, terminate_process_group};

/// Executes a BYOA CLI turn (`shell: false`, process-group isolation, bounded timeout)
/// and streams parsed `AgentEvent`s over `tx`.
pub async fn run_cli_turn(
    req: &AgentRunRequest,
    configured_bin: Option<&str>,
    tx: mpsc::Sender<AgentEvent>,
) -> anyhow::Result<Option<i32>> {
    let binary_name = match req.agent_id.as_str() {
        "claude" | "codex" | "agy" | "hermes" => req.agent_id.as_str(),
        other => other,
    };
    let bin = resolve_binary_path(binary_name, configured_bin)
        .ok_or_else(|| anyhow::anyhow!("Agent binary '{binary_name}' not found on PATH"))?;
    let args = build_cli_args(req);
    let len_check = check_command_line_length(&bin.to_string_lossy(), &args);
    if !len_check.ok {
        anyhow::bail!(
            "Command line length {} exceeds limit {}",
            len_check.total_chars,
            len_check.limit
        );
    }

    let mut cmd = Command::new(&bin);
    cmd.args(&args)
        .current_dir(&req.cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    cmd.process_group(0);

    let mut child = cmd.spawn()?;
    let stdout = child.stdout.take().expect("piped stdout");
    let stderr = child.stderr.take().expect("piped stderr");

    let agent_id = req.agent_id.clone();
    let tx_out = tx.clone();
    let stdout_task = tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        let mut claude_pending = HashMap::new();
        let mut claude_emitted = false;
        let mut agy_state = AgyStreamParseState::default();

        while let Ok(Some(line)) = lines.next_line().await {
            match agent_id.as_str() {
                "claude" => {
                    let (events, emitted) =
                        parse_claude_stream_json_line(&line, &mut claude_pending, claude_emitted);
                    if emitted {
                        claude_emitted = true;
                    }
                    for ev in events {
                        let _ = tx_out.send(ev).await;
                    }
                }
                "agy" => {
                    for ev in parse_agy_stream_line(&line, &mut agy_state) {
                        let _ = tx_out.send(ev).await;
                    }
                }
                _ => {
                    if !line.trim().is_empty() {
                        let _ = tx_out.send(AgentEvent::text(format!("{line}\n"))).await;
                    }
                }
            }
        }
    });

    let tx_err = tx.clone();
    let stderr_task = tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if !line.trim().is_empty() {
                let _ = tx_err.send(AgentEvent::error(line)).await;
            }
        }
    });

    let timeout = Duration::from_millis(req.timeout_ms.max(1_000));
    let exit_code = match tokio::time::timeout(timeout, child.wait()).await {
        Ok(res) => res?.code(),
        Err(_) => {
            terminate_process_group(&mut child, Duration::from_millis(500)).await;
            let _ = tx.send(AgentEvent::error("Agent turn timed out")).await;
            None
        }
    };

    let _ = stdout_task.await;
    let _ = stderr_task.await;
    let _ = tx
        .send(AgentEvent {
            r#type: AgentEventType::Done,
            content: None,
            tool_name: None,
            metadata: Some(serde_json::json!({ "exitCode": exit_code })),
        })
        .await;

    Ok(exit_code)
}
