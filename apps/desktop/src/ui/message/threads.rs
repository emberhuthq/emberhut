//! Slack-style anchor thread summaries rendered under parent messages that have branched or
//! tracked task threads (`↳ <Title> · running · 3/7 · N replies`).

use std::rc::Rc;

use emberhut_api::ids::RoomId;
use emberhut_api::task_live::LiveState;
use emberhut_api::task_thread::AnchorThread;
use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::component::Icon;
use gpui_kit::prelude::*;
use gpui_kit::{App, Div, ElementId, FontWeight, Window, div, px};

use crate::ui::a11y::Accessible as _;
use crate::ui::palette::Pal;
use crate::ui::widgets::pill;

/// Click handler opening the task thread `room`.
pub(crate) type OnOpenThread = Rc<dyn Fn(RoomId, &mut Window, &mut App)>;

/// Renders all anchor thread lines attached to a message (`None` when `threads` is empty).
pub(crate) fn list(
    threads: &[AnchorThread],
    mine: bool,
    on_open: &OnOpenThread,
    p: &Pal,
) -> Option<Div> {
    if threads.is_empty() {
        return None;
    }
    let container = div()
        .flex()
        .flex_col()
        .gap(px(4.))
        .when(mine, Div::items_end)
        .when(!mine, Div::items_start)
        .children(threads.iter().map(|thread| row(thread, on_open, p)));
    Some(container)
}

fn row(thread: &AnchorThread, on_open: &OnOpenThread, p: &Pal) -> impl IntoElement {
    let room = thread.room;
    let summary = thread.summary_line();
    let running = matches!(thread.live, Some(LiveState::Running | LiveState::Queued));
    let on_open = Rc::clone(on_open);
    let label = if thread.unread > 0 {
        format!("{summary} · {} unread", thread.unread)
    } else {
        summary.clone()
    };
    div()
        .id(ElementId::Name(format!("thread-anchor-{room}").into()))
        .debug_selector(move || format!("thread-anchor-{room}"))
        .button_named(label)
        .hint("Opens this task thread")
        .flex()
        .items_center()
        .gap(px(6.))
        .px(px(10.))
        .py(px(5.))
        .rounded(px(10.))
        .border_1()
        .border_color(if thread.unread > 0 {
            p.accent.opacity(0.45)
        } else {
            p.border
        })
        .bg(p.card)
        .hover(|d| d.bg(p.hover))
        .cursor_pointer()
        .when(running, |d| {
            d.child(div().size(px(6.)).rounded_full().bg(p.warn))
        })
        .child(
            div()
                .text_size(px(12.5))
                .font_weight(if thread.unread > 0 {
                    FontWeight::SEMIBOLD
                } else {
                    FontWeight::MEDIUM
                })
                .text_color(if thread.unread > 0 { p.accent } else { p.text })
                .child(summary),
        )
        .when(thread.unread > 0, |d| {
            d.child(pill(thread.unread.to_string(), p.accent, p.on_accent))
        })
        .child(
            Icon::new(AssetIcon::ChevronRight)
                .size(px(13.))
                .text_color(p.faint),
        )
        .on_click(move |_, window, cx| on_open(room, window, cx))
        .test_support()
}
