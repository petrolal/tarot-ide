use gpui::{
    App, Context, FocusHandle, Focusable, IntoElement, KeyDownEvent, MouseButton, MouseDownEvent,
    MouseMoveEvent, MouseUpEvent, Render, Window, WindowBounds, WindowOptions, div, prelude::*, px,
};
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::agent::{AgentThreadState, ComposerState, DaemonRpcClient, SlashCommand};
use crate::app::command_palette::{BUILTIN_COMMANDS, filter_commands};
use crate::app::gpui_rgb;
use crate::canvas::{
    EditorBuffer, GateEnforcement, GutterKind, HunkResolution, HunkReviewStage, StagedFileReview,
    StagedHunk, WorkflowDagState,
};
use crate::layout::ZedLayoutState;
use crate::layout::zed_layout::{ActiveSplitter, BottomDockTab, CenterCanvasTab};
use crate::policy::is_safe_mode_from_env;
use crate::services::{
    LspDiagnosticsStore, ServiceSupervisorViewState, TerminalBuffer, run_pty_oneshot,
};
use crate::spec::SpecCanvasState;
use crate::theme::{
    ArcanaThemeTokens, FONT_SIZE_META, SPACE_1, SPACE_3, ThemeMode, UI_FONT_FAMILY,
};

pub struct TarotWorkspaceView {
    pub focus_handle: FocusHandle,
    pub workspace_root: PathBuf,
    pub git_branch: String,
    pub workspace_files: Vec<String>,
    pub daemon: Option<DaemonRpcClient>,
    pub theme_mode: ThemeMode,
    pub layout: ZedLayoutState,
    pub palette_open: bool,
    pub palette_query: String,
    pub is_safe_mode: bool,
    pub focused_editor_line: Option<usize>,
    pub canvas: SpecCanvasState,
    pub dag_graph: WorkflowDagState,
    pub thread: AgentThreadState,
    pub composer: ComposerState,
    pub hunk_review: HunkReviewStage,
    pub editor: EditorBuffer,
    pub diagnostics: LspDiagnosticsStore,
    pub terminal: TerminalBuffer,
    pub services: ServiceSupervisorViewState,
    pub status_banner: String,
}

impl Focusable for TarotWorkspaceView {
    fn focus_handle(&self, _cx: &App) -> FocusHandle {
        self.focus_handle.clone()
    }
}

impl TarotWorkspaceView {
    pub fn new(
        focus_handle: FocusHandle,
        workspace_root: PathBuf,
        canvas: SpecCanvasState,
        thread: AgentThreadState,
        mut editor: EditorBuffer,
        terminal_tail: String,
    ) -> Self {
        let mut daemon = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|dir| dir.join("tarot-daemon")))
            .filter(|p| p.is_file())
            .and_then(|bin| DaemonRpcClient::spawn(&bin).ok());

        let daemon_connected = if let Some(ref mut client) = daemon {
            client
                .call(
                    "workspace/open",
                    Some(serde_json::json!({ "workspaceRoot": workspace_root })),
                )
                .is_ok()
        } else {
            false
        };

        let mut terminal = TerminalBuffer::default();
        if !terminal_tail.is_empty() {
            terminal.push_chunk(&terminal_tail);
        } else {
            terminal.push_chunk("Embedded PTY ready (#terminal).");
        }

        editor.gutter_marks.push(crate::canvas::GutterMark {
            line: 0,
            kind: GutterKind::Added,
        });

        let hunk_review = HunkReviewStage {
            session_id: Some("local-preview".into()),
            checkpoint_id: Some("cp-initial".into()),
            focused_index: 0,
            files: vec![StagedFileReview {
                relative_path: "src/main.rs".into(),
                gate: GateEnforcement::Enforced,
                hunks: vec![StagedHunk {
                    hunk_id: 0,
                    header: "@@ -1,3 +1,4 @@ fn main()".into(),
                    resolution: HunkResolution::Pending,
                }],
            }],
        };

        let workspace_files = list_top_workspace_files(&workspace_root);
        let git_branch = detect_git_branch(&workspace_root);

        let status_banner = if daemon_connected {
            "Connected to tarot-daemon".into()
        } else {
            "Standalone mode".into()
        };

        Self {
            focus_handle,
            workspace_root,
            git_branch,
            workspace_files,
            daemon,
            theme_mode: ThemeMode::ArcanaDark,
            layout: ZedLayoutState::default(),
            palette_open: false,
            palette_query: String::new(),
            is_safe_mode: is_safe_mode_from_env(),
            focused_editor_line: None,
            canvas,
            dag_graph: WorkflowDagState::default_spec_to_pr(),
            thread,
            composer: ComposerState::default(),
            hunk_review,
            editor,
            diagnostics: LspDiagnosticsStore::default(),
            terminal,
            services: ServiceSupervisorViewState::default(),
            status_banner,
        }
    }

    pub fn poll_daemon_notifications(&mut self) -> bool {
        let Some(ref mut client) = self.daemon else {
            return false;
        };
        let notifs = client.drain_notifications();
        if notifs.is_empty() {
            return false;
        }
        for notif in &notifs {
            if notif.method == "service/logLine" {
                if let Some(line) = notif
                    .params
                    .as_ref()
                    .and_then(|p| p.get("line"))
                    .and_then(|v| v.as_str())
                    && let Some(svc) = self.services.services.first_mut()
                {
                    svc.push_log(line);
                }
            } else {
                self.thread.ingest_notification(notif);
            }
        }
        true
    }

    pub(crate) fn toggle_theme(
        &mut self,
        _: &gpui::ClickEvent,
        _window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.theme_mode = match self.theme_mode {
            ThemeMode::ArcanaDark => ThemeMode::ArcanaLight,
            ThemeMode::ArcanaLight => ThemeMode::ArcanaDark,
        };
        cx.notify();
    }

    pub(crate) fn toggle_palette(
        &mut self,
        _: &gpui::ClickEvent,
        _window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.palette_open = !self.palette_open;
        if !self.palette_open {
            self.palette_query.clear();
        }
        cx.notify();
    }

    pub(crate) fn open_workspace_file(&mut self, rel_path: &str, cx: &mut Context<Self>) {
        let full = self.workspace_root.join(rel_path);
        if let Ok(content) = std::fs::read_to_string(&full)
            && let Ok(buf) = EditorBuffer::from_rust_source(&content)
        {
            self.editor = buf;
            self.layout.center_tab = CenterCanvasTab::Editor;
            self.status_banner = format!("Opened {rel_path}");
            cx.notify();
        }
    }

    pub(crate) fn run_sample_pty(
        &mut self,
        _: &gpui::ClickEvent,
        _window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match run_pty_oneshot("git", &["status", "-sb"]) {
            Ok(out) => {
                self.terminal.push_chunk(&out);
                self.status_banner = "Captured git status into #terminal buffer".into();
            }
            Err(err) => {
                self.terminal.push_chunk(&format!("PTY error: {err}"));
            }
        }
        cx.notify();
    }

    pub(crate) fn capture_terminal_to_composer(
        &mut self,
        _: &gpui::ClickEvent,
        _window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let tail = self.terminal.capture_tail(40);
        self.composer.attach_terminal_tail(tail);
        self.layout.right_dock_open = true;
        self.status_banner = "Attached #terminal tail to composer".into();
        cx.notify();
    }

    pub(crate) fn resolve_hunk(
        &mut self,
        path: String,
        hunk_id: usize,
        res: HunkResolution,
        cx: &mut Context<Self>,
    ) {
        self.hunk_review.set_resolution(&path, hunk_id, res);
        self.status_banner = format!(
            "Hunk #{hunk_id} in {path} -> {:?} ({} pending)",
            res,
            self.hunk_review.pending_count()
        );
        cx.notify();
    }

    pub(crate) fn trigger_rewind(&mut self, cx: &mut Context<Self>) {
        self.hunk_review.reject_all();
        self.layout.center_tab = CenterCanvasTab::DiffReview;
        self.status_banner = "Rewound staged hunks to pre-turn checkpoint".into();
        cx.notify();
    }

    pub(crate) fn jump_to_editor_line(&mut self, line: usize, cx: &mut Context<Self>) {
        self.layout.center_tab = CenterCanvasTab::Editor;
        self.focused_editor_line = Some(line);
        self.status_banner = format!("Jumped to Editor line {line}");
        cx.notify();
    }

    pub(crate) fn submit_composer(&mut self) {
        let raw = self.composer.text.trim().to_string();
        if raw.is_empty() {
            return;
        }
        if let Some(cmd) = SlashCommand::parse(&raw) {
            match cmd {
                SlashCommand::Clear => {
                    self.thread.clear();
                    self.status_banner = "Cleared agent thread".into();
                }
                SlashCommand::Review => {
                    self.layout.center_tab = CenterCanvasTab::DiffReview;
                    self.status_banner = "Switched to Diff / Hunk Review".into();
                }
                SlashCommand::Rewind => {
                    self.hunk_review.reject_all();
                    self.layout.center_tab = CenterCanvasTab::DiffReview;
                    self.status_banner = "Rewound staged hunks to pre-turn checkpoint".into();
                }
                SlashCommand::Spec => {
                    self.layout.center_tab = CenterCanvasTab::Spec;
                    self.status_banner = format!(
                        "Active spec phase: {:?} ({} wave(s))",
                        self.canvas.active_phase,
                        self.canvas.waves.len()
                    );
                }
                SlashCommand::Compact | SlashCommand::Custom(_) => {
                    self.status_banner = format!("Dispatched slash command: {raw}");
                }
            }
        } else {
            if let Err(err) = self.composer.resolve_url_attachments() {
                self.status_banner = format!("Blocked #url: {err}");
                return;
            }
            let msg_id = format!("msg-{}", self.thread.messages.len() + 1);
            self.thread.push_user_message(msg_id, raw.clone(), "now");
            if let Some(ref mut client) = self.daemon {
                match client.call(
                    "agent/startTurn",
                    Some(serde_json::json!({
                        "prompt": raw,
                        "agentId": self.thread.active_agent_id,
                        "mode": self.thread.mode,
                        "autonomy": self.thread.autonomy,
                        "sessionId": self.thread.session_id,
                    })),
                ) {
                    Ok(res) => {
                        if let Some(sid) = res.get("sessionId").and_then(|v| v.as_str()) {
                            self.thread.session_id = Some(sid.to_string());
                        }
                        self.status_banner = format!(
                            "Dispatched turn via tarot-daemon ({} mention(s))",
                            self.composer.mentions.len()
                        );
                    }
                    Err(err) => {
                        self.status_banner = format!("Daemon error: {err}");
                    }
                }
            } else {
                self.status_banner =
                    format!("Queued turn ({} mention(s))", self.composer.mentions.len());
            }
        }
        self.composer.text.clear();
        self.composer.extract_mentions();
    }

    fn on_key_down(&mut self, event: &KeyDownEvent, _window: &mut Window, cx: &mut Context<Self>) {
        let key = event.keystroke.key.as_str();
        let ctrl = event.keystroke.modifiers.control;
        let shift = event.keystroke.modifiers.shift;
        let alt = event.keystroke.modifiers.alt;

        if ctrl && key == "p" {
            self.palette_open = !self.palette_open;
            if !self.palette_open {
                self.palette_query.clear();
            }
            cx.notify();
            return;
        }
        if ctrl && shift && key.eq_ignore_ascii_case("b") {
            self.layout.toggle_right_dock();
            cx.notify();
            return;
        }
        if ctrl && key == "b" {
            self.layout.toggle_left_rail();
            cx.notify();
            return;
        }
        if ctrl && (key == "`" || key == "grave") {
            self.layout.toggle_bottom_dock();
            if self.layout.bottom_dock_open {
                self.layout.bottom_dock_tab = BottomDockTab::Terminal;
            }
            cx.notify();
            return;
        }
        if ctrl {
            match key {
                "1" => {
                    self.layout.center_tab = CenterCanvasTab::FlowDag;
                    cx.notify();
                    return;
                }
                "2" => {
                    self.layout.center_tab = CenterCanvasTab::Spec;
                    cx.notify();
                    return;
                }
                "3" => {
                    self.layout.center_tab = CenterCanvasTab::Editor;
                    cx.notify();
                    return;
                }
                "4" => {
                    self.layout.center_tab = CenterCanvasTab::DiffReview;
                    cx.notify();
                    return;
                }
                _ => {}
            }
        }

        if alt {
            match key {
                "j" => {
                    self.layout.center_tab = CenterCanvasTab::DiffReview;
                    self.hunk_review.focus_next();
                    cx.notify();
                    return;
                }
                "k" => {
                    self.layout.center_tab = CenterCanvasTab::DiffReview;
                    self.hunk_review.focus_prev();
                    cx.notify();
                    return;
                }
                "a" => {
                    self.layout.center_tab = CenterCanvasTab::DiffReview;
                    self.hunk_review.resolve_focused(HunkResolution::Accepted);
                    cx.notify();
                    return;
                }
                "r" => {
                    self.layout.center_tab = CenterCanvasTab::DiffReview;
                    self.hunk_review.resolve_focused(HunkResolution::Rejected);
                    cx.notify();
                    return;
                }
                _ => {}
            }
        }

        if key == "escape" && self.palette_open {
            self.palette_open = false;
            self.palette_query.clear();
            cx.notify();
            return;
        }
        if self.palette_open {
            if key == "backspace" {
                self.palette_query.pop();
            } else if let Some(ch) = &event.keystroke.key_char {
                self.palette_query.push_str(ch);
            }
            cx.notify();
            return;
        }

        match key {
            "enter" => self.submit_composer(),
            "backspace" => {
                self.composer.text.pop();
                self.composer.extract_mentions();
            }
            _ => {
                if let Some(ch) = &event.keystroke.key_char
                    && !ctrl
                    && !event.keystroke.modifiers.platform
                    && !alt
                {
                    self.composer.text.push_str(ch);
                    self.composer.extract_mentions();
                }
            }
        }
        cx.notify();
    }
}

impl Render for TarotWorkspaceView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let t = ArcanaThemeTokens::for_mode(self.theme_mode);
        let viewport_width = f32::from(window.viewport_size().width).max(360.0);
        let viewport_height = f32::from(window.viewport_size().height).max(320.0);
        let geom = self.layout.compute_geometry(viewport_width);

        let mut center_col = div()
            .flex()
            .flex_col()
            .flex_1()
            .h_full()
            .child(self.render_center_canvas(&t, cx));

        if geom.show_bottom_dock {
            center_col = center_col
                .child(
                    div()
                        .id("bottom-splitter")
                        .h(px(4.0))
                        .w_full()
                        .cursor_row_resize()
                        .on_mouse_down(
                            MouseButton::Left,
                            cx.listener(|this, _ev: &MouseDownEvent, _win, cx| {
                                this.layout.active_splitter = Some(ActiveSplitter::BottomDock);
                                cx.notify();
                            }),
                        ),
                )
                .child(self.render_bottom_dock(geom.bottom_dock_height, &t, cx));
        }

        let mut body_row = div().flex().flex_1().size_full();
        if geom.show_left_rail {
            body_row = body_row
                .child(self.render_left_rail(geom.left_rail_width, &t, cx))
                .child(
                    div()
                        .id("left-splitter")
                        .w(px(4.0))
                        .h_full()
                        .cursor_col_resize()
                        .on_mouse_down(
                            MouseButton::Left,
                            cx.listener(|this, _ev: &MouseDownEvent, _win, cx| {
                                this.layout.active_splitter = Some(ActiveSplitter::LeftRail);
                                cx.notify();
                            }),
                        ),
                );
        }
        body_row = body_row.child(center_col);
        if geom.show_right_dock {
            body_row = body_row
                .child(
                    div()
                        .id("right-splitter")
                        .w(px(4.0))
                        .h_full()
                        .cursor_col_resize()
                        .on_mouse_down(
                            MouseButton::Left,
                            cx.listener(|this, _ev: &MouseDownEvent, _win, cx| {
                                this.layout.active_splitter = Some(ActiveSplitter::RightDock);
                                cx.notify();
                            }),
                        ),
                )
                .child(self.render_right_dock(geom.right_dock_width, &t, cx));
        }

        let mut root = div()
            .id("tarot-root")
            .track_focus(&self.focus_handle)
            .on_key_down(cx.listener(Self::on_key_down))
            .on_mouse_move(cx.listener(move |this, ev: &MouseMoveEvent, _win, cx| {
                match this.layout.active_splitter {
                    Some(ActiveSplitter::LeftRail) => {
                        this.layout
                            .resize_left_rail(f32::from(ev.position.x), viewport_width);
                        cx.notify();
                    }
                    Some(ActiveSplitter::RightDock) => {
                        this.layout
                            .resize_right_dock(f32::from(ev.position.x), viewport_width);
                        cx.notify();
                    }
                    Some(ActiveSplitter::BottomDock) => {
                        this.layout
                            .resize_bottom_dock(f32::from(ev.position.y), viewport_height);
                        cx.notify();
                    }
                    None => {}
                }
            }))
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|this, _ev: &MouseUpEvent, _win, cx| {
                    if this.layout.active_splitter.is_some() {
                        this.layout.active_splitter = None;
                        cx.notify();
                    }
                }),
            )
            .flex()
            .flex_col()
            .size_full()
            .font_family(UI_FONT_FAMILY)
            .bg(gpui_rgb(t.bg_canvas))
            .text_color(gpui_rgb(t.text_primary))
            .child(self.render_title_bar(&t, cx))
            .child(body_row)
            .child(self.render_status_bar(&t));

        if self.palette_open {
            let matches = filter_commands(BUILTIN_COMMANDS, &self.palette_query);
            let cmd_rows: Vec<_> = matches
                .into_iter()
                .map(|c| {
                    div()
                        .px(px(SPACE_3))
                        .py(px(SPACE_1))
                        .rounded(px(4.0))
                        .bg(gpui_rgb(t.bg_editor))
                        .text_size(px(FONT_SIZE_META))
                        .child(format!("{}  {}", c.label, c.shortcut.unwrap_or("")))
                })
                .collect();
            root = root.child(
                div()
                    .p(px(SPACE_3))
                    .bg(gpui_rgb(t.bg_elevated))
                    .border_t_1()
                    .border_color(gpui_rgb(t.accent_gold))
                    .flex()
                    .flex_col()
                    .gap(px(SPACE_1))
                    .child(format!("Command Palette > {}", self.palette_query))
                    .children(cmd_rows),
            );
        }

        root
    }
}

fn list_top_workspace_files(root: &Path) -> Vec<String> {
    let mut out = Vec::new();
    if let Ok(entries) = std::fs::read_dir(root) {
        for entry in entries.flatten().take(30) {
            if let Some(name) = entry.file_name().to_str()
                && !name.starts_with('.')
            {
                out.push(name.to_string());
            }
        }
    }
    out.sort();
    out
}

fn detect_git_branch(root: &Path) -> String {
    let head = root.join(".git/HEAD");
    if let Ok(content) = std::fs::read_to_string(head)
        && let Some(branch) = content.trim().strip_prefix("ref: refs/heads/")
    {
        return branch.to_string();
    }
    "detached".to_string()
}

pub fn launch_gpui_app(
    workspace_root: PathBuf,
    canvas: SpecCanvasState,
    thread: AgentThreadState,
    editor: EditorBuffer,
    terminal_tail: String,
) {
    gpui_platform::application().run(move |cx: &mut App| {
        let bounds = gpui::Bounds::centered(None, gpui::size(px(1280.0), px(800.0)), cx);
        let root_dir = workspace_root.clone();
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
                    move |window, cx| {
                        let focus_handle = cx.focus_handle();
                        focus_handle.focus(window, cx);
                        let view = cx.new(|_| {
                            TarotWorkspaceView::new(
                                focus_handle,
                                root_dir.clone(),
                                canvas.clone(),
                                thread.clone(),
                                EditorBuffer::from_rust_source(&editor.text())
                                    .expect("valid editor buffer"),
                                terminal_tail.clone(),
                            )
                        });
                        let view_weak = view.downgrade();
                        cx.spawn(async move |cx| {
                            loop {
                                cx.background_executor()
                                    .timer(Duration::from_millis(16))
                                    .await;
                                let Ok(should_continue) = view_weak.update(cx, |this, cx| {
                                    if this.poll_daemon_notifications() {
                                        cx.notify();
                                    }
                                    true
                                }) else {
                                    break;
                                };
                                if !should_continue {
                                    break;
                                }
                            }
                        })
                        .detach();
                        view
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
