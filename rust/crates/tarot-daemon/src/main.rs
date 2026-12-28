use std::path::PathBuf;
use std::sync::Arc;
use tarot_daemon::server::{DaemonState, serve_stdio};
use tokio::sync::Mutex;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let state = Arc::new(Mutex::new(DaemonState::default()));

    if args.iter().any(|a| a == "--stdio") {
        return serve_stdio(state).await;
    }

    #[cfg(unix)]
    {
        let sock_path = std::env::var_os("XDG_RUNTIME_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir)
            .join("tarot-daemon.sock");
        return tarot_daemon::server::serve_unix_socket(state, sock_path).await;
    }

    #[cfg(not(unix))]
    serve_stdio(state).await
}
