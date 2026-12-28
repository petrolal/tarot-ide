use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use tarot_protocol::rpc::{
    JSONRPC_VERSION, JsonRpcNotification, JsonRpcRequest, JsonRpcResponse, RequestId,
};

/// Non-blocking JSON-RPC 2.0 client connecting `tarot-ui` to `tarot-daemon --stdio`.
/// A background reader thread demultiplexes interleaved streaming notifications
/// (`agent/chunk`, `service/logLine`, `diagnostics/updated`) from RPC responses so
/// the `gpui` thread can drain notifications at 16ms frame cadence.
pub struct DaemonRpcClient {
    child: Child,
    stdin: ChildStdin,
    next_id: i64,
    resp_rx: Receiver<JsonRpcResponse>,
    notif_rx: Receiver<JsonRpcNotification>,
    pub notifications: Vec<JsonRpcNotification>,
}

impl DaemonRpcClient {
    pub fn spawn(daemon_bin: &Path) -> anyhow::Result<Self> {
        let mut child = Command::new(daemon_bin)
            .arg("--stdio")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| anyhow::anyhow!("missing daemon stdin"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| anyhow::anyhow!("missing daemon stdout"))?;

        let (resp_tx, resp_rx) = mpsc::channel();
        let (notif_tx, notif_rx) = mpsc::channel();

        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        let trimmed = line.trim();
                        if trimmed.is_empty() {
                            continue;
                        }
                        if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
                            if val.get("id").is_none() && val.get("method").is_some() {
                                if let Ok(notif) =
                                    serde_json::from_value::<JsonRpcNotification>(val)
                                {
                                    let _ = notif_tx.send(notif);
                                }
                            } else if let Ok(resp) = serde_json::from_value::<JsonRpcResponse>(val)
                            {
                                let _ = resp_tx.send(resp);
                            }
                        }
                    }
                }
            }
        });

        Ok(Self {
            child,
            stdin,
            next_id: 1,
            resp_rx,
            notif_rx,
            notifications: Vec::new(),
        })
    }

    pub fn drain_notifications(&mut self) -> Vec<JsonRpcNotification> {
        let mut out = Vec::new();
        while let Ok(notif) = self.notif_rx.try_recv() {
            self.notifications.push(notif.clone());
            out.push(notif);
        }
        out
    }

    pub fn call(
        &mut self,
        method: &str,
        params: Option<serde_json::Value>,
    ) -> anyhow::Result<serde_json::Value> {
        let id = self.next_id;
        self.next_id += 1;
        let req = JsonRpcRequest {
            jsonrpc: JSONRPC_VERSION.to_string(),
            id: RequestId::Number(id),
            method: method.to_string(),
            params,
        };
        let line = serde_json::to_string(&req)?;
        self.stdin.write_all(line.as_bytes())?;
        self.stdin.write_all(b"\n")?;
        self.stdin.flush()?;

        let resp = self
            .resp_rx
            .recv()
            .map_err(|_| anyhow::anyhow!("tarot-daemon closed stdout unexpectedly"))?;
        if let Some(err) = resp.error {
            anyhow::bail!("daemon error ({}): {}", err.code, err.message);
        }
        Ok(resp.result.unwrap_or(serde_json::Value::Null))
    }
}

impl Drop for DaemonRpcClient {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
