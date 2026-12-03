//! Compact tray shown above the composer listing user messages queued behind an active turn,
//! with actions to run a queued item immediately (cleanly interrupting current work) or remove
//! it from the queue.

use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::component::Icon;
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::prelude::*;
use gpui_kit::{AnyElement, ElementId, FontWeight, SharedString, div, px};

use super::ChatView;
use crate::ui::a11y::Accessible as _;
use crate::ui::palette::Pal;

impl ChatView {
    /// Compact tray of queued user messages shown above the composer when the room's queue is
    /// non-empty.
    pub(super) fn queued_tray(&self, p: &Pal, cx: &Context<'_, Self>) -> Option<AnyElement> {
        let store = self.store.read(cx);
        let queued = store.queued();
        if queued.is_empty() {
            return None;
        }
        let rows = queued.iter().map(|item| queued_item_row(item, p, cx));
        Some(
            div()
                .id("queued-tray")
                .flex()
                .flex_col()
                .gap(px(4.))
                .children(rows)
                .test_support()
                .into_any_element(),
        )
    }
}

fn queued_item_row(
    item: &emberhut_api::talk::QueuedMessage,
    p: &Pal,
    cx: &Context<'_, ChatView>,
) -> impl IntoElement {
    let msg_id = item.id;
    let raw_id = item.id.get();
    let snippet = if item.text.trim().is_empty() {
        "Attachment".to_owned()
    } else {
        item.text.clone()
    };
    let run_now_id = SharedString::from(format!("queued-run-now-{raw_id}"));
    let cancel_id = SharedString::from(format!("queued-cancel-{raw_id}"));
    div()
        .id(ElementId::Name(format!("queued-item-{raw_id}").into()))
        .flex()
        .items_center()
        .gap(px(8.))
        .px(px(10.))
        .py(px(6.))
        .rounded(px(8.))
        .border_1()
        .border_color(p.border)
        .bg(p.card)
        .child(
            div()
                .flex_none()
                .px(px(6.))
                .py(px(2.))
                .rounded(px(999.))
                .bg(p.hover)
                .text_size(px(11.))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(p.muted)
                .child("Queued"),
        )
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .text_size(px(12.5))
                .text_color(p.text)
                .child(snippet),
        )
        .child(
            div()
                .id(ElementId::Name(run_now_id.clone()))
                .button_named("Run now")
                .accessibility_id(run_now_id)
                .flex_none()
                .px(px(8.))
                .py(px(3.))
                .rounded(px(6.))
                .cursor_pointer()
                .hover(|d| d.bg(p.hover))
                .text_size(px(12.))
                .font_weight(FontWeight::MEDIUM)
                .text_color(p.accent)
                .child("Run now")
                .tooltip(|window, cx| {
                    Tooltip::new("Interrupt current work and run this message now")
                        .build(window, cx)
                })
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.store
                        .update(cx, |store, cx| store.run_queued_now(msg_id, cx));
                }))
                .test_support(),
        )
        .child(
            div()
                .id(ElementId::Name(cancel_id.clone()))
                .button_named("Remove from queue")
                .accessibility_id(cancel_id)
                .flex_none()
                .size(px(24.))
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(6.))
                .cursor_pointer()
                .hover(|d| d.bg(p.hover))
                .child(Icon::new(AssetIcon::X).size(px(13.)).text_color(p.muted))
                .tooltip(|window, cx| Tooltip::new("Remove from queue").build(window, cx))
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.store
                        .update(cx, |store, cx| store.cancel_queued(msg_id, cx));
                }))
                .test_support(),
        )
}
