use gpui::{Context, IntoElement, div, prelude::*, px};
use tarot_protocol::permissions::{Capability, Effect};

use crate::app::gpui_rgb;
use crate::app::workspace_view::TarotWorkspaceView;
use crate::layout::zed_layout::BottomDockTab;
use crate::theme::{
    ArcanaThemeTokens, FONT_SIZE_BADGE, FONT_SIZE_CODE, FONT_SIZE_META, MONO_FONT_FAMILY, SPACE_1,
    SPACE_2, SPACE_3,
};

impl TarotWorkspaceView {
    pub(crate) fn render_bottom_dock(
        &self,
        height: f32,
        t: &ArcanaThemeTokens,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let body: gpui::AnyElement = match self.layout.bottom_dock_tab {
            BottomDockTab::Terminal => div()
                .flex()
                .flex_col()
                .gap(px(SPACE_2))
                .child(
                    div()
                        .flex()
                        .gap(px(SPACE_2))
                        .child(
                            div()
                                .id("pty-run-btn")
                                .px(px(SPACE_2))
                                .py(px(SPACE_1))
                                .rounded(px(4.0))
                                .bg(gpui_rgb(t.accent_amethyst))
                                .text_color(gpui_rgb(t.bg_canvas))
                                .text_size(px(FONT_SIZE_BADGE))
                                .cursor_pointer()
                                .on_click(cx.listener(Self::run_sample_pty))
                                .child("Run git status"),
                        )
                        .child(
                            div()
                                .id("pty-capture-btn")
                                .px(px(SPACE_2))
                                .py(px(SPACE_1))
                                .rounded(px(4.0))
                                .bg(gpui_rgb(t.bg_editor))
                                .border_1()
                                .border_color(gpui_rgb(t.accent_gold))
                                .text_size(px(FONT_SIZE_BADGE))
                                .cursor_pointer()
                                .on_click(cx.listener(Self::capture_terminal_to_composer))
                                .child("Capture #terminal Tail"),
                        ),
                )
                .child(
                    div()
                        .font_family(MONO_FONT_FAMILY)
                        .text_size(px(FONT_SIZE_CODE))
                        .child(self.terminal.capture_tail(12)),
                )
                .into_any_element(),
            BottomDockTab::Verification => {
                let mut col = div().flex().flex_col().gap(px(SPACE_2));
                if self.thread.verification_cards.is_empty() {
                    col = col.child(
                        div()
                            .text_size(px(FONT_SIZE_META))
                            .text_color(gpui_rgb(t.text_muted))
                            .child("No verification runs yet."),
                    );
                } else {
                    for v in &self.thread.verification_cards {
                        let status_col = if v.passed {
                            t.status_success
                        } else {
                            t.status_danger
                        };
                        let mut card = div()
                            .p(px(SPACE_2))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(t.bg_editor))
                            .border_1()
                            .border_color(gpui_rgb(status_col))
                            .child(format!(
                                "Verification ({}): {} — {}",
                                v.runner,
                                if v.passed { "PASSED" } else { "FAILED" },
                                v.summary
                            ));
                        for (di, d) in v.diagnostics.iter().enumerate() {
                            let line = d.line;
                            card = card.child(
                                div()
                                    .id(gpui::SharedString::from(format!("bdiag-{}-{di}", v.id)))
                                    .text_size(px(FONT_SIZE_META))
                                    .text_color(gpui_rgb(t.status_info))
                                    .cursor_pointer()
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.jump_to_editor_line(line, cx);
                                    }))
                                    .child(format!("-> {}:{} {}", d.file_path, d.line, d.message)),
                            );
                        }
                        col = col.child(card);
                    }
                }
                col.into_any_element()
            }
            BottomDockTab::McpLogs => {
                let mut col = div().flex().flex_col().gap(px(SPACE_2));
                for svc in &self.services.services {
                    let lat = svc
                        .healthcheck_latency_ms
                        .map(|ms| format!("{ms}ms"))
                        .unwrap_or_else(|| "-".into());
                    col = col.child(
                        div()
                            .p(px(SPACE_2))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(t.bg_editor))
                            .flex()
                            .flex_col()
                            .gap(px(SPACE_1))
                            .child(format!("{} [{}] ({lat})", svc.name, svc.status.label()))
                            .child(
                                div()
                                    .font_family(MONO_FONT_FAMILY)
                                    .text_size(px(FONT_SIZE_META))
                                    .text_color(gpui_rgb(t.text_secondary))
                                    .child(svc.capture_logs_tail(6)),
                            ),
                    );
                }
                for (idx, entry) in self.services.mcp_entries.iter().enumerate() {
                    let tool = entry.label.clone();
                    col = col.child(
                        div()
                            .p(px(SPACE_2))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(t.bg_editor))
                            .flex()
                            .items_center()
                            .justify_between()
                            .child(format!("{} · {}", entry.server_name, entry.label))
                            .child(
                                div()
                                    .id(gpui::SharedString::from(format!("mcp-inspect-{idx}")))
                                    .px(px(SPACE_2))
                                    .py(px(2.0))
                                    .rounded(px(4.0))
                                    .bg(gpui_rgb(t.bg_hover))
                                    .text_size(px(FONT_SIZE_BADGE))
                                    .cursor_pointer()
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        let eff = this.services.inspect_mcp_resource(&tool, &[]);
                                        if matches!(eff, Effect::Ask | Effect::Deny) {
                                            let id = format!(
                                                "mcp-pol-{}",
                                                this.thread.policy_cards.len() + 1
                                            );
                                            this.thread.evaluate_and_record_policy(
                                                id,
                                                Capability::Mcp,
                                                tool.clone(),
                                                &[],
                                            );
                                        }
                                        cx.notify();
                                    }))
                                    .child("Inspect"),
                            ),
                    );
                }
                col.into_any_element()
            }
        };

        div()
            .h(px(height))
            .flex()
            .flex_col()
            .bg(gpui_rgb(t.bg_editor))
            .border_t_1()
            .border_color(gpui_rgb(t.border_subtle))
            .child(
                div()
                    .h(px(32.0))
                    .flex()
                    .items_center()
                    .justify_between()
                    .px(px(SPACE_3))
                    .bg(gpui_rgb(t.bg_canvas))
                    .border_b_1()
                    .border_color(gpui_rgb(t.border_subtle))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(SPACE_2))
                            .child(self.bottom_tab_btn(
                                "b-term",
                                "Terminal",
                                BottomDockTab::Terminal,
                                t,
                                cx,
                            ))
                            .child(self.bottom_tab_btn(
                                "b-ver",
                                "Verification / Tests",
                                BottomDockTab::Verification,
                                t,
                                cx,
                            ))
                            .child(self.bottom_tab_btn(
                                "b-mcp",
                                "MCP & Logs",
                                BottomDockTab::McpLogs,
                                t,
                                cx,
                            )),
                    )
                    .child(
                        div()
                            .id("bd-collapse")
                            .text_size(px(FONT_SIZE_BADGE))
                            .text_color(gpui_rgb(t.text_muted))
                            .cursor_pointer()
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.layout.toggle_bottom_dock();
                                cx.notify();
                            }))
                            .child("⌄"),
                    ),
            )
            .child(
                div()
                    .id("bottom-dock-scroll")
                    .flex_1()
                    .overflow_y_scroll()
                    .p(px(SPACE_2))
                    .child(body),
            )
    }

    fn bottom_tab_btn(
        &self,
        id: &'static str,
        label: &'static str,
        tab: BottomDockTab,
        t: &ArcanaThemeTokens,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let active = self.layout.bottom_dock_tab == tab;
        div()
            .id(id)
            .px(px(SPACE_2))
            .py(px(2.0))
            .rounded(px(4.0))
            .bg(gpui_rgb(if active {
                t.accent_amethyst
            } else {
                t.bg_editor
            }))
            .text_color(gpui_rgb(if active {
                t.bg_canvas
            } else {
                t.text_secondary
            }))
            .text_size(px(FONT_SIZE_BADGE))
            .cursor_pointer()
            .on_click(cx.listener(move |this, _, _, cx| {
                this.layout.bottom_dock_tab = tab;
                cx.notify();
            }))
            .child(label)
    }
}
