#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HunkResolution {
    Pending,
    Accepted,
    Rejected,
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
    pub hunks: Vec<StagedHunk>,
}

#[derive(Debug, Default)]
pub struct HunkReviewStage {
    pub session_id: Option<String>,
    pub checkpoint_id: Option<String>,
    pub files: Vec<StagedFileReview>,
}

impl HunkReviewStage {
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
