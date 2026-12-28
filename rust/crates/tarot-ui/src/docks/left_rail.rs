use gpui::{Context, IntoElement, div, prelude::*, px};

use crate::app::gpui_rgb;
use crate::app::workspace_view::TarotWorkspaceView;
use crate::layout::{CenterCanvasTab, LeftRailTab};
use crate::theme::{
    ArcanaThemeTokens, FONT_SIZE_BADGE, FONT_SIZE_BODY, FONT_SIZE_META, MONO_FONT_FAMILY, SPACE_1,
    SPACE_2,
};

impl TarotWorkspaceView {
    pub(crate) fn render_left_rail(
        &self,
        width: f32,
        t: &ArcanaThemeTokens,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let body: gpui::AnyElement = match self.layout.left_rail_tab {
            LeftRailTab::Files => {
                let mut col = div().flex().flex_col().gap(px(SPACE_1)).child(
                    div()
                        .text_size(px(FONT_SIZE_BADGE))
                        .text_color(gpui_rgb(t.text_muted))
                        .child("src/"),
                );
                for (idx, f) in self.workspace_files.iter().enumerate() {
                    let file_name = f.clone();
                    col = col.child(
                        div()
                            .id(gpui::SharedString::from(format!("rail-file-{idx}")))
                            .px(px(SPACE_2))
                            .py(px(SPACE_1))
                            .rounded(px(4.0))
                            .font_family(MONO_FONT_FAMILY)
                            .text_size(px(FONT_SIZE_META))
                            .text_color(gpui_rgb(t.text_primary))
                            .cursor_pointer()
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.open_workspace_file(&file_name, cx);
                            }))
                            .child(f.clone()),
                    );
                }
                col.into_any_element()
            }
            LeftRailTab::Specs => {
                let mut col = div().flex().flex_col().gap(px(SPACE_2)).child(
                    div()
                        .text_size(px(FONT_SIZE_BADGE))
                        .text_color(gpui_rgb(t.text_muted))
                        .child(".tarot/specs/"),
                );
                if let Some(ref spec) = self.canvas.active_spec {
                    col = col.child(
                        div()
                            .p(px(SPACE_2))
                            .rounded(px(6.0))
                            .bg(gpui_rgb(t.bg_editor))
                            .border_1()
                            .border_color(gpui_rgb(t.accent_gold))
                            .flex()
                            .flex_col()
                            .gap(px(SPACE_1))
                            .child(
                                div()
                                    .text_size(px(FONT_SIZE_BODY))
                                    .text_color(gpui_rgb(t.accent_gold))
                                    .child(spec.slug.clone()),
                            )
                            .child(
                                div()
                                    .text_size(px(FONT_SIZE_BADGE))
                                    .text_color(gpui_rgb(t.text_secondary))
                                    .child(format!(
                                        "{}/{} tasks · {} wave(s)",
                                        spec.task_summary.done,
                                        spec.task_summary.total,
                                        self.canvas.waves.len()
                                    )),
                            ),
                    );
                    for file in &spec.files {
                        let fname = file.clone();
                        col = col.child(
                            div()
                                .id(gpui::SharedString::from(format!("spec-file-{fname}")))
                                .px(px(SPACE_2))
                                .py(px(SPACE_1))
                                .rounded(px(4.0))
                                .bg(gpui_rgb(t.bg_editor))
                                .font_family(MONO_FONT_FAMILY)
                                .text_size(px(FONT_SIZE_META))
                                .cursor_pointer()
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.layout.center_tab = CenterCanvasTab::Spec;
                                    cx.notify();
                                }))
                                .child(file.clone()),
                        );
                    }
                } else {
                    col = col.child(
                        div()
                            .text_size(px(FONT_SIZE_META))
                            .text_color(gpui_rgb(t.text_muted))
                            .child("No active .tarot/specs/ found."),
                    );
                }
                col.into_any_element()
            }
            LeftRailTab::Flows => div()
                .flex()
                .flex_col()
                .gap(px(SPACE_2))
                .child(
                    div()
                        .text_size(px(FONT_SIZE_BADGE))
                        .text_color(gpui_rgb(t.text_muted))
                        .child(".tarot/flows/"),
                )
                .child(
                    div()
                        .id("open-flow-canvas")
                        .p(px(SPACE_2))
                        .rounded(px(6.0))
                        .bg(gpui_rgb(t.bg_editor))
                        .border_1()
                        .border_color(gpui_rgb(t.accent_amethyst))
                        .flex()
                        .flex_col()
                        .gap(px(SPACE_1))
                        .cursor_pointer()
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.layout.center_tab = CenterCanvasTab::FlowDag;
                            cx.notify();
                        }))
                        .child(
                            div()
                                .font_family(MONO_FONT_FAMILY)
                                .text_size(px(FONT_SIZE_META))
                                .text_color(gpui_rgb(t.accent_amethyst))
                                .child(self.dag_graph.flow_id.clone()),
                        )
                        .child(
                            div()
                                .text_size(px(FONT_SIZE_BADGE))
                                .text_color(gpui_rgb(t.text_secondary))
                                .child(format!("{} typed nodes", self.dag_graph.nodes.len())),
                        ),
                )
                .into_any_element(),
        };

        div()
            .w(px(width))
            .h_full()
            .flex()
            .flex_col()
            .bg(gpui_rgb(t.bg_canvas))
            .border_r_1()
            .border_color(gpui_rgb(t.border_subtle))
            .child(
                div()
                    .flex()
                    .gap(px(SPACE_1))
                    .p(px(SPACE_2))
                    .border_b_1()
                    .border_color(gpui_rgb(t.border_subtle))
                    .child(self.rail_tab_btn("rail-files", "Files", LeftRailTab::Files, t, cx))
                    .child(self.rail_tab_btn("rail-specs", "Specs", LeftRailTab::Specs, t, cx))
                    .child(self.rail_tab_btn("rail-flows", "Flows", LeftRailTab::Flows, t, cx)),
            )
            .child(
                div()
                    .id("left-rail-scroll")
                    .flex_1()
                    .overflow_y_scroll()
                    .p(px(SPACE_2))
                    .child(body),
            )
    }

    fn rail_tab_btn(
        &self,
        id: &'static str,
        label: &'static str,
        tab: LeftRailTab,
        t: &ArcanaThemeTokens,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let active = self.layout.left_rail_tab == tab;
        div()
            .id(id)
            .flex_1()
            .px(px(SPACE_2))
            .py(px(SPACE_1))
            .rounded(px(4.0))
            .bg(gpui_rgb(if active { t.bg_elevated } else { t.bg_canvas }))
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
            .text_size(px(FONT_SIZE_BADGE))
            .cursor_pointer()
            .on_click(cx.listener(move |this, _, _, cx| {
                this.layout.left_rail_tab = tab;
                cx.notify();
            }))
            .child(label)
    }
}
