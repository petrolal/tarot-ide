use gpui::{Context, IntoElement, div, prelude::*, px};

use crate::app::gpui_rgb;
use crate::app::workspace_view::TarotWorkspaceView;
use crate::canvas::{GutterKind, HunkResolution};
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
            CenterCanvasTab::FlowDag => div()
                .flex()
                .flex_col()
                .gap(px(SPACE_3))
                .p(px(SPACE_3))
                .rounded(px(6.0))
                .bg(gpui_rgb(t.bg_elevated))
                .border_1()
                .border_color(gpui_rgb(t.accent_amethyst))
                .child(
                    div()
                        .text_size(px(FONT_SIZE_BODY))
                        .text_color(gpui_rgb(t.accent_amethyst))
                        .child("AI Dev Control Plane — Flow DAG Canvas"),
                )
                .child(
                    div()
                        .text_size(px(FONT_SIZE_META))
                        .text_color(gpui_rgb(t.text_secondary))
                        .child("Extension point for visual DAG workflows (tarot-protocol::workflows) and system-of-record object registries."),
                )
                .into_any_element(),
        };

        div()
            .flex()
            .flex_col()
            .flex_1()
            .h_full()
            .bg(gpui_rgb(t.bg_editor))
            .child(
                div()
                    .flex()
                    .gap(px(SPACE_1))
                    .px(px(SPACE_3))
                    .py(px(SPACE_1))
                    .bg(gpui_rgb(t.bg_canvas))
                    .border_b_1()
                    .border_color(gpui_rgb(t.border_subtle))
                    .child(self.center_tab_btn(
                        "c-ed",
                        "Editor (Ctrl+1)",
                        CenterCanvasTab::Editor,
                        t,
                        cx,
                    ))
                    .child(self.center_tab_btn(
                        "c-sp",
                        "Spec (Ctrl+2)",
                        CenterCanvasTab::Spec,
                        t,
                        cx,
                    ))
                    .child(self.center_tab_btn(
                        "c-df",
                        "Diff / Hunk Review (Ctrl+3)",
                        CenterCanvasTab::DiffReview,
                        t,
                        cx,
                    ))
                    .child(self.center_tab_btn(
                        "c-fl",
                        "Flow DAG (Ctrl+4)",
                        CenterCanvasTab::FlowDag,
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
        label: &'static str,
        tab: CenterCanvasTab,
        t: &ArcanaThemeTokens,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let active = self.layout.center_tab == tab;
        div()
            .id(id)
            .px(px(SPACE_3))
            .py(px(SPACE_1))
            .rounded(px(4.0))
            .bg(gpui_rgb(if active { t.bg_editor } else { t.bg_elevated }))
            .border_1()
            .border_color(gpui_rgb(if active {
                t.accent_gold
            } else {
                t.border_subtle
            }))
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
            .child(label)
    }
}
