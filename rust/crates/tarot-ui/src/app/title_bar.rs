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
        let breadcrumb = match self.layout.center_tab {
            CenterCanvasTab::FlowDag => "spec/auth-oauth2 · v3".to_string(),
            _ => self
                .canvas
                .active_spec
                .as_ref()
                .map(|s| format!("spec/{} · v3", s.slug))
                .unwrap_or_else(|| "No active spec".to_string()),
        };

        let trust_badge = if self.is_safe_mode {
            ("Safe Mode", t.status_warning)
        } else {
            ("Safe Mode: Trusted", t.status_success)
        };
        let theme_label = match self.theme_mode {
            ThemeMode::ArcanaDark => "☾ Dark",
            ThemeMode::ArcanaLight => "☀ Light",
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
                            .child(self.git_branch.clone()),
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
                    .id("palette-toggle")
                    .px(px(SPACE_3))
                    .py(px(SPACE_1))
                    .rounded(px(4.0))
                    .bg(gpui_rgb(t.bg_elevated))
                    .border_1()
                    .border_color(gpui_rgb(t.border_strong))
                    .text_size(px(FONT_SIZE_META))
                    .text_color(gpui_rgb(t.text_muted))
                    .cursor_pointer()
                    .on_click(cx.listener(Self::toggle_palette))
                    .child("Ctrl+P · Search commands, specs, files..."),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(SPACE_2))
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
                            .id("theme-toggle")
                            .px(px(SPACE_2))
                            .py(px(SPACE_1))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(t.bg_elevated))
                            .border_1()
                            .border_color(gpui_rgb(t.border_subtle))
                            .text_color(gpui_rgb(t.text_primary))
                            .text_size(px(FONT_SIZE_BADGE))
                            .cursor_pointer()
                            .on_click(cx.listener(Self::toggle_theme))
                            .child(theme_label),
                    ),
            )
    }
}
