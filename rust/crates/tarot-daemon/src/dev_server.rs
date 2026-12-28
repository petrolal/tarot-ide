use std::collections::{HashMap, VecDeque};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tarot_agents::process_runner::terminate_process_group;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::Mutex;

const LOG_RING_CAPACITY: usize = 500;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ServiceStatus {
    Stopped,
    Running,
    Crashed(Option<i32>),
}

pub struct ManagedService {
    pub name: String,
    pub status: ServiceStatus,
    pub logs: Arc<Mutex<VecDeque<String>>>,
    child: Option<Child>,
}

pub struct DevServerSupervisor {
    services: HashMap<String, ManagedService>,
}

impl Default for DevServerSupervisor {
    fn default() -> Self {
        Self::new()
    }
}

impl DevServerSupervisor {
    pub fn new() -> Self {
        Self {
            services: HashMap::new(),
        }
    }

    pub fn start_service(
        &mut self,
        name: impl Into<String>,
        binary: &str,
        args: &[String],
        cwd: Option<&std::path::Path>,
    ) -> anyhow::Result<()> {
        let name = name.into();
        let mut cmd = Command::new(binary);
        cmd.args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(dir) = cwd {
            cmd.current_dir(dir);
        }
        #[cfg(unix)]
        cmd.process_group(0);

        let mut child = cmd.spawn()?;
        let logs = Arc::new(Mutex::new(VecDeque::with_capacity(LOG_RING_CAPACITY)));

        if let Some(stdout) = child.stdout.take() {
            let l = Arc::clone(&logs);
            tokio::spawn(async move {
                let mut lines = BufReader::new(stdout).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let mut guard = l.lock().await;
                    if guard.len() >= LOG_RING_CAPACITY {
                        guard.pop_front();
                    }
                    guard.push_back(line);
                }
            });
        }

        self.services.insert(
            name.clone(),
            ManagedService {
                name,
                status: ServiceStatus::Running,
                logs,
                child: Some(child),
            },
        );
        Ok(())
    }

    pub async fn stop_service(&mut self, name: &str) -> bool {
        if let Some(svc) = self.services.get_mut(name) {
            if let Some(mut child) = svc.child.take() {
                terminate_process_group(&mut child, Duration::from_secs(2)).await;
            }
            svc.status = ServiceStatus::Stopped;
            return true;
        }
        false
    }

    pub fn status(&self, name: &str) -> Option<&ServiceStatus> {
        self.services.get(name).map(|s| &s.status)
    }

    pub async fn get_logs(&self, name: &str, max_lines: usize) -> Vec<String> {
        let Some(svc) = self.services.get(name) else {
            return Vec::new();
        };
        let guard = svc.logs.lock().await;
        let start = guard.len().saturating_sub(max_lines);
        guard.iter().skip(start).cloned().collect()
    }
}
