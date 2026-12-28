use tarot_protocol::sessions::{AttachedContext, ContextProviderKind};
use tarot_security::url_safety::validate_safe_https_url;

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

#[derive(Debug, Default, Clone)]
pub struct ComposerState {
    pub text: String,
    pub mentions: Vec<MentionChip>,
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
