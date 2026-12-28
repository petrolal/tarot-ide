use gpui::{IntoElement, div, prelude::*, px};

use crate::app::gpui_rgb;
use crate::app::workspace_view::TarotWorkspaceView;
use crate::layout::STATUS_BAR_HEIGHT;
use crate::theme::{ArcanaThemeTokens, FONT_SIZE_BADGE, SPACE_2, SPACE_3, ThemeMode};

impl TarotWorkspaceView {
    pub(crate) fn render_status_bar(&self, t: &ArcanaThemeTokens) -> impl IntoElement {
        let (done, total) = self.canvas.progress_counts();
        let (errors, warnings) = self.diagnostics.total_counts();
        let theme_label = match self.theme_mode {
            ThemeMode::ArcanaDark => "Tarot Arcana Dark",
            ThemeMode::ArcanaLight => "Tarot Arcana Light",
        };

        div()
            .h(px(STATUS_BAR_HEIGHT))
            .flex()
            .items_center()
            .justify_between()
            .px(px(SPACE_3))
            .bg(gpui_rgb(t.bg_canvas))
            .border_t_1()
            .border_color(gpui_rgb(t.border_subtle))
            .text_size(px(FONT_SIZE_BADGE))
            .text_color(gpui_rgb(t.text_secondary))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(SPACE_3))
                    .child(
                        div()
                            .text_color(gpui_rgb(t.status_success))
                            .child("● Ready"),
                    )
                    .child(div().child(theme_label))
                    .child(div().text_color(gpui_rgb(t.accent_gold)).child(format!(
                        "Wave {} ({done}/{total})",
                        self.canvas.current_wave_number()
                    )))
                    .child(
                        div()
                            .text_color(gpui_rgb(if errors > 0 {
                                t.status_danger
                            } else {
                                t.text_secondary
                            }))
                            .child(format!("{errors} errors")),
                    )
                    .child(
                        div()
                            .text_color(gpui_rgb(if warnings > 0 {
                                t.status_warning
                            } else {
                                t.text_secondary
                            }))
                            .child(format!("{warnings} warn")),
                    ),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(SPACE_2))
                    .text_color(gpui_rgb(t.text_muted))
                    .child("gpui · 60fps"),
            )
    }
}
