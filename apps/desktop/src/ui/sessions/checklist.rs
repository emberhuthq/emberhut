//! A session's checklist, pinned under its head: its task's plan when that has steps, else its
//! own newest to-do list. Folded by default to a ring and `2 of 5 · <the step on now>`; open, a
//! line per item (ticked and struck through once done, a ring on the one in progress), pushing
//! the transcript down rather than covering it.

use gpui_kit::assets::IconName;
use gpui_kit::prelude::*;
use gpui_kit::{AnyElement, Div, ElementId, Entity, FontWeight, div, px};

use super::page::SessionPage;
use crate::store::sessions::fold::{self, CheckItem, CheckState, Checklist, Source};
use crate::store::sessions::watch::SessionWatch;
use crate::ui::a11y::{self, Accessible as _};
use crate::ui::controls::tab_stop;
use crate::ui::palette::Pal;
use crate::ui::places::ring::ring;
use crate::ui::tasks::marks::glyph;

/// The fold's key in the page's open parts.
const KEY: &str = "checklist";

/// The checklist of the session `watch` follows: its first task's plan, else its newest to-do
/// list; none on a helper agent's page, or with neither.
pub(crate) fn of(watch: &Entity<SessionWatch>, cx: &gpui_kit::App) -> Option<Checklist> {
    let watch = watch.read(cx);
    if watch.view().reference().agent.is_some() {
        return None;
    }
    watch
        .plan()
        .and_then(fold::plan_checklist)
        .or_else(|| fold::todo_checklist(watch.view().steps()))
}

/// The checklist under the head: folded, its ring and where it stands; open, every item.
pub(crate) fn pinned(
    page: &SessionPage,
    list: &Checklist,
    p: &Pal,
    cx: &Context<'_, SessionPage>,
) -> Div {
    let open = page.is_open(KEY);
    let now = fold::checklist_now(list);
    #[expect(
        clippy::cast_precision_loss,
        reason = "a checklist is a few dozen items at most"
    )]
    let share = now.done as f64 / now.total.max(1) as f64;
    let name = match list.source {
        Source::Plan => "Plan",
        Source::Todos => "To-dos",
    };
    let stands = format!("{} of {}", now.done, now.total);
    let line = match now.now {
        Some(step) if !open => format!("{stands} · {step}"),
        _ => stands,
    };
    let all_done = now.total > 0 && now.done == now.total;
    let head = div()
        .id("session-checklist")
        .button_named(a11y::line(&[name, &line]))
        .aria_expanded(open)
        .aria_value(a11y::folded(open))
        .border_1()
        .rounded(px(6.))
        .flex()
        .items_center()
        .gap(px(10.))
        .cursor_pointer()
        .child(ring(
            "session-checklist-ring",
            16.,
            2.5,
            share,
            if all_done { p.success } else { p.accent },
            p.border,
        ))
        .child(
            div()
                .flex_none()
                .text_size(px(13.))
                .font_weight(FontWeight::SEMIBOLD)
                .child(name),
        )
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .text_size(px(13.))
                .text_color(p.muted)
                .child(line),
        )
        .child(glyph(
            if open {
                IconName::ChevronUp
            } else {
                IconName::ChevronDown
            },
            p.faint,
            12.,
        ))
        .on_click(cx.listener(|page, _, _, cx| page.toggle(KEY, true, cx)));
    let mut pinned = div()
        .flex()
        .flex_col()
        .gap(px(6.))
        .px(px(20.))
        .py(px(8.))
        .border_b_1()
        .border_color(p.border)
        .bg(p.surface)
        .child(tab_stop(head, p));
    if open {
        let mut items = div().flex().flex_col().gap(px(5.)).pl(px(2.)).pb(px(4.));
        for (i, item) in list.items.iter().enumerate() {
            items = items.child(row(p, i, item));
        }
        pinned = pinned.child(items);
    }
    pinned
}

/// One item: its mark and its words, struck through once done.
fn row(p: &Pal, index: usize, item: &CheckItem) -> AnyElement {
    let (icon, color) = match item.state {
        CheckState::Done => (IconName::CircleCheck, p.success),
        CheckState::Doing => (IconName::CircleDot, p.accent),
        CheckState::Blocked => (IconName::CircleAlert, p.warn),
        CheckState::Skipped => (IconName::CircleMinus, p.faint),
        CheckState::Todo => (IconName::Circle, p.faint),
    };
    let done = matches!(item.state, CheckState::Done | CheckState::Skipped);
    div()
        .id(ElementId::NamedInteger(
            "checklist-item".into(),
            index as u64,
        ))
        .flex()
        .items_center()
        .gap(px(10.))
        .child(glyph(icon, color, 14.))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .text_size(px(13.))
                .when(done, |d| d.line_through().text_color(p.muted))
                .when(item.state == CheckState::Doing, |d| {
                    d.font_weight(FontWeight::SEMIBOLD)
                })
                .child(item.title.clone()),
        )
        .into_any_element()
}
