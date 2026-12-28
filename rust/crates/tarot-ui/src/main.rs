pub mod agent_thread;
pub mod command_palette;
pub mod composer;
pub mod daemon_client;
pub mod editor_buffer;
pub mod gpui_app;
pub mod hunk_review;
pub mod layout;
pub mod lsp_client;
pub mod pty_terminal;
pub mod service_inspector;
pub mod spec_canvas;
pub mod theme;

use crate::agent_thread::AgentThreadState;
use crate::layout::LayoutNode;
use crate::spec_canvas::SpecCanvasState;
use crate::theme::{ArcanaThemeTokens, ThemeMode};
use std::path::PathBuf;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let workspace = args
        .windows(2)
        .find(|w| w[0] == "--workspace")
        .map(|w| PathBuf::from(&w[1]))
        .unwrap_or_else(|| PathBuf::from("."));
    let headless = args.iter().any(|a| a == "--headless");

    let theme = ArcanaThemeTokens::for_mode(ThemeMode::ArcanaDark);
    let layout = LayoutNode::default_agentic_workspace();
    let specs = tarot_sdd::spec_service::list_workspace_specs(&workspace).unwrap_or_default();
    let canvas = specs
        .into_iter()
        .next()
        .map(|s| SpecCanvasState::from_spec(s, "tasks.md"))
        .unwrap_or_else(SpecCanvasState::empty);
    let thread = AgentThreadState::default();

    if headless {
        println!(
            "Tarot IDE (Rust) — theme={:?} panes={} primary=#{:02X}{:02X}{:02X} agent={}",
            theme.mode,
            layout.count_panes(),
            theme.primary.r,
            theme.primary.g,
            theme.primary.b,
            thread.active_agent_id,
        );
        return;
    }

    let editor = crate::editor_buffer::EditorBuffer::from_rust_source(
        "// Tarot IDE (Rust + gpui)\nfn main() {\n    println!(\"Hello, Arcana!\");\n}\n",
    )
    .expect("valid sample buffer");
    gpui_app::launch_gpui_app(canvas, thread, editor, String::new());
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::command_palette::{BUILTIN_COMMANDS, filter_commands};
    use crate::composer::{ComposerState, MentionChip, SlashCommand};
    use crate::editor_buffer::EditorBuffer;
    use crate::hunk_review::{HunkResolution, HunkReviewStage, StagedFileReview, StagedHunk};
    use crate::lsp_client::LspDiagnosticsStore;
    use crate::pty_terminal::{TerminalBuffer, run_pty_oneshot};
    use crate::service_inspector::check_mcp_inspector_access;
    use lsp_types::{Diagnostic, DiagnosticSeverity, Position, Range, Uri};
    use tarot_protocol::permissions::Effect;

    #[test]
    fn theme_and_layout_defaults() {
        let dark = ArcanaThemeTokens::dark();
        let light = ArcanaThemeTokens::light();
        assert_ne!(dark.base_bg, light.base_bg);
        let layout = LayoutNode::default_agentic_workspace();
        assert_eq!(layout.count_panes(), 4);
        assert_eq!(filter_commands(BUILTIN_COMMANDS, "hunk").len(), 1);
    }

    #[test]
    fn rope_buffer_and_treesitter_parse_rust() {
        let mut buf = EditorBuffer::from_rust_source("fn main() { let x = 1; }\n").unwrap();
        assert_eq!(buf.root_kind(), Some("source_file"));
        assert!(!buf.has_syntax_errors());
        buf.insert(0, "// comment\n");
        assert!(buf.len_lines() >= 2);
        assert!(!buf.has_syntax_errors());
    }

    #[test]
    fn lsp_diagnostics_store_counts_errors() {
        let mut store = LspDiagnosticsStore::default();
        let uri: Uri = "file:///tmp/main.rs".parse().unwrap();
        let ev = store.update(
            &uri,
            vec![Diagnostic {
                range: Range::new(Position::new(0, 0), Position::new(0, 5)),
                severity: Some(DiagnosticSeverity::ERROR),
                message: "mismatched types".into(),
                ..Default::default()
            }],
        );
        assert_eq!(ev.error_count, 1);
        assert_eq!(store.get(uri.as_str()).len(), 1);
    }

    #[test]
    fn pty_captures_terminal_output() {
        let out = run_pty_oneshot("echo", &["tarot-pty-ok"]).unwrap();
        let mut tb = TerminalBuffer::default();
        tb.push_chunk(&out);
        assert!(tb.capture_tail(10).contains("tarot-pty-ok"));
    }

    #[test]
    fn spec_canvas_composer_and_hunk_review_stage() {
        let canvas = SpecCanvasState::empty();
        assert_eq!(canvas.stepper.len(), 3);

        let mut composer = ComposerState {
            text: "Check #spec #diff #logs #terminal #url:https://docs.example.com/guide".into(),
            mentions: Vec::new(),
        };
        composer.extract_mentions();
        assert_eq!(
            composer.mentions,
            vec![
                MentionChip::Spec,
                MentionChip::Diff,
                MentionChip::Logs,
                MentionChip::Terminal,
                MentionChip::Url,
            ]
        );
        assert_eq!(composer.resolve_url_attachments().unwrap().len(), 1);

        let ssrf_composer = ComposerState {
            text: "#url:http://169.254.169.254/latest".into(),
            mentions: Vec::new(),
        };
        assert!(ssrf_composer.resolve_url_attachments().is_err());

        assert_eq!(SlashCommand::parse("/rewind"), Some(SlashCommand::Rewind));

        let mut stage = HunkReviewStage {
            session_id: Some("s1".into()),
            checkpoint_id: Some("cp1".into()),
            files: vec![StagedFileReview {
                relative_path: "src/main.rs".into(),
                hunks: vec![StagedHunk {
                    hunk_id: 0,
                    header: "@@ -1,2 +1,2 @@".into(),
                    resolution: HunkResolution::Pending,
                }],
            }],
        };
        assert_eq!(stage.pending_count(), 1);
        assert!(stage.set_resolution("src/main.rs", 0, HunkResolution::Accepted));
        assert_eq!(stage.pending_count(), 0);

        assert_eq!(
            check_mcp_inspector_access("postgres.describe", &[]),
            Effect::Ask
        );
    }

    #[test]
    fn agent_thread_records_user_messages() {
        let mut thread = AgentThreadState::default();
        thread.push_user_message("m1", "Run wave 1", "2026-12-28T15:40:00Z");
        assert_eq!(thread.messages.len(), 1);
        thread.clear();
        assert!(thread.messages.is_empty());
    }
}
