use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;

const COMMON_EXTRA_PATHS_UNIX: &[&str] = &[
    ".local/bin",
    ".npm-global/bin",
    ".cargo/bin",
    ".volta/bin",
    ".pnpm",
];

pub const MAX_BOUNDED_OUTPUT_BYTES: usize = 2 * 1024 * 1024;

fn expand_home(input: &str) -> PathBuf {
    if let Some(rest) = input.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    } else if input == "~" {
        if let Some(home) = dirs::home_dir() {
            return home;
        }
    }
    PathBuf::from(input)
}

fn is_executable(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// Resolves a CLI binary safely across configured overrides, `PATH`, and common user bin directories.
pub fn resolve_binary_path(binary_name: &str, configured_path: Option<&str>) -> Option<PathBuf> {
    if let Some(cfg) = configured_path.map(str::trim).filter(|s| !s.is_empty()) {
        let expanded = expand_home(cfg);
        if is_executable(&expanded) {
            return Some(expanded);
        }
    }

    let as_path = Path::new(binary_name);
    if as_path.is_absolute() || binary_name.contains(std::path::MAIN_SEPARATOR) {
        let expanded = expand_home(binary_name);
        return is_executable(&expanded).then_some(expanded);
    }

    let mut dirs_to_check: Vec<PathBuf> = Vec::new();
    if let Some(path_var) = std::env::var_os("PATH") {
        dirs_to_check.extend(std::env::split_paths(&path_var));
    }
    if std::env::var("TAROT_DISABLE_EXTRA_BINARY_PATHS").as_deref() != Ok("1") {
        if let Some(home) = dirs::home_dir() {
            for rel in COMMON_EXTRA_PATHS_UNIX {
                dirs_to_check.push(home.join(rel));
            }
        }
        dirs_to_check.push(PathBuf::from("/usr/local/bin"));
        dirs_to_check.push(PathBuf::from("/opt/homebrew/bin"));
    }

    for dir in dirs_to_check {
        let candidate = dir.join(binary_name);
        if is_executable(&candidate) {
            return Some(candidate);
        }
    }
    None
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SimpleExecResult {
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

/// Terminates a child process and its entire process group (`SIGTERM` -> grace period -> `SIGKILL`).
pub async fn terminate_process_group(child: &mut tokio::process::Child, grace: Duration) {
    let Some(pid) = child.id() else {
        return;
    };

    #[cfg(unix)]
    unsafe {
        let pgid = -(pid as libc::pid_t);
        libc::kill(pgid, libc::SIGTERM);
    }
    #[cfg(not(unix))]
    {
        let _ = child.start_kill();
    }

    if tokio::time::timeout(grace, child.wait()).await.is_err() {
        #[cfg(unix)]
        unsafe {
            let pgid = -(pid as libc::pid_t);
            libc::kill(pgid, libc::SIGKILL);
        }
        let _ = child.kill().await;
        let _ = child.wait().await;
    }
}

/// Runs a short-lived command directly with `shell: false` (never through `sh -c`),
/// process-group isolation, bounded output buffers, and timeout escalation (`SIGTERM` -> `SIGKILL`).
pub async fn exec_simple(
    binary_path: &Path,
    args: &[String],
    cwd: Option<&Path>,
    timeout: Duration,
) -> std::io::Result<SimpleExecResult> {
    let mut cmd = Command::new(binary_path);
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
    let stdout = child.stdout.take().expect("piped stdout");
    let stderr = child.stderr.take().expect("piped stderr");

    let stdout_task = tokio::spawn(read_bounded(stdout, MAX_BOUNDED_OUTPUT_BYTES));
    let stderr_task = tokio::spawn(read_bounded(stderr, MAX_BOUNDED_OUTPUT_BYTES));

    let status = match tokio::time::timeout(timeout, child.wait()).await {
        Ok(res) => res?,
        Err(_) => {
            terminate_process_group(&mut child, Duration::from_millis(500)).await;
            return Err(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                "Command timed out",
            ));
        }
    };

    let out_str = stdout_task.await.unwrap_or_default();
    let err_str = stderr_task.await.unwrap_or_default();

    Ok(SimpleExecResult {
        exit_code: status.code(),
        stdout: out_str,
        stderr: err_str,
    })
}

async fn read_bounded<R: tokio::io::AsyncRead + Unpin>(reader: R, limit: usize) -> String {
    let mut lines = BufReader::new(reader).lines();
    let mut buf = String::new();
    while let Ok(Some(line)) = lines.next_line().await {
        if buf.len() + line.len() + 1 > limit {
            break;
        }
        if !buf.is_empty() {
            buf.push('\n');
        }
        buf.push_str(&line);
    }
    buf
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn executes_direct_binary_without_shell() {
        let bin = resolve_binary_path("echo", None).expect("echo exists");
        let res = exec_simple(&bin, &["hello".into()], None, Duration::from_secs(5))
            .await
            .unwrap();
        assert_eq!(res.exit_code, Some(0));
        assert_eq!(res.stdout.trim(), "hello");
    }
}
