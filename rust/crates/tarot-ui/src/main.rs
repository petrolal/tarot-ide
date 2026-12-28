pub mod agent;
pub mod app;
pub mod canvas;
pub mod docks;
pub mod layout;
pub mod policy;
pub mod services;
pub mod spec;
pub mod theme;

use crate::agent::AgentThreadState;
use crate::canvas::EditorBuffer;
use crate::layout::ZedLayoutState;
use crate::spec::SpecCanvasState;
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
    let layout = ZedLayoutState::default();
    let specs = tarot_sdd::spec_service::list_workspace_specs(&workspace).unwrap_or_default();
    let canvas = specs
        .into_iter()
        .next()
        .map(|s| SpecCanvasState::from_spec(s, "tasks.md"))
        .unwrap_or_else(SpecCanvasState::empty);
    let thread = AgentThreadState::default();

    if headless {
        let geom = layout.compute_geometry(1280.0);
        println!(
            "Tarot IDE (Rust) — theme={:?} rail={}px center={}px right={}px accent=#{:02X}{:02X}{:02X} agent={}",
            theme.mode,
            geom.left_rail_width,
            geom.center_width,
            geom.right_dock_width,
            theme.accent_gold.r,
            theme.accent_gold.g,
            theme.accent_gold.b,
            thread.active_agent_id,
        );
        return;
    }

    let editor = EditorBuffer::from_rust_source(
        "// Tarot IDE (Rust + gpui)\nfn main() {\n    println!(\"Hello, Arcana!\");\n}\n",
    )
    .expect("valid sample buffer");
    app::launch_gpui_app(workspace, canvas, thread, editor, String::new());
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::{ComposerState, MentionChip, SlashCommand};
    use crate::app::command_palette::{BUILTIN_COMMANDS, filter_commands};
    use crate::canvas::{
        EditorBuffer, GateEnforcement, HunkResolution, HunkReviewStage, StagedFileReview,
        StagedHunk,
    };
    use crate::policy::check_mcp_inspector_access;
    use crate::services::{LspDiagnosticsStore, TerminalBuffer, run_pty_oneshot};
    use lsp_types::{Diagnostic, DiagnosticSeverity, Position, Range, Uri};
    use tarot_protocol::permissions::Effect;

    #[test]
    fn theme_and_layout_defaults() {
        let dark = ArcanaThemeTokens::dark();
        let light = ArcanaThemeTokens::light();
        assert_ne!(dark.bg_canvas, light.bg_canvas);
        let layout = ZedLayoutState::default();
        let geom = layout.compute_geometry(1280.0);
        assert_eq!(geom.left_rail_width, 220.0);
        assert_eq!(geom.right_dock_width, 320.0);
        assert_eq!(filter_commands(BUILTIN_COMMANDS, "flow dag").len(), 1);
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
        assert_eq!(store.total_counts(), (1, 0));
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
            ..Default::default()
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
            ..Default::default()
        };
        assert!(ssrf_composer.resolve_url_attachments().is_err());

        assert_eq!(SlashCommand::parse("/rewind"), Some(SlashCommand::Rewind));

        let mut stage = HunkReviewStage {
            session_id: Some("s1".into()),
            checkpoint_id: Some("cp1".into()),
            focused_index: 0,
            files: vec![StagedFileReview {
                relative_path: "src/main.rs".into(),
                gate: GateEnforcement::Enforced,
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
