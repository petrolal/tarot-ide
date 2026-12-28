use gpui::{Context, IntoElement, div, prelude::*, px};
use tarot_protocol::permissions::Effect;

use crate::agent::{PolicyResolution, autocomplete_slash_commands};
use crate::app::gpui_rgb;
use crate::app::workspace_view::TarotWorkspaceView;
use crate::layout::{CenterCanvasTab, RightDockTab};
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
        let (_errs, warns) = self.diagnostics.total_counts();
        let mut thread_items: Vec<gpui::AnyElement> = Vec::new();

        if warns > 0 {
            thread_items.push(
                div()
                    .px(px(SPACE_2))
                    .py(px(SPACE_1))
                    .rounded(px(4.0))
                    .bg(gpui_rgb(t.bg_elevated))
                    .border_1()
                    .border_color(gpui_rgb(t.status_warning))
                    .text_size(px(FONT_SIZE_BADGE))
                    .text_color(gpui_rgb(t.status_warning))
                    .child(format!("⚠ LSP: {warns} warning(s)"))
                    .into_any_element(),
            );
        }

        if self.thread.messages.is_empty() && self.thread.policy_cards.is_empty() {
            thread_items.push(
                div()
                    .text_size(px(FONT_SIZE_BODY))
                    .text_color(gpui_rgb(t.text_muted))
                    .child("Agent Thread ready. Ask or /command below.")
                    .into_any_element(),
            );
        } else {
            for m in &self.thread.messages {
                let mut card = div()
                    .p(px(SPACE_2))
                    .rounded(px(6.0))
                    .bg(gpui_rgb(t.bg_elevated))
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
                        "> Thought (click to expand)".to_string()
                    };
                    card = card.child(
                        div()
                            .id(gpui::SharedString::from(format!("thought-{}", m.id)))
                            .pl(px(SPACE_2))
                            .py(px(SPACE_1))
                            .border_l_2()
                            .border_color(gpui_rgb(t.accent_amethyst))
                            .text_size(px(FONT_SIZE_META))
                            .text_color(gpui_rgb(t.accent_amethyst))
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
                            format!("✓ {} [{:?}]", tool.name, tool.status)
                        };
                        card = card.child(
                            div()
                                .id(gpui::SharedString::from(format!("tool-{key}")))
                                .px(px(SPACE_2))
                                .py(px(SPACE_1))
                                .rounded(px(4.0))
                                .bg(gpui_rgb(t.bg_editor))
                                .font_family(MONO_FONT_FAMILY)
                                .text_size(px(FONT_SIZE_BADGE))
                                .text_color(gpui_rgb(t.status_success))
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
                            .border_1()
                            .border_color(gpui_rgb(t.border_strong))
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
                            .child("Inspect Diff"),
                    );
                if !is_deny && p.resolution == PolicyResolution::Pending {
                    actions = actions.child(
                        div()
                            .id(gpui::SharedString::from(format!("pol-allow-{}", p.id)))
                            .px(px(SPACE_2))
                            .py(px(2.0))
                            .rounded(px(4.0))
                            .bg(gpui_rgb(t.accent_gold))
                            .text_color(gpui_rgb(t.bg_canvas))
                            .text_size(px(FONT_SIZE_BADGE))
                            .cursor_pointer()
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.thread.resolve_policy_card(&card_id_allow, true);
                                cx.notify();
                            }))
                            .child("Allow"),
                    );
                }
                thread_items.push(
                    div()
                        .p(px(SPACE_2))
                        .rounded(px(6.0))
                        .bg(gpui_rgb(t.bg_elevated))
                        .border_1()
                        .border_color(gpui_rgb(if is_deny {
                            t.status_danger
                        } else {
                            t.accent_gold
                        }))
                        .flex()
                        .flex_col()
                        .gap(px(SPACE_1))
                        .child(
                            div()
                                .text_size(px(FONT_SIZE_BADGE))
                                .text_color(gpui_rgb(t.text_primary))
                                .child(format!(
                                    "Policy: {:?} — {:?} ({})",
                                    p.effect, p.capability, p.target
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
            .bg(gpui_rgb(t.bg_canvas))
            .border_l_1()
            .border_color(gpui_rgb(t.border_subtle))
            .child(
                div()
                    .h(px(32.0))
                    .px(px(SPACE_3))
                    .border_b_1()
                    .border_color(gpui_rgb(t.border_subtle))
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .flex()
                            .gap(px(SPACE_2))
                            .child(self.right_tab_btn(
                                "rd-agent",
                                "Agent",
                                RightDockTab::Agent,
                                t,
                                cx,
                            ))
                            .child(self.right_tab_btn(
                                "rd-runlog",
                                "Run Log",
                                RightDockTab::RunLog,
                                t,
                                cx,
                            )),
                    )
                    .child(
                        div()
                            .id("rd-collapse")
                            .text_size(px(FONT_SIZE_BADGE))
                            .text_color(gpui_rgb(t.text_muted))
                            .cursor_pointer()
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.layout.toggle_right_dock();
                                cx.notify();
                            }))
                            .child("»"),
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
                    .bg(gpui_rgb(t.bg_elevated))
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
                                "Ask or /command...".to_string()
                            } else {
                                self.composer.text.clone()
                            }),
                    )
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .justify_between()
                            .child(
                                div()
                                    .flex()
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
                                    ),
                            )
                            .child(
                                div()
                                    .id("composer-send")
                                    .px(px(SPACE_2))
                                    .py(px(2.0))
                                    .rounded(px(4.0))
                                    .bg(gpui_rgb(t.accent_gold))
                                    .text_color(gpui_rgb(t.bg_canvas))
                                    .text_size(px(FONT_SIZE_BADGE))
                                    .cursor_pointer()
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        this.submit_composer();
                                        cx.notify();
                                    }))
                                    .child("Send ↵"),
                            ),
                    ),
            )
    }

    fn right_tab_btn(
        &self,
        id: &'static str,
        label: &'static str,
        tab: RightDockTab,
        t: &ArcanaThemeTokens,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let active = self.layout.right_dock_tab == tab;
        div()
            .id(id)
            .px(px(SPACE_2))
            .py(px(2.0))
            .rounded(px(4.0))
            .bg(gpui_rgb(if active { t.bg_elevated } else { t.bg_canvas }))
            .text_color(gpui_rgb(if active {
                t.text_primary
            } else {
                t.text_secondary
            }))
            .text_size(px(FONT_SIZE_BADGE))
            .cursor_pointer()
            .on_click(cx.listener(move |this, _, _, cx| {
                this.layout.right_dock_tab = tab;
                cx.notify();
            }))
            .child(label)
    }
}
