use std::path::{Component, Path, PathBuf};

fn normalize_lexical(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                if !matches!(out.components().next_back(), Some(Component::Normal(_))) {
                    if !out.has_root() {
                        out.push(Component::ParentDir);
                    }
                } else {
                    out.pop();
                }
            }
            other => out.push(other),
        }
    }
    out
}

/// Returns `true` only if `fs_path` is `root` itself or strictly nested under it (lexical check).
/// Prevents sibling-prefix bypasses such as `/app` matching `/app-staging/x.ts` (TD-05).
pub fn is_path_inside_root(fs_path: &Path, root: &Path) -> bool {
    let norm_path = normalize_lexical(fs_path);
    let norm_root = normalize_lexical(root);
    norm_path == norm_root || norm_path.starts_with(&norm_root)
}

/// Symlink-safe containment check using `std::fs::canonicalize` on both `root` and `fs_path`
/// (or its nearest existing ancestor if `fs_path` does not exist yet).
pub fn is_canonical_path_inside_root(fs_path: &Path, root: &Path) -> std::io::Result<bool> {
    let canon_root = std::fs::canonicalize(root)?;
    if fs_path.exists() {
        let canon_target = std::fs::canonicalize(fs_path)?;
        return Ok(canon_target == canon_root || canon_target.starts_with(&canon_root));
    }

    // Walk up until an existing ancestor is found, canonicalize it, and re-append the tail.
    let mut tail: Vec<std::ffi::OsString> = Vec::new();
    let mut cursor = fs_path;
    while !cursor.exists() {
        if let Some(name) = cursor.file_name() {
            tail.push(name.to_os_string());
        } else {
            break;
        }
        match cursor.parent() {
            Some(parent) => cursor = parent,
            None => break,
        }
    }

    let mut resolved = std::fs::canonicalize(cursor)?;
    for segment in tail.iter().rev() {
        resolved.push(segment);
    }
    Ok(is_path_inside_root(&resolved, &canon_root))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_root_and_nested_paths() {
        assert!(is_path_inside_root(
            Path::new("/home/user/app"),
            Path::new("/home/user/app")
        ));
        assert!(is_path_inside_root(
            Path::new("/home/user/app/src/a.ts"),
            Path::new("/home/user/app")
        ));
    }

    #[test]
    fn rejects_sibling_prefix_and_parent_paths() {
        assert!(!is_path_inside_root(
            Path::new("/home/user/app-staging/config.ts"),
            Path::new("/home/user/app")
        ));
        assert!(!is_path_inside_root(
            Path::new("/home/user"),
            Path::new("/home/user/app")
        ));
        assert!(!is_path_inside_root(
            Path::new("/etc/passwd"),
            Path::new("/home/user/app")
        ));
        assert!(!is_path_inside_root(
            Path::new("/home/user/app/../app-staging/x.ts"),
            Path::new("/home/user/app")
        ));
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlink_escape() {
        let tmp = std::env::temp_dir().join(format!("tarot_pg_test_{}", std::process::id()));
        let outside = tmp.join("outside");
        let root = tmp.join("workspace");
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(outside.join("secret.txt"), "secret").unwrap();
        let link = root.join("escape");
        std::os::unix::fs::symlink(&outside, &link).unwrap();

        assert_eq!(
            is_canonical_path_inside_root(&link.join("secret.txt"), &root).unwrap(),
            false
        );
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
