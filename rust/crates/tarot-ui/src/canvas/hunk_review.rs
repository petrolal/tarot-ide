#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HunkResolution {
    Pending,
    Accepted,
    Rejected,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum GateEnforcement {
    #[default]
    Enforced,
    Advisory,
}

impl GateEnforcement {
    pub fn label(self) -> &'static str {
        match self {
            Self::Enforced => "enforced",
            Self::Advisory => "advisory",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StagedHunk {
    pub hunk_id: usize,
    pub header: String,
    pub resolution: HunkResolution,
}

#[derive(Debug, Clone)]
pub struct StagedFileReview {
    pub relative_path: String,
    pub gate: GateEnforcement,
    pub hunks: Vec<StagedHunk>,
}

#[derive(Debug, Default)]
pub struct HunkReviewStage {
    pub session_id: Option<String>,
    pub checkpoint_id: Option<String>,
    pub files: Vec<StagedFileReview>,
    pub focused_index: usize,
}

impl HunkReviewStage {
    pub fn total_hunks(&self) -> usize {
        self.files.iter().map(|f| f.hunks.len()).sum()
    }

    pub fn focus_next(&mut self) {
        let total = self.total_hunks();
        if total > 0 {
            self.focused_index = (self.focused_index + 1) % total;
        }
    }

    pub fn focus_prev(&mut self) {
        let total = self.total_hunks();
        if total > 0 {
            self.focused_index = (self.focused_index + total - 1) % total;
        }
    }

    pub fn focused_coords(&self) -> Option<(String, usize)> {
        let mut idx = 0;
        for file in &self.files {
            for hunk in &file.hunks {
                if idx == self.focused_index {
                    return Some((file.relative_path.clone(), hunk.hunk_id));
                }
                idx += 1;
            }
        }
        None
    }

    pub fn resolve_focused(&mut self, resolution: HunkResolution) -> bool {
        if let Some((path, hunk_id)) = self.focused_coords() {
            self.set_resolution(&path, hunk_id, resolution)
        } else {
            false
        }
    }

    pub fn accept_all(&mut self) {
        for file in &mut self.files {
            for hunk in &mut file.hunks {
                hunk.resolution = HunkResolution::Accepted;
            }
        }
    }

    pub fn reject_all(&mut self) {
        for file in &mut self.files {
            for hunk in &mut file.hunks {
                hunk.resolution = HunkResolution::Rejected;
            }
        }
    }

    pub fn set_resolution(
        &mut self,
        relative_path: &str,
        hunk_id: usize,
        resolution: HunkResolution,
    ) -> bool {
        for file in &mut self.files {
            if file.relative_path == relative_path {
                for hunk in &mut file.hunks {
                    if hunk.hunk_id == hunk_id {
                        hunk.resolution = resolution;
                        return true;
                    }
                }
            }
        }
        false
    }

    pub fn pending_count(&self) -> usize {
        self.files
            .iter()
            .flat_map(|f| &f.hunks)
            .filter(|h| h.resolution == HunkResolution::Pending)
            .count()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keyboard_navigation_and_gate_labels() {
        let mut stage = HunkReviewStage {
            session_id: Some("s1".into()),
            checkpoint_id: Some("cp1".into()),
            focused_index: 0,
            files: vec![StagedFileReview {
                relative_path: "src/lib.rs".into(),
                gate: GateEnforcement::Advisory,
                hunks: vec![
                    StagedHunk {
                        hunk_id: 0,
                        header: "@@ -1,2 +1,3 @@".into(),
                        resolution: HunkResolution::Pending,
                    },
                    StagedHunk {
                        hunk_id: 1,
                        header: "@@ -10,2 +11,4 @@".into(),
                        resolution: HunkResolution::Pending,
                    },
                ],
            }],
        };

        assert_eq!(stage.files[0].gate.label(), "advisory");
        assert_eq!(GateEnforcement::Enforced.label(), "enforced");

        stage.focus_next(); // Alt+J
        assert_eq!(stage.focused_index, 1);
        assert!(stage.resolve_focused(HunkResolution::Accepted)); // Alt+A
        assert_eq!(stage.files[0].hunks[1].resolution, HunkResolution::Accepted);
        assert_eq!(stage.pending_count(), 1);

        stage.focus_prev(); // Alt+K
        assert_eq!(stage.focused_index, 0);
        assert!(stage.resolve_focused(HunkResolution::Rejected)); // Alt+R
        assert_eq!(stage.pending_count(), 0);
    }
}
