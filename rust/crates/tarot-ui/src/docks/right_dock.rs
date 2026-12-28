use gpui::{Context, IntoElement, div, prelude::*, px};
use tarot_protocol::permissions::Effect;

use crate::agent::{PolicyResolution, autocomplete_slash_commands};
use crate::app::gpui_rgb;
use crate::app::workspace_view::TarotWorkspaceView;
use crate::layout::CenterCanvasTab;
use crate::theme::{
    ArcanaThemeTokens, FONT_SIZE_BADGE, FONT_SIZE_BODY, FONT_SIZE_META, MONO_FONT_FAMILY, SPACE_1,
    SPACE_2, SPACE_3,
};

impl TarotWorkspaceView {
    pub(crate) fn render_right_dock(
        &self,
        width: f32,
        t: &ArcanaThemeTokens,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let mut thread_items: Vec<gpui::AnyElement> = Vec::new();
        if self.thread.messages.is_empty() && self.thread.policy_cards.is_empty() {
            thread_items.push(
                div()
                    .text_size(px(FONT_SIZE_BODY))
                    .text_color(gpui_rgb(t.text_muted))
                    .child("Agent Thread ready. Type below and press Enter.")
                    .into_any_element(),
            );
        } else {
            for m in &self.thread.messages {
                let mut card = div()
                    .p(px(SPACE_2))
                    .rounded(px(6.0))
                    .bg(gpui_rgb(t.bg_editor))
                    .border_1()
                    .border_color(gpui_rgb(t.border_subtle))
                    .flex()
                    .flex_col()
                    .gap(px(SPACE_1))
                    .child(
                        div()
                            .text_size(px(FONT_SIZE_BODY))
                            .text_color(gpui_rgb(t.text_primary))
                            .child(format!("[{}] {}", m.id, m.content)),
                    );

                if let Some(ref thought) = m.thought {
                    let msg_id = m.id.clone();
                    let expanded = self.thread.expanded_thoughts.contains(&msg_id);
                    let preview = if expanded {
                        thought.clone()
                    } else {
                        "Thought (click to expand)".to_string()
                    };
                    card = card.child(
                        div()
                            .id(gpui::SharedString::from(format!("thought-{}", m.id)))
                            .pl(px(SPACE_2))
                            .py(px(SPACE_1))
                            .border_l_2()
                            .border_color(gpui_rgb(t.accent_amethyst))
                            .text_size(px(FONT_SIZE_META))
                            .text_color(gpui_rgb(t.text_secondary))
                            .cursor_pointer()
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.thread.toggle_thought(&msg_id);
                                cx.notify();
                            }))
                            .child(preview),
                    );
                }

                if let Some(tools) = self.thread.tool_rows.get(&m.id) {
                    for (idx, tool) in tools.iter().enumerate() {
                        let key = format!("{}-{}", m.id, idx);
                        let key_click = key.clone();
                        let expanded = self.thread.expanded_tools.contains(&key);
                        let detail = if expanded {
                            format!(
                                "{} [{:?}] in={} out={}",
                                tool.name,
                                tool.status,
                                tool.input
                                    .as_ref()
                                    .map(|v| v.to_string())
                                    .unwrap_or_default(),
                                tool.output.as_deref().unwrap_or("")
                            )
                        } else {
                            format!("⚙ {} [{:?}]", tool.name, tool.status)
                        };
                        card = card.child(
                            div()
                                .id(gpui::SharedString::from(format!("tool-{key}")))
                                .px(px(SPACE_2))
                                .py(px(SPACE_1))
                                .rounded(px(4.0))
                                .bg(gpui_rgb(t.bg_elevated))
                                .font_family(MONO_FONT_FAMILY)
                                .text_size(px(FONT_SIZE_BADGE))
                                .text_color(gpui_rgb(t.text_secondary))
                                .cursor_pointer()
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.thread.toggle_tool(&key_click);
                                    cx.notify();
                                }))
                                .child(detail),
                        );
                    }
                }
                thread_items.push(card.into_any_element());
            }

            for p in &self.thread.policy_cards {
                let card_id_allow = p.id.clone();
                let card_id_deny = p.id.clone();
                let is_deny = p.effect == Effect::Deny;
                let mut actions = div()
                    .flex()
                    .gap(px(SPACE_1))
                    .child(
                        div()
                            .id(gpui::SharedString::from(format!("pol-deny-{}", p.id)))
                            .px(px(SPACE_2))
                            .py(px(2.0))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(t.status_danger))
                            .text_size(px(FONT_SIZE_BADGE))
                            .cursor_pointer()
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.thread.resolve_policy_card(&card_id_deny, false);
                                cx.notify();
                            }))
                            .child("Deny"),
                    )
                    .child(
                        div()
                            .id(gpui::SharedString::from(format!("pol-diff-{}", p.id)))
                            .px(px(SPACE_2))
                            .py(px(2.0))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(t.bg_hover))
                            .text_size(px(FONT_SIZE_BADGE))
                            .cursor_pointer()
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.layout.center_tab = CenterCanvasTab::DiffReview;
                                cx.notify();
                            }))
                            .child("Diff"),
                    );
                if !is_deny && p.resolution == PolicyResolution::Pending {
                    actions = actions.child(
                        div()
                            .id(gpui::SharedString::from(format!("pol-allow-{}", p.id)))
                            .px(px(SPACE_2))
                            .py(px(2.0))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(t.status_success))
                            .text_color(gpui_rgb(t.bg_canvas))
                            .text_size(px(FONT_SIZE_BADGE))
                            .cursor_pointer()
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.thread.resolve_policy_card(&card_id_allow, true);
                                cx.notify();
                            }))
                            .child("Allow Once"),
                    );
                }
                thread_items.push(
                    div()
                        .p(px(SPACE_2))
                        .rounded(px(6.0))
                        .bg(gpui_rgb(t.bg_editor))
                        .border_1()
                        .border_color(gpui_rgb(if is_deny {
                            t.status_danger
                        } else {
                            t.status_warning
                        }))
                        .flex()
                        .flex_col()
                        .gap(px(SPACE_1))
                        .child(
                            div()
                                .text_size(px(FONT_SIZE_BADGE))
                                .text_color(gpui_rgb(t.text_primary))
                                .child(format!(
                                    "policyEngine [{:?}] {:?} -> {} ({:?})",
                                    p.effect, p.capability, p.target, p.resolution
                                )),
                        )
                        .child(actions)
                        .into_any_element(),
                );
            }
        }

        let mention_badges: Vec<_> = self
            .composer
            .mentions
            .iter()
            .map(|chip| {
                div()
                    .px(px(SPACE_2))
                    .py(px(2.0))
                    .rounded(px(4.0))
                    .bg(gpui_rgb(t.accent_amethyst))
                    .text_color(gpui_rgb(t.bg_canvas))
                    .text_size(px(FONT_SIZE_BADGE))
                    .child(chip.label())
            })
            .collect();

        let slash_chips: Vec<_> = autocomplete_slash_commands(&self.composer.text)
            .into_iter()
            .map(|cmd| {
                div()
                    .px(px(SPACE_2))
                    .py(px(2.0))
                    .rounded(px(4.0))
                    .bg(gpui_rgb(t.bg_hover))
                    .text_size(px(FONT_SIZE_BADGE))
                    .text_color(gpui_rgb(t.accent_gold))
                    .child(cmd)
            })
            .collect();

        div()
            .w(px(width))
            .h_full()
            .flex()
            .flex_col()
            .bg(gpui_rgb(t.bg_elevated))
            .border_l_1()
            .border_color(gpui_rgb(t.border_subtle))
            .child(
                div()
                    .px(px(SPACE_3))
                    .py(px(SPACE_2))
                    .border_b_1()
                    .border_color(gpui_rgb(t.border_subtle))
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .text_size(px(FONT_SIZE_META))
                            .text_color(gpui_rgb(t.accent_gold))
                            .child("Agent Thread"),
                    )
                    .child(
                        div()
                            .text_size(px(FONT_SIZE_BADGE))
                            .text_color(gpui_rgb(t.text_secondary))
                            .child(self.thread.active_agent_id.clone()),
                    ),
            )
            .child(
                div()
                    .id("right-dock-thread")
                    .flex()
                    .flex_col()
                    .flex_1()
                    .overflow_y_scroll()
                    .p(px(SPACE_2))
                    .gap(px(SPACE_2))
                    .children(thread_items),
            )
            .child(
                div()
                    .p(px(SPACE_2))
                    .border_t_1()
                    .border_color(gpui_rgb(t.border_subtle))
                    .flex()
                    .flex_col()
                    .gap(px(SPACE_1))
                    .child(div().flex().gap(px(SPACE_1)).children(mention_badges))
                    .child(div().flex().gap(px(SPACE_1)).children(slash_chips))
                    .child(
                        div()
                            .p(px(SPACE_2))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(t.bg_editor))
                            .border_1()
                            .border_color(gpui_rgb(t.border_strong))
                            .text_size(px(FONT_SIZE_META))
                            .text_color(gpui_rgb(if self.composer.text.is_empty() {
                                t.text_muted
                            } else {
                                t.text_primary
                            }))
                            .child(if self.composer.text.is_empty() {
                                "Prompt (#spec #diff #url:https://...) or /review...".to_string()
                            } else {
                                self.composer.text.clone()
                            }),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_wrap()
                            .gap(px(SPACE_1))
                            .child(
                                div()
                                    .id("sel-agent")
                                    .px(px(SPACE_2))
                                    .py(px(2.0))
                                    .rounded(px(4.0))
                                    .bg(gpui_rgb(t.bg_editor))
                                    .text_size(px(FONT_SIZE_BADGE))
                                    .cursor_pointer()
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        this.thread.cycle_agent();
                                        cx.notify();
                                    }))
                                    .child(self.thread.active_agent_id.clone()),
                            )
                            .child(
                                div()
                                    .id("sel-mode")
                                    .px(px(SPACE_2))
                                    .py(px(2.0))
                                    .rounded(px(4.0))
                                    .bg(gpui_rgb(t.bg_editor))
                                    .text_size(px(FONT_SIZE_BADGE))
                                    .cursor_pointer()
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        this.thread.cycle_mode();
                                        cx.notify();
                                    }))
                                    .child(format!("{:?}", self.thread.mode)),
                            )
                            .child(
                                div()
                                    .id("sel-autonomy")
                                    .px(px(SPACE_2))
                                    .py(px(2.0))
                                    .rounded(px(4.0))
                                    .bg(gpui_rgb(t.bg_editor))
                                    .text_size(px(FONT_SIZE_BADGE))
                                    .cursor_pointer()
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        this.thread.cycle_autonomy();
                                        cx.notify();
                                    }))
                                    .child(format!("{:?}", self.thread.autonomy)),
                            ),
                    ),
            )
    }
}
