use gpui::{
    App, Context, IntoElement, Render, Window, WindowBounds, WindowOptions, div, prelude::*, px,
    rgb,
};

use crate::agent_thread::AgentThreadState;
use crate::composer::ComposerState;
use crate::editor_buffer::EditorBuffer;
use crate::hunk_review::HunkReviewStage;
use crate::spec_canvas::SpecCanvasState;
use crate::theme::{ArcanaThemeTokens, RgbColor, ThemeMode};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RightTab {
    Editor,
    HunkReview,
    Terminal,
    ServicesMcp,
}

fn gpui_rgb(c: RgbColor) -> gpui::Rgba {
    let hex = ((c.r as u32) << 16) | ((c.g as u32) << 8) | (c.b as u32);
    rgb(hex)
}

pub struct TarotWorkspaceView {
    pub theme_mode: ThemeMode,
    pub right_tab: RightTab,
    pub canvas: SpecCanvasState,
    pub thread: AgentThreadState,
    pub composer: ComposerState,
    pub hunk_review: HunkReviewStage,
    pub editor: EditorBuffer,
    pub terminal_tail: String,
}

impl TarotWorkspaceView {
    pub fn new(
        canvas: SpecCanvasState,
        thread: AgentThreadState,
        editor: EditorBuffer,
        terminal_tail: String,
    ) -> Self {
        Self {
            theme_mode: ThemeMode::ArcanaDark,
            right_tab: RightTab::Editor,
            canvas,
            thread,
            composer: ComposerState::default(),
            hunk_review: HunkReviewStage::default(),
            editor,
            terminal_tail,
        }
    }

    fn toggle_theme(&mut self, _: &gpui::ClickEvent, _window: &mut Window, cx: &mut Context<Self>) {
        self.theme_mode = match self.theme_mode {
            ThemeMode::ArcanaDark => ThemeMode::ArcanaLight,
            ThemeMode::ArcanaLight => ThemeMode::ArcanaDark,
        };
        cx.notify();
    }

    fn select_tab(
        &mut self,
        tab: RightTab,
        _: &gpui::ClickEvent,
        _window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.right_tab = tab;
        cx.notify();
    }
}

impl Render for TarotWorkspaceView {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = ArcanaThemeTokens::for_mode(self.theme_mode);
        let spec_title = self
            .canvas
            .active_spec
            .as_ref()
            .map(|s| {
                format!(
                    "{} ({}/{})",
                    s.slug, s.task_summary.done, s.task_summary.total
                )
            })
            .unwrap_or_else(|| "No active spec".to_string());

        let wave_label = format!("{} task wave(s) ready", self.canvas.waves.len());
        let theme_label = match self.theme_mode {
            ThemeMode::ArcanaDark => "Arcana Dark",
            ThemeMode::ArcanaLight => "Arcana Light",
        };

        let right_body = match self.right_tab {
            RightTab::Editor => {
                let syntax = if self.editor.has_syntax_errors() {
                    "Tree-sitter: syntax errors"
                } else {
                    "Tree-sitter: OK"
                };
                format!(
                    "Buffer ({} lines | {})\n\n{}",
                    self.editor.len_lines(),
                    syntax,
                    self.editor.text()
                )
            }
            RightTab::HunkReview => {
                format!(
                    "Hunk Review Stage — {} pending hunk(s)\nUse /rewind to restore pre-turn checkpoint.",
                    self.hunk_review.pending_count()
                )
            }
            RightTab::Terminal => {
                if self.terminal_tail.is_empty() {
                    "Embedded PTY ready (#terminal)".to_string()
                } else {
                    self.terminal_tail.clone()
                }
            }
            RightTab::ServicesMcp => {
                "Managed Dev-Server Supervisor & MCP Infrastructure Inspector (policyEngine gated)"
                    .to_string()
            }
        };

        div()
            .flex()
            .flex_col()
            .size_full()
            .bg(gpui_rgb(t.base_bg))
            .text_color(gpui_rgb(t.foreground))
            // Top bar
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .px(px(16.0))
                    .py(px(10.0))
                    .bg(gpui_rgb(t.sidebar_bg))
                    .border_b_1()
                    .border_color(gpui_rgb(t.border))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(12.0))
                            .child(
                                div()
                                    .text_color(gpui_rgb(t.gold_accent))
                                    .child("✦ Tarot IDE (Rust)"),
                            )
                            .child(
                                div()
                                    .text_color(gpui_rgb(t.teal_success))
                                    .child(spec_title),
                            ),
                    )
                    .child(
                        div()
                            .id("theme-toggle")
                            .px(px(10.0))
                            .py(px(4.0))
                            .rounded(px(6.0))
                            .bg(gpui_rgb(t.primary))
                            .text_color(gpui_rgb(t.foreground))
                            .cursor_pointer()
                            .on_click(cx.listener(Self::toggle_theme))
                            .child(theme_label),
                    ),
            )
            // Main 2-column agentic workspace
            .child(
                div()
                    .flex()
                    .flex_1()
                    .size_full()
                    // Left: Spec & Conversation Canvas (55%)
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .w(px(660.0))
                            .h_full()
                            .p(px(16.0))
                            .gap(px(12.0))
                            .border_r_1()
                            .border_color(gpui_rgb(t.border))
                            .child(
                                div()
                                    .p(px(12.0))
                                    .rounded(px(8.0))
                                    .bg(gpui_rgb(t.surface_bg))
                                    .border_1()
                                    .border_color(gpui_rgb(t.border))
                                    .child(format!(
                                        "Spec & Conversation Canvas — Requirements → Design → Tasks ({wave_label})"
                                    )),
                            )
                            .child(
                                div()
                                    .flex_1()
                                    .p(px(12.0))
                                    .rounded(px(8.0))
                                    .bg(gpui_rgb(t.editor_bg))
                                    .border_1()
                                    .border_color(gpui_rgb(t.border))
                                    .child(format!(
                                        "Live Agent Thread ({}) — {} message(s)",
                                        self.thread.active_agent_id,
                                        self.thread.messages.len()
                                    )),
                            )
                            .child(
                                div()
                                    .p(px(10.0))
                                    .rounded(px(8.0))
                                    .bg(gpui_rgb(t.sidebar_bg))
                                    .border_1()
                                    .border_color(gpui_rgb(t.primary))
                                    .text_color(gpui_rgb(t.muted_foreground))
                                    .child("Composer: #spec #diff #diagnostics #terminal #logs #url | /rewind"),
                            ),
                    )
                    // Right: Contextual Editor / Hunk Review / PTY / Services
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .flex_1()
                            .h_full()
                            .p(px(16.0))
                            .gap(px(12.0))
                            .child(
                                div()
                                    .flex()
                                    .gap(px(8.0))
                                    .child(self.tab_button("tab-editor", "Editor", RightTab::Editor, &t, cx))
                                    .child(self.tab_button("tab-review", "Hunk Review", RightTab::HunkReview, &t, cx))
                                    .child(self.tab_button("tab-pty", "Terminal", RightTab::Terminal, &t, cx))
                                    .child(self.tab_button("tab-svc", "Services & MCP", RightTab::ServicesMcp, &t, cx)),
                            )
                            .child(
                                div()
                                    .flex_1()
                                    .p(px(12.0))
                                    .rounded(px(8.0))
                                    .bg(gpui_rgb(t.editor_bg))
                                    .border_1()
                                    .border_color(gpui_rgb(t.border))
                                    .child(right_body),
                            ),
                    ),
            )
    }
}

impl TarotWorkspaceView {
    fn tab_button(
        &self,
        id: &'static str,
        label: &'static str,
        tab: RightTab,
        t: &ArcanaThemeTokens,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let active = self.right_tab == tab;
        let bg = if active { t.primary } else { t.sidebar_bg };
        div()
            .id(id)
            .px(px(10.0))
            .py(px(6.0))
            .rounded(px(6.0))
            .bg(gpui_rgb(bg))
            .border_1()
            .border_color(gpui_rgb(t.border))
            .cursor_pointer()
            .on_click(cx.listener(move |this, ev, win, cx| {
                this.select_tab(tab, ev, win, cx);
            }))
            .child(label)
    }
}

pub fn launch_gpui_app(
    canvas: SpecCanvasState,
    thread: AgentThreadState,
    editor: EditorBuffer,
    terminal_tail: String,
) {
    gpui_platform::application().run(move |cx: &mut App| {
        let bounds = gpui::Bounds::centered(None, gpui::size(px(1280.0), px(800.0)), cx);
        cx.spawn(async move |cx| {
            let res = cx
                .open_window(
                    WindowOptions {
                        window_bounds: Some(WindowBounds::Windowed(bounds)),
                        titlebar: Some(gpui::TitlebarOptions {
                            title: Some("Tarot IDE".into()),
                            ..Default::default()
                        }),
                        ..Default::default()
                    },
                    move |_, cx| {
                        cx.new(|_| {
                            TarotWorkspaceView::new(
                                canvas.clone(),
                                thread.clone(),
                                EditorBuffer::from_rust_source(&editor.text())
                                    .expect("valid editor buffer"),
                                terminal_tail.clone(),
                            )
                        })
                    },
                )
                .await;
            if let Err(err) = res {
                eprintln!("[tarot-ui] failed to open gpui window: {err:#}");
            }
        })
        .detach();
        cx.activate(true);
    });
}
