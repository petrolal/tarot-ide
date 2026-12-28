use tarot_protocol::sessions::{AttachedContext, ContextProviderKind};
use tarot_security::url_safety::validate_safe_https_url;

pub const BUILTIN_SLASH_COMMANDS: &[&str] = &["/rewind", "/spec", "/review", "/clear", "/compact"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MentionChip {
    Spec,
    Diff,
    Diagnostics,
    Terminal,
    Logs,
    Url,
}

impl MentionChip {
    pub fn parse(token: &str) -> Option<Self> {
        let lower = token.trim().to_ascii_lowercase();
        if lower == "#spec" {
            Some(Self::Spec)
        } else if lower == "#diff" {
            Some(Self::Diff)
        } else if lower == "#diagnostics" {
            Some(Self::Diagnostics)
        } else if lower == "#terminal" {
            Some(Self::Terminal)
        } else if lower == "#logs" {
            Some(Self::Logs)
        } else if lower == "#url" || lower.starts_with("#url:") {
            Some(Self::Url)
        } else {
            None
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Spec => "#spec",
            Self::Diff => "#diff",
            Self::Diagnostics => "#diagnostics",
            Self::Terminal => "#terminal",
            Self::Logs => "#logs",
            Self::Url => "#url",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SlashCommand {
    Rewind,
    Spec,
    Review,
    Clear,
    Compact,
    Custom(String),
}

impl SlashCommand {
    pub fn parse(input: &str) -> Option<Self> {
        let trimmed = input.trim();
        let rest = trimmed.strip_prefix('/')?;
        let cmd = rest.split_whitespace().next()?.to_ascii_lowercase();
        Some(match cmd.as_str() {
            "rewind" => Self::Rewind,
            "spec" => Self::Spec,
            "review" => Self::Review,
            "clear" => Self::Clear,
            "compact" => Self::Compact,
            other => Self::Custom(other.to_string()),
        })
    }
}

pub fn autocomplete_slash_commands(input: &str) -> Vec<&'static str> {
    let trimmed = input.trim();
    if !trimmed.starts_with('/') {
        return Vec::new();
    }
    let query = trimmed.to_ascii_lowercase();
    BUILTIN_SLASH_COMMANDS
        .iter()
        .copied()
        .filter(|cmd| cmd.starts_with(&query))
        .collect()
}

#[derive(Debug, Default, Clone)]
pub struct ComposerState {
    pub text: String,
    pub mentions: Vec<MentionChip>,
    pub terminal_tail: Option<String>,
    pub logs_tail: Option<String>,
}

impl ComposerState {
    pub fn extract_mentions(&mut self) {
        self.mentions.clear();
        for tok in self.text.split_whitespace() {
            if let Some(chip) = MentionChip::parse(tok)
                && !self.mentions.contains(&chip)
            {
                self.mentions.push(chip);
            }
        }
    }

    pub fn attach_terminal_tail(&mut self, tail: String) {
        self.terminal_tail = Some(tail);
        if !self.text.contains("#terminal") {
            if !self.text.is_empty() && !self.text.ends_with(' ') {
                self.text.push(' ');
            }
            self.text.push_str("#terminal ");
            self.extract_mentions();
        }
    }

    /// Resolves `#url:<https-url>` mentions with SSRF validation (`url_safety::validate_safe_https_url`).
    pub fn resolve_url_attachments(&self) -> Result<Vec<AttachedContext>, String> {
        let mut out = Vec::new();
        for tok in self.text.split_whitespace() {
            if let Some(raw_url) = tok
                .strip_prefix("#url:")
                .or_else(|| tok.strip_prefix("#URL:"))
            {
                let parsed = validate_safe_https_url(raw_url)?;
                out.push(AttachedContext {
                    kind: ContextProviderKind::Url,
                    label: parsed.as_str().to_string(),
                    path: Some(parsed.as_str().to_string()),
                    selection: None,
                    content: None,
                    mime_type: None,
                });
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slash_command_autocomplete_filters_prefix() {
        assert_eq!(
            autocomplete_slash_commands("/re"),
            vec!["/rewind", "/review"]
        );
        assert_eq!(autocomplete_slash_commands("/sp"), vec!["/spec"]);
        assert!(autocomplete_slash_commands("hello").is_empty());
    }

    #[test]
    fn ssrf_blocks_http_and_loopback_and_allows_public_https() {
        let ok = ComposerState {
            text: "Read #url:https://docs.example.com/guide".into(),
            ..Default::default()
        };
        assert_eq!(ok.resolve_url_attachments().unwrap().len(), 1);

        let metadata = ComposerState {
            text: "#url:http://169.254.169.254/latest".into(),
            ..Default::default()
        };
        assert!(metadata.resolve_url_attachments().is_err());

        let localhost = ComposerState {
            text: "#url:https://localhost/admin".into(),
            ..Default::default()
        };
        assert!(localhost.resolve_url_attachments().is_err());
    }

    #[test]
    fn terminal_tail_attachment_adds_chip() {
        let mut c = ComposerState::default();
        c.attach_terminal_tail("line 1\nline 2".into());
        assert!(c.mentions.contains(&MentionChip::Terminal));
        assert_eq!(c.terminal_tail.as_deref(), Some("line 1\nline 2"));
    }
}
