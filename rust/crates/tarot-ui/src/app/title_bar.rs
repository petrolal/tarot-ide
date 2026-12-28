use gpui::{Context, IntoElement, div, prelude::*, px};

use crate::app::gpui_rgb;
use crate::app::workspace_view::TarotWorkspaceView;
use crate::layout::{CenterCanvasTab, TITLE_BAR_HEIGHT};
use crate::theme::{
    ArcanaThemeTokens, FONT_SIZE_BADGE, FONT_SIZE_BODY, FONT_SIZE_META, SPACE_1, SPACE_2, SPACE_3,
    ThemeMode,
};

impl TarotWorkspaceView {
    pub(crate) fn render_title_bar(
        &self,
        t: &ArcanaThemeTokens,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let (done, total) = self.canvas.progress_counts();
        let wave_num = self.canvas.current_wave_number();
        let breadcrumb = match self.layout.center_tab {
            CenterCanvasTab::FlowDag => "Flow DAG (preview)".to_string(),
            _ => self
                .canvas
                .active_spec
                .as_ref()
                .map(|s| format!("{} · {done}/{total} · Wave {wave_num}", s.slug))
                .unwrap_or_else(|| format!("No Spec · {done}/{total} · Wave {wave_num}")),
        };

        let trust_badge = if self.is_safe_mode {
            ("Safe Mode", t.status_warning)
        } else {
            ("Trusted", t.status_success)
        };
        let theme_label = match self.theme_mode {
            ThemeMode::ArcanaDark => "Arcana Dark",
            ThemeMode::ArcanaLight => "Arcana Light",
        };

        div()
            .h(px(TITLE_BAR_HEIGHT))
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
                    .gap(px(SPACE_3))
                    .child(
                        div()
                            .text_size(px(FONT_SIZE_BODY))
                            .text_color(gpui_rgb(t.accent_gold))
                            .child("✦ Tarot"),
                    )
                    .child(
                        div()
                            .px(px(SPACE_2))
                            .py(px(2.0))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(t.bg_elevated))
                            .border_1()
                            .border_color(gpui_rgb(t.border_subtle))
                            .text_size(px(FONT_SIZE_BADGE))
                            .text_color(gpui_rgb(t.text_secondary))
                            .child(format!("git:{}", self.git_branch)),
                    )
                    .child(
                        div()
                            .text_size(px(FONT_SIZE_META))
                            .text_color(gpui_rgb(t.text_secondary))
                            .child(breadcrumb),
                    ),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(SPACE_2))
                    .child(
                        div()
                            .id("toggle-left-rail")
                            .px(px(SPACE_2))
                            .py(px(2.0))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(if self.layout.left_rail_open {
                                t.bg_hover
                            } else {
                                t.bg_elevated
                            }))
                            .border_1()
                            .border_color(gpui_rgb(t.border_subtle))
                            .text_size(px(FONT_SIZE_BADGE))
                            .cursor_pointer()
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.layout.toggle_left_rail();
                                cx.notify();
                            }))
                            .child("Rail"),
                    )
                    .child(
                        div()
                            .id("toggle-bottom-dock")
                            .px(px(SPACE_2))
                            .py(px(2.0))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(if self.layout.bottom_dock_open {
                                t.bg_hover
                            } else {
                                t.bg_elevated
                            }))
                            .border_1()
                            .border_color(gpui_rgb(t.border_subtle))
                            .text_size(px(FONT_SIZE_BADGE))
                            .cursor_pointer()
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.layout.toggle_bottom_dock();
                                cx.notify();
                            }))
                            .child("Panel"),
                    )
                    .child(
                        div()
                            .id("toggle-right-dock")
                            .px(px(SPACE_2))
                            .py(px(2.0))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(if self.layout.right_dock_open {
                                t.bg_hover
                            } else {
                                t.bg_elevated
                            }))
                            .border_1()
                            .border_color(gpui_rgb(t.border_subtle))
                            .text_size(px(FONT_SIZE_BADGE))
                            .cursor_pointer()
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.layout.toggle_right_dock();
                                cx.notify();
                            }))
                            .child("Agent"),
                    )
                    .child(
                        div()
                            .px(px(SPACE_2))
                            .py(px(2.0))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(t.bg_editor))
                            .border_1()
                            .border_color(gpui_rgb(trust_badge.1))
                            .text_size(px(FONT_SIZE_BADGE))
                            .text_color(gpui_rgb(trust_badge.1))
                            .child(trust_badge.0),
                    )
                    .child(
                        div()
                            .id("palette-toggle")
                            .px(px(SPACE_2))
                            .py(px(SPACE_1))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(t.bg_elevated))
                            .border_1()
                            .border_color(gpui_rgb(t.border_strong))
                            .text_size(px(FONT_SIZE_BADGE))
                            .cursor_pointer()
                            .on_click(cx.listener(Self::toggle_palette))
                            .child("Ctrl+P"),
                    )
                    .child(
                        div()
                            .id("theme-toggle")
                            .px(px(SPACE_2))
                            .py(px(SPACE_1))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(t.accent_amethyst))
                            .text_color(gpui_rgb(t.bg_canvas))
                            .text_size(px(FONT_SIZE_BADGE))
                            .cursor_pointer()
                            .on_click(cx.listener(Self::toggle_theme))
                            .child(theme_label),
                    ),
            )
    }
}
