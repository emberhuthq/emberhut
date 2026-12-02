//! Bottom-docked collapsible live turn checklist rendered directly above the composer
//! whenever the active turn exposes structured plan steps (`update_steps`, ACP `plan`, or
//! `TodoWrite`).

use std::time::Duration;

use emberhut_api::live::{LivePlanItem, LivePlanStatus};
use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName;
use gpui_kit::prelude::*;
use gpui_kit::{
    Animation, AnimationExt as _, AnyElement, App, ClickEvent, Div, FontWeight, Window, div, px,
    relative,
};

use crate::ui::a11y::Accessible as _;
use crate::ui::palette::Pal;
use crate::ui::sessions::spark;
use crate::ui::tasks::marks::glyph;

/// Whether the bottom-docked live checklist is expanded.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum PlanDockFold {
    #[default]
    Closed,
    Open,
}

impl PlanDockFold {
    pub(super) const fn is_open(self) -> bool {
        matches!(self, Self::Open)
    }

    pub(super) const fn toggled(self) -> Self {
        match self {
            Self::Closed => Self::Open,
            Self::Open => Self::Closed,
        }
    }
}

/// Summary counts and active label for a live turn checklist.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct PlanSummary<'a> {
    pub(super) done: usize,
    pub(super) total: usize,
    pub(super) active_title: Option<&'a str>,
}

/// Summarizes `items` into completed/total counts and the current focus label.
#[must_use]
pub(super) fn summarize(items: &[LivePlanItem]) -> PlanSummary<'_> {
    let done = items
        .iter()
        .filter(|item| item.status == LivePlanStatus::Done)
        .count();
    let active_title = items
        .iter()
        .find(|item| item.status == LivePlanStatus::InProgress)
        .map(|item| item.active_label.as_deref().unwrap_or(item.title.as_str()))
        .or_else(|| {
            items
                .iter()
                .find(|item| item.status == LivePlanStatus::Pending)
                .map(|item| item.title.as_str())
        });
    PlanSummary {
        done,
        total: items.len(),
        active_title,
    }
}

/// Renders the bottom-docked collapsible checklist above the chat composer.
pub(super) fn view(
    items: &[LivePlanItem],
    fold: PlanDockFold,
    still: bool,
    p: &Pal,
    cx: &App,
    toggle: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Div {
    let summary = summarize(items);
    let open = fold.is_open();
    let all_done = summary.total > 0 && summary.done == summary.total;
    let share = if summary.total == 0 {
        0.0
    } else {
        #[expect(
            clippy::cast_precision_loss,
            reason = "plan checklist counts fit within f32 mantissa"
        )]
        let ratio = (summary.done as f32 / summary.total as f32).clamp(0.0, 1.0);
        ratio
    };
    let headline = if open {
        "Plan".to_owned()
    } else {
        summary.active_title.unwrap_or("Plan").to_owned()
    };

    let header = div()
        .id("live-plan-dock")
        .button_named(format!(
            "Turn plan: {} of {} done, {}",
            summary.done,
            summary.total,
            if open { "collapse" } else { "expand" }
        ))
        .flex()
        .items_center()
        .gap(px(8.))
        .w_full()
        .min_w_0()
        .cursor_pointer()
        .child(glyph(IconName::ListChecks, p.muted, 13.))
        .child(
            div()
                .flex_none()
                .text_size(px(11.5))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(if all_done { p.success } else { p.text })
                .child(format!("{}/{}", summary.done, summary.total)),
        )
        .child(progress_bar(p, share, all_done))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .text_size(px(12.))
                .text_color(p.muted)
                .child(headline),
        )
        .child(glyph(
            if open {
                IconName::ChevronDown
            } else {
                IconName::ChevronRight
            },
            p.faint,
            12.,
        ))
        .on_click(toggle)
        .test_support();

    div()
        .flex()
        .flex_col()
        .gap(px(6.))
        .w_full()
        .min_w_0()
        .px(px(12.))
        .py(px(8.))
        .rounded(px(12.))
        .border_1()
        .border_color(p.border)
        .bg(p.card)
        .child(header)
        .when(open, |d| {
            let list = checklist_items(items, p, cx);
            if still {
                d.child(list)
            } else {
                d.child(list.with_animation(
                    "live-plan-dock-open",
                    Animation::new(Duration::from_millis(160)),
                    Styled::opacity,
                ))
            }
        })
}

fn progress_bar(p: &Pal, share: f32, all_done: bool) -> Div {
    div()
        .flex_none()
        .w(px(46.))
        .h(px(4.))
        .rounded_full()
        .bg(p.border)
        .child(
            div()
                .h_full()
                .w(relative(share))
                .rounded_full()
                .bg(if all_done { p.success } else { p.accent }),
        )
}

fn checklist_items(items: &[LivePlanItem], p: &Pal, cx: &App) -> Div {
    div()
        .flex()
        .flex_col()
        .gap(px(4.))
        .pt(px(6.))
        .border_t_1()
        .border_color(p.border)
        .children(items.iter().enumerate().map(|(idx, item)| {
            let mark: AnyElement = match item.status {
                LivePlanStatus::Done => {
                    glyph(IconName::CircleCheck, p.success, 12.).into_any_element()
                }
                LivePlanStatus::InProgress => spark::spark(p.accent, 11., cx).into_any_element(),
                LivePlanStatus::Failed => div()
                    .text_size(px(11.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(p.danger)
                    .child("!")
                    .into_any_element(),
                LivePlanStatus::Skipped => div()
                    .text_size(px(11.))
                    .text_color(p.faint)
                    .child("–")
                    .into_any_element(),
                _ => glyph(IconName::Circle, p.faint, 12.).into_any_element(),
            };
            let muted =
                item.status == LivePlanStatus::Done || item.status == LivePlanStatus::Skipped;
            let active = item.status == LivePlanStatus::InProgress;
            div()
                .id(("live-plan-item", idx))
                .flex()
                .items_start()
                .gap(px(8.))
                .w_full()
                .min_w_0()
                .child(
                    div()
                        .w(px(14.))
                        .pt(px(2.))
                        .flex_none()
                        .flex()
                        .justify_center()
                        .child(mark),
                )
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .text_size(px(12.))
                        .text_color(if muted { p.muted } else { p.text })
                        .when(muted, Styled::line_through)
                        .when(active, |d| d.font_weight(FontWeight::SEMIBOLD))
                        .child(item.title.clone()),
                )
                .test_support()
        }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(
        id: &str,
        title: &str,
        status: LivePlanStatus,
        active_label: Option<&str>,
    ) -> LivePlanItem {
        LivePlanItem {
            id: id.to_owned(),
            title: title.to_owned(),
            status,
            active_label: active_label.map(str::to_owned),
        }
    }

    #[test]
    fn summarize_counts_done_and_prefers_active_label_then_first_pending() {
        let items = vec![
            item("1", "Audit protocol", LivePlanStatus::Done, None),
            item(
                "2",
                "Update store",
                LivePlanStatus::InProgress,
                Some("Updating store"),
            ),
            item("3", "Verify suite", LivePlanStatus::Pending, None),
        ];
        assert_eq!(
            summarize(&items),
            PlanSummary {
                done: 1,
                total: 3,
                active_title: Some("Updating store"),
            }
        );

        let pending_only = vec![
            item("1", "Audit protocol", LivePlanStatus::Done, None),
            item("2", "Verify suite", LivePlanStatus::Pending, None),
        ];
        assert_eq!(
            summarize(&pending_only),
            PlanSummary {
                done: 1,
                total: 2,
                active_title: Some("Verify suite"),
            }
        );
    }
}
