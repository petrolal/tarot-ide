use gpui::{Context, IntoElement, div, prelude::*, px};

use crate::app::gpui_rgb;
use crate::app::workspace_view::TarotWorkspaceView;
use crate::canvas::{DagNodeKind, DagNodeStatus, GutterKind, HunkResolution};
use crate::layout::{CenterCanvasTab, GUTTER_WIDTH, STEPPER_HEIGHT};
use crate::theme::{
    ArcanaThemeTokens, FONT_SIZE_BADGE, FONT_SIZE_BODY, FONT_SIZE_CODE, FONT_SIZE_META,
    MONO_FONT_FAMILY, SPACE_1, SPACE_2, SPACE_3,
};

impl TarotWorkspaceView {
    pub(crate) fn render_center_canvas(
        &self,
        t: &ArcanaThemeTokens,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let body: gpui::AnyElement = match self.layout.center_tab {
            CenterCanvasTab::FlowDag => {
                let mut row = div().flex().items_center().flex_wrap().gap(px(SPACE_3));
                for (idx, node) in self.dag_graph.nodes.iter().enumerate() {
                    let (border_col, dot_col) = match (&node.kind, node.status) {
                        (DagNodeKind::Agent, DagNodeStatus::Running) => {
                            (t.accent_gold, t.status_warning)
                        }
                        (DagNodeKind::Gate, _) => (t.accent_amethyst, t.accent_amethyst),
                        (_, DagNodeStatus::Passed) => (t.border_strong, t.status_success),
                        (_, DagNodeStatus::Failed) => (t.status_danger, t.status_danger),
                        _ => (t.border_subtle, t.text_muted),
                    };
                    let kind_tag = match &node.kind {
                        DagNodeKind::Trigger => "TRIGGER",
                        DagNodeKind::Agent => "AGENT",
                        DagNodeKind::Loop { max_iterations } => {
                            let _ = max_iterations;
                            "LOOP (max 3)"
                        }
                        DagNodeKind::Gate => "GATE",
                        DagNodeKind::Notify => "NOTIFY",
                    };
                    row = row.child(
                        div()
                            .w(px(164.0))
                            .p(px(SPACE_3))
                            .rounded(px(8.0))
                            .bg(gpui_rgb(t.bg_elevated))
                            .border_1()
                            .border_color(gpui_rgb(border_col))
                            .flex()
                            .flex_col()
                            .gap(px(SPACE_1))
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .justify_between()
                                    .child(
                                        div()
                                            .font_family(MONO_FONT_FAMILY)
                                            .text_size(px(FONT_SIZE_BADGE))
                                            .text_color(gpui_rgb(t.text_muted))
                                            .child(kind_tag),
                                    )
                                    .child(
                                        div()
                                            .text_size(px(FONT_SIZE_BADGE))
                                            .text_color(gpui_rgb(dot_col))
                                            .child("●"),
                                    ),
                            )
                            .child(
                                div()
                                    .text_size(px(FONT_SIZE_BODY))
                                    .text_color(gpui_rgb(t.text_primary))
                                    .child(node.label.clone()),
                            )
                            .child(
                                div()
                                    .font_family(MONO_FONT_FAMILY)
                                    .text_size(px(FONT_SIZE_BADGE))
                                    .text_color(gpui_rgb(t.text_secondary))
                                    .child(node.subtitle.clone()),
                            ),
                    );
                    if idx + 1 < self.dag_graph.nodes.len() {
                        row = row.child(
                            div()
                                .text_size(px(FONT_SIZE_BODY))
                                .text_color(gpui_rgb(t.text_muted))
                                .child("──▶"),
                        );
                    }
                }

                let validation_label = match self.dag_graph.validate() {
                    Ok(()) => "DAG validated (bounded retry loop, 0 unbounded cycles)".to_string(),
                    Err(e) => format!("DAG error: {e}"),
                };

                div()
                    .flex()
                    .flex_col()
                    .gap(px(SPACE_3))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .justify_between()
                            .child(
                                div()
                                    .text_size(px(FONT_SIZE_META))
                                    .text_color(gpui_rgb(t.accent_gold))
                                    .child(format!("Workflow: {}", self.dag_graph.flow_id)),
                            )
                            .child(
                                div()
                                    .font_family(MONO_FONT_FAMILY)
                                    .text_size(px(FONT_SIZE_BADGE))
                                    .text_color(gpui_rgb(t.status_success))
                                    .child(validation_label),
                            ),
                    )
                    .child(row)
                    .into_any_element()
            }
            CenterCanvasTab::Editor => {
                let syntax = if self.editor.has_syntax_errors() {
                    "Tree-sitter: syntax errors"
                } else {
                    "Tree-sitter: OK"
                };
                let lines: Vec<_> = self
                    .editor
                    .text()
                    .lines()
                    .enumerate()
                    .map(|(i, line)| {
                        let gutter = self
                            .editor
                            .gutter_marks
                            .iter()
                            .find(|m| m.line == i)
                            .map(|m| match m.kind {
                                GutterKind::Added => ("+", t.status_success),
                                GutterKind::Modified => ("~", t.status_warning),
                                GutterKind::Deleted => ("-", t.status_danger),
                            })
                            .unwrap_or((" ", t.text_muted));
                        let is_focused = self.focused_editor_line == Some(i + 1);
                        div()
                            .flex()
                            .items_center()
                            .bg(gpui_rgb(if is_focused { t.bg_hover } else { t.bg_editor }))
                            .font_family(MONO_FONT_FAMILY)
                            .text_size(px(FONT_SIZE_CODE))
                            .child(
                                div()
                                    .w(px(GUTTER_WIDTH))
                                    .flex()
                                    .justify_between()
                                    .pr(px(SPACE_2))
                                    .text_color(gpui_rgb(gutter.1))
                                    .child(gutter.0)
                                    .child(format!("{:>3}", i + 1)),
                            )
                            .child(
                                div()
                                    .text_color(gpui_rgb(t.text_primary))
                                    .child(line.to_string()),
                            )
                    })
                    .collect();

                div()
                    .flex()
                    .flex_col()
                    .gap(px(SPACE_2))
                    .child(
                        div()
                            .text_size(px(FONT_SIZE_META))
                            .text_color(gpui_rgb(t.status_success))
                            .child(format!("{} lines | {syntax}", self.editor.len_lines())),
                    )
                    .child(div().flex().flex_col().children(lines))
                    .into_any_element()
            }
            CenterCanvasTab::Spec => {
                let (done, total) = self.canvas.progress_counts();
                let stepper_items: Vec<_> = self
                    .canvas
                    .stepper
                    .iter()
                    .map(|step| {
                        div()
                            .px(px(SPACE_2))
                            .py(px(SPACE_1))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(t.bg_elevated))
                            .text_size(px(FONT_SIZE_META))
                            .text_color(gpui_rgb(if step.active {
                                t.accent_gold
                            } else {
                                t.text_secondary
                            }))
                            .child(format!("{}. {}", step.index, step.label))
                    })
                    .collect();
                let wave_cards: Vec<_> = self
                    .canvas
                    .waves
                    .iter()
                    .map(|w| {
                        div()
                            .p(px(SPACE_2))
                            .rounded(px(6.0))
                            .bg(gpui_rgb(t.bg_elevated))
                            .border_1()
                            .border_color(gpui_rgb(if w.unsatisfiable {
                                t.status_warning
                            } else {
                                t.border_subtle
                            }))
                            .child(format!(
                                "Wave {} ({} task(s)){}",
                                w.index,
                                w.tasks.len(),
                                if w.unsatisfiable {
                                    " — Sequential Fallback (Cycle)"
                                } else {
                                    ""
                                }
                            ))
                    })
                    .collect();

                div()
                    .flex()
                    .flex_col()
                    .gap(px(SPACE_3))
                    .child(
                        div()
                            .h(px(STEPPER_HEIGHT))
                            .flex()
                            .items_center()
                            .justify_between()
                            .px(px(SPACE_3))
                            .rounded(px(6.0))
                            .bg(gpui_rgb(t.bg_elevated))
                            .child(div().flex().gap(px(SPACE_2)).children(stepper_items))
                            .child(
                                div()
                                    .text_size(px(FONT_SIZE_META))
                                    .text_color(gpui_rgb(t.status_success))
                                    .child(format!("{done}/{total} done")),
                            ),
                    )
                    .children(wave_cards)
                    .into_any_element()
            }
            CenterCanvasTab::DiffReview => {
                let mut container = div().flex().flex_col().gap(px(SPACE_2)).child(
                    div()
                        .flex()
                        .items_center()
                        .justify_between()
                        .child(
                            div()
                                .text_size(px(FONT_SIZE_BODY))
                                .text_color(gpui_rgb(t.accent_gold))
                                .child(format!(
                                    "Hunk Review Stage — {} pending (Alt+J/K/A/R)",
                                    self.hunk_review.pending_count()
                                )),
                        )
                        .child(
                            div()
                                .flex()
                                .gap(px(SPACE_1))
                                .child(
                                    div()
                                        .id("accept-all-hunks")
                                        .px(px(SPACE_2))
                                        .py(px(SPACE_1))
                                        .rounded(px(4.0))
                                        .bg(gpui_rgb(t.status_success))
                                        .text_color(gpui_rgb(t.bg_canvas))
                                        .text_size(px(FONT_SIZE_BADGE))
                                        .cursor_pointer()
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.hunk_review.accept_all();
                                            cx.notify();
                                        }))
                                        .child("Accept All"),
                                )
                                .child(
                                    div()
                                        .id("reject-all-hunks")
                                        .px(px(SPACE_2))
                                        .py(px(SPACE_1))
                                        .rounded(px(4.0))
                                        .bg(gpui_rgb(t.status_danger))
                                        .text_size(px(FONT_SIZE_BADGE))
                                        .cursor_pointer()
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.hunk_review.reject_all();
                                            cx.notify();
                                        }))
                                        .child("Reject All"),
                                )
                                .child(
                                    div()
                                        .id("rewind-btn")
                                        .px(px(SPACE_2))
                                        .py(px(SPACE_1))
                                        .rounded(px(4.0))
                                        .bg(gpui_rgb(t.bg_hover))
                                        .text_size(px(FONT_SIZE_BADGE))
                                        .cursor_pointer()
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            this.trigger_rewind(cx);
                                        }))
                                        .child("/rewind"),
                                ),
                        ),
                );
                let mut flat_idx = 0usize;
                for file in &self.hunk_review.files {
                    let path = file.relative_path.clone();
                    container = container.child(
                        div()
                            .text_size(px(FONT_SIZE_META))
                            .text_color(gpui_rgb(t.text_secondary))
                            .child(format!("{path} [gate: {}]", file.gate.label())),
                    );
                    for hunk in &file.hunks {
                        let p_acc = path.clone();
                        let p_rej = path.clone();
                        let hid = hunk.hunk_id;
                        let is_focused = flat_idx == self.hunk_review.focused_index;
                        flat_idx += 1;
                        container = container.child(
                            div()
                                .flex()
                                .items_center()
                                .justify_between()
                                .p(px(SPACE_2))
                                .rounded(px(6.0))
                                .bg(gpui_rgb(t.bg_elevated))
                                .border_1()
                                .border_color(gpui_rgb(if is_focused {
                                    t.accent_gold
                                } else {
                                    t.border_subtle
                                }))
                                .child(
                                    div()
                                        .font_family(MONO_FONT_FAMILY)
                                        .text_size(px(FONT_SIZE_META))
                                        .child(format!("{} [{:?}]", hunk.header, hunk.resolution)),
                                )
                                .child(
                                    div()
                                        .flex()
                                        .gap(px(SPACE_1))
                                        .child(
                                            div()
                                                .id(gpui::SharedString::from(format!(
                                                    "acc-{path}-{hid}"
                                                )))
                                                .px(px(SPACE_2))
                                                .py(px(SPACE_1))
                                                .rounded(px(4.0))
                                                .bg(gpui_rgb(t.status_success))
                                                .text_color(gpui_rgb(t.bg_canvas))
                                                .text_size(px(FONT_SIZE_BADGE))
                                                .cursor_pointer()
                                                .on_click(cx.listener(move |this, _, _, cx| {
                                                    this.resolve_hunk(
                                                        p_acc.clone(),
                                                        hid,
                                                        HunkResolution::Accepted,
                                                        cx,
                                                    );
                                                }))
                                                .child("Accept"),
                                        )
                                        .child(
                                            div()
                                                .id(gpui::SharedString::from(format!(
                                                    "rej-{path}-{hid}"
                                                )))
                                                .px(px(SPACE_2))
                                                .py(px(SPACE_1))
                                                .rounded(px(4.0))
                                                .bg(gpui_rgb(t.status_danger))
                                                .text_size(px(FONT_SIZE_BADGE))
                                                .cursor_pointer()
                                                .on_click(cx.listener(move |this, _, _, cx| {
                                                    this.resolve_hunk(
                                                        p_rej.clone(),
                                                        hid,
                                                        HunkResolution::Rejected,
                                                        cx,
                                                    );
                                                }))
                                                .child("Reject"),
                                        ),
                                ),
                        );
                    }
                }
                container.into_any_element()
            }
        };

        let diff_label = format!("Diff ({})", self.hunk_review.pending_count());

        div()
            .flex()
            .flex_col()
            .flex_1()
            .h_full()
            .bg(gpui_rgb(t.bg_editor))
            .child(
                div()
                    .h(px(32.0))
                    .flex()
                    .items_center()
                    .gap(px(SPACE_2))
                    .px(px(SPACE_3))
                    .bg(gpui_rgb(t.bg_canvas))
                    .border_b_1()
                    .border_color(gpui_rgb(t.border_subtle))
                    .child(self.center_tab_btn(
                        "c-fl",
                        "DAG Canvas",
                        CenterCanvasTab::FlowDag,
                        t,
                        cx,
                    ))
                    .child(self.center_tab_btn("c-sp", "Spec/Design", CenterCanvasTab::Spec, t, cx))
                    .child(self.center_tab_btn(
                        "c-ed",
                        "src/auth/jwt.rs",
                        CenterCanvasTab::Editor,
                        t,
                        cx,
                    ))
                    .child(self.center_tab_btn(
                        "c-df",
                        diff_label,
                        CenterCanvasTab::DiffReview,
                        t,
                        cx,
                    )),
            )
            .child(
                div()
                    .id("center-canvas-scroll")
                    .flex_1()
                    .overflow_y_scroll()
                    .p(px(SPACE_3))
                    .child(body),
            )
    }

    fn center_tab_btn(
        &self,
        id: &'static str,
        label: impl Into<gpui::SharedString>,
        tab: CenterCanvasTab,
        t: &ArcanaThemeTokens,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let active = self.layout.center_tab == tab;
        div()
            .id(id)
            .h_full()
            .flex()
            .items_center()
            .px(px(SPACE_3))
            .border_b_2()
            .border_color(gpui_rgb(if active { t.accent_gold } else { t.bg_canvas }))
            .text_color(gpui_rgb(if active {
                t.text_primary
            } else {
                t.text_secondary
            }))
            .text_size(px(FONT_SIZE_META))
            .cursor_pointer()
            .on_click(cx.listener(move |this, _, _, cx| {
                this.layout.center_tab = tab;
                cx.notify();
            }))
            .child(label.into())
    }
}
