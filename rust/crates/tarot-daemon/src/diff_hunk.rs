use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    pub id: usize,
    pub old_start: usize,
    pub old_count: usize,
    pub new_start: usize,
    pub new_count: usize,
    pub old_lines: Vec<String>,
    pub new_lines: Vec<String>,
}

const MAX_LCS_CELLS: usize = 1_500_000;

fn split_lines(text: &str) -> (Vec<String>, &'static str, bool) {
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    if text.is_empty() {
        return (Vec::new(), eol, false);
    }
    let normalized = text.replace("\r\n", "\n");
    let had_trailing = normalized.ends_with('\n');
    let mut raw: Vec<String> = normalized.split('\n').map(str::to_string).collect();
    if had_trailing {
        raw.pop();
    }
    (raw, eol, had_trailing)
}

fn join_lines(lines: &[String], eol: &str, trailing_newline: bool) -> String {
    if lines.is_empty() {
        return String::new();
    }
    let mut out = lines.join(eol);
    if trailing_newline {
        out.push_str(eol);
    }
    out
}

/// Computes contiguous changed hunks between `before_text` and `after_text`.
pub fn compute_diff_hunks(before_text: &str, after_text: &str) -> Vec<DiffHunk> {
    if before_text == after_text {
        return Vec::new();
    }
    let (before, _, _) = split_lines(before_text);
    let (after, _, _) = split_lines(after_text);

    let mut prefix = 0usize;
    let min_len = before.len().min(after.len());
    while prefix < min_len && before[prefix] == after[prefix] {
        prefix += 1;
    }

    let mut suffix = 0usize;
    while suffix < before.len() - prefix
        && suffix < after.len() - prefix
        && before[before.len() - 1 - suffix] == after[after.len() - 1 - suffix]
    {
        suffix += 1;
    }

    let mid_a = &before[prefix..before.len() - suffix];
    let mid_b = &after[prefix..after.len() - suffix];

    if mid_a.is_empty() && mid_b.is_empty() {
        return Vec::new();
    }

    if mid_a.is_empty() || mid_b.is_empty() || mid_a.len() * mid_b.len() > MAX_LCS_CELLS {
        return vec![DiffHunk {
            id: 0,
            old_start: prefix,
            old_count: mid_a.len(),
            new_start: prefix,
            new_count: mid_b.len(),
            old_lines: mid_a.to_vec(),
            new_lines: mid_b.to_vec(),
        }];
    }

    // Standard Myers/LCS DP table over trimmed middle region
    let n = mid_a.len();
    let m = mid_b.len();
    let mut dp = vec![vec![0usize; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            dp[i][j] = if mid_a[i] == mid_b[j] {
                dp[i + 1][j + 1] + 1
            } else {
                dp[i + 1][j].max(dp[i][j + 1])
            };
        }
    }

    let mut hunks = Vec::new();
    let mut i = 0usize;
    let mut j = 0usize;
    while i < n || j < m {
        if i < n && j < m && mid_a[i] == mid_b[j] {
            i += 1;
            j += 1;
            continue;
        }
        let start_i = i;
        let start_j = j;
        while i < n || j < m {
            if i < n && j < m && mid_a[i] == mid_b[j] {
                break;
            }
            if i < n && (j == m || dp[i + 1][j] >= dp[i][j + 1]) {
                i += 1;
            } else {
                j += 1;
            }
        }
        hunks.push(DiffHunk {
            id: hunks.len(),
            old_start: prefix + start_i,
            old_count: i - start_i,
            new_start: prefix + start_j,
            new_count: j - start_j,
            old_lines: mid_a[start_i..i].to_vec(),
            new_lines: mid_b[start_j..j].to_vec(),
        });
    }

    hunks
}

/// Reverts a single hunk (`hunk_id`) inside `after_text` back to its `old_lines`.
pub fn reject_hunk(before_text: &str, after_text: &str, hunk_id: usize) -> Option<String> {
    let hunks = compute_diff_hunks(before_text, after_text);
    let hunk = hunks.into_iter().find(|h| h.id == hunk_id)?;
    let (mut lines, eol, trailing) = split_lines(after_text);
    if hunk.new_start + hunk.new_count > lines.len() {
        return None;
    }
    lines.splice(
        hunk.new_start..hunk.new_start + hunk.new_count,
        hunk.old_lines,
    );
    Some(join_lines(&lines, eol, trailing))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_and_rejects_individual_hunk() {
        let before = "line1\nline2\nline3\nline4\n";
        let after = "line1\nline2_mod\nline3\nline4_mod\n";
        let hunks = compute_diff_hunks(before, after);
        assert_eq!(hunks.len(), 2);

        let reverted = reject_hunk(before, after, 0).unwrap();
        assert_eq!(reverted, "line1\nline2\nline3\nline4_mod\n");
    }
}
