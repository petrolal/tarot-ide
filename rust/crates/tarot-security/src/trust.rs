use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

/// Returns the user-global permissions file path (`~/.tarot/settings/permissions.yaml`).
pub fn user_permissions_path() -> Option<PathBuf> {
    dirs::home_dir().map(|h| h.join(".tarot").join("settings").join("permissions.yaml"))
}

/// Workspace-scoped `permissions.yaml` lives outside the repository, keyed by a SHA-256
/// prefix of the workspace's resolved absolute path, so a cloned repo can never ship its own override.
pub fn workspace_permissions_path(workspace_root: &Path) -> Option<PathBuf> {
    let resolved =
        std::fs::canonicalize(workspace_root).unwrap_or_else(|_| workspace_root.to_path_buf());
    let mut hasher = Sha256::new();
    hasher.update(resolved.to_string_lossy().as_bytes());
    let digest = hasher.finalize();
    let hex: String = digest.iter().take(8).map(|b| format!("{b:02x}")).collect();
    dirs::home_dir().map(|h| {
        h.join(".tarot-ide")
            .join("workspace-roots")
            .join(hex)
            .join("permissions.yaml")
    })
}
