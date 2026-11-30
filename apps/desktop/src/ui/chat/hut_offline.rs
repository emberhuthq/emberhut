//! Banner shown over the composer when a room's pinned hut is offline or messages are
//! waiting for it to reconnect.

use emberhut_api::room_target::RoomTargetChange;
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::component::Icon;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, App, ClickEvent, Entity, FontWeight, TestSupportExt as _, Window, div, px,
};

use crate::store::Store;
use crate::ui::palette::Pal;

/// Banner offering `"Answer from the server this time"` and `"Change target"` when the room's
/// hut is offline or has messages waiting for it.
pub(super) fn banner(
    store: &Entity<Store>,
    p: &Pal,
    cx: &App,
    on_change: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Option<AnyElement> {
    let held = store.read(cx);
    let badge = held.room_target_badge()?;
    if !badge.waiting && (badge.online || !badge.own) {
        return None;
    }
    let room = held.room();
    let title = if badge.waiting {
        format!("Waiting for {} to come back online", badge.label)
    } else {
        format!("{} is offline", badge.label)
    };
    let once_store = store.clone();
    Some(
        div()
            .id("hut-offline-banner")
            .mx(px(20.))
            .mb(px(6.))
            .flex()
            .flex_wrap()
            .items_center()
            .gap(px(10.))
            .px(px(14.))
            .py(px(10.))
            .rounded(px(16.))
            .border_1()
            .border_color(p.border)
            .bg(p.card)
            .child(
                Icon::new(AssetIcon::WifiOff)
                    .size(px(18.))
                    .text_color(p.warn),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w(px(180.))
                    .child(
                        div()
                            .text_size(px(13.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(title),
                    )
                    .child(div().text_size(px(12.)).text_color(p.muted).child(
                        "Turns hold until the hut reconnects instead of falling back quietly.",
                    )),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .child(
                        Button::new("hut-server-once")
                            .primary()
                            .label("Answer from the server this time")
                            .on_click(move |_, _, cx| {
                                once_store.update(cx, |store, cx| {
                                    store.choose_room_target(
                                        room,
                                        RoomTargetChange {
                                            target: None,
                                            server_once: true,
                                        },
                                        cx,
                                    );
                                });
                            }),
                    )
                    .child(
                        Button::new("hut-change-target")
                            .ghost()
                            .label("Change target")
                            .on_click(on_change),
                    ),
            )
            .test_support()
            .into_any_element(),
    )
}
