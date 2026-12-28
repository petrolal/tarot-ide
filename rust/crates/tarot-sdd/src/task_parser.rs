use regex::Regex;
use std::sync::LazyLock;
use tarot_protocol::specs::{SpecTask, SpecTaskProperty, SpecTaskSummary};

static TASK_LINE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(\s*-\s+\[)([ xX])(\]\s+)(.+)$").unwrap());
static OPTIONAL_MARKER_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[\d.]+\.?\s*\*").unwrap());
static NUMBER_LABEL_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(\d+(?:\.\d+)*)").unwrap());
static REQUIREMENTS_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)_Requirements:\s*([^_]+)_").unwrap());
static DEPENDS_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)_Depends:\s*([^_]+)_").unwrap());
static PROPERTY_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\*\*Property\s+(\d+):\s*([^*]+)\*\*").unwrap());
static VALIDATES_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\*\*Validates:\s*Requirements\s*([^*]+)\*\*").unwrap());

fn split_refs(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect()
}

pub fn parse_tasks_markdown(content: &str) -> SpecTaskSummary {
    let lines: Vec<&str> = content.lines().collect();
    let mut tasks = Vec::new();
    let mut done = 0usize;

    for (i, &raw_line) in lines.iter().enumerate() {
        let Some(caps) = TASK_LINE_RE.captures(raw_line) else {
            continue;
        };
        let completed = caps[2].eq_ignore_ascii_case("x");
        if completed {
            done += 1;
        }
        let title = caps[4].trim().to_string();
        let number_label = NUMBER_LABEL_RE.captures(&title).map(|c| c[1].to_string());
        let optional = OPTIONAL_MARKER_RE.is_match(&title);

        let mut requirement_refs = Vec::new();
        let mut depends_on = Vec::new();
        let mut property: Option<SpecTaskProperty> = None;
        let mut validates = Vec::new();

        for &detail in &lines[i + 1..] {
            if TASK_LINE_RE.is_match(detail) {
                break;
            }
            if let Some(m) = REQUIREMENTS_RE.captures(detail) {
                requirement_refs.extend(split_refs(&m[1]));
            }
            if let Some(m) = DEPENDS_RE.captures(detail) {
                depends_on.extend(split_refs(&m[1]));
            }
            if property.is_none() {
                if let Some(m) = PROPERTY_RE.captures(detail) {
                    property = Some(SpecTaskProperty {
                        number: m[1].trim().to_string(),
                        description: m[2].trim().to_string(),
                    });
                }
            }
            if let Some(m) = VALIDATES_RE.captures(detail) {
                validates.extend(split_refs(&m[1]));
            }
        }

        tasks.push(SpecTask {
            line_index: i,
            index: tasks.len() + 1,
            title,
            completed,
            raw_line: raw_line.to_string(),
            number_label,
            optional,
            requirement_refs,
            depends_on,
            property,
            validates,
        });
    }

    SpecTaskSummary {
        total: tasks.len(),
        done,
        tasks,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tasks_depends_requirements_and_pbt() {
        let md = "\
- [x] 1.1 Scaffold workspace
  _Requirements: 1.1_
- [ ] 1.2 * Optional task
  _Depends: 1.1_
  **Property 1: Roundtrip invariant**
  **Validates: Requirements 1.2**
";
        let summary = parse_tasks_markdown(md);
        assert_eq!(summary.total, 2);
        assert_eq!(summary.done, 1);
        assert_eq!(summary.tasks[0].number_label.as_deref(), Some("1.1"));
        assert!(!summary.tasks[0].optional);
        assert!(summary.tasks[1].optional);
        assert_eq!(summary.tasks[1].depends_on, vec!["1.1"]);
        assert_eq!(summary.tasks[1].property.as_ref().unwrap().number, "1");
        assert_eq!(summary.tasks[1].validates, vec!["1.2"]);
    }
}
