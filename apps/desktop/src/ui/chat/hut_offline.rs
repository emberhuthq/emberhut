//! Banner shown over the composer when a room's pinned hut is offline.

use emberhut_api::room_target::{RoomTargetChange, TargetBadge};
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::component::Icon;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::prelude::*;
use gpui_kit::{
    AnyElement, App, ClickEvent, Entity, FontWeight, TestSupportExt as _, Window, div, px,
};

use crate::store::Store;
use crate::ui::palette::Pal;

/// Whether `badge` should show the offline-hut banner (never for `Server` or an online hut).
#[must_use]
pub(super) fn should_show_banner(badge: &TargetBadge) -> bool {
    badge.machine.is_some() && !badge.online && (badge.waiting || badge.own)
}

/// Banner offering `"Answer from the server this time"` and `"Change target"` when the room's
/// pinned hut is offline.
pub(super) fn banner(
    store: &Entity<Store>,
    p: &Pal,
    cx: &App,
    on_change: impl Fn(&ClickEvent, &mut Window, &mut App) + 'static,
) -> Option<AnyElement> {
    let held = store.read(cx);
    let badge = held.room_target_badge()?;
    if !should_show_banner(&badge) {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn banner_never_shows_for_server_or_online_hut() {
        assert!(!should_show_banner(&TargetBadge::server()));
        assert!(!should_show_banner(&TargetBadge {
            waiting: true,
            ..TargetBadge::server()
        }));
        assert!(!should_show_banner(&TargetBadge {
            online: false,
            waiting: true,
            ..TargetBadge::server()
        }));

        let online_hut = TargetBadge {
            label: "Workstation · api".to_owned(),
            machine: Some("workstation".into()),
            folder: Some("~/api".to_owned()),
            online: true,
            own: true,
            waiting: false,
        };
        assert!(!should_show_banner(&online_hut));
        assert!(!should_show_banner(&TargetBadge {
            waiting: true,
            ..online_hut.clone()
        }));

        assert!(should_show_banner(&TargetBadge {
            online: false,
            own: true,
            waiting: false,
            ..online_hut.clone()
        }));
        assert!(should_show_banner(&TargetBadge {
            online: false,
            own: true,
            waiting: true,
            ..online_hut.clone()
        }));
        assert!(!should_show_banner(&TargetBadge {
            online: false,
            own: false,
            waiting: false,
            ..online_hut.clone()
        }));
        assert!(should_show_banner(&TargetBadge {
            online: false,
            own: false,
            waiting: true,
            ..online_hut
        }));
    }
}
