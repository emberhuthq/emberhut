//! The chip in the chat's bar showing where turns run (`Server`, or `<hut> · <folder>`),
//! marked with an accent dot when the room pinned its own target and in warning colors when
//! the pinned hut is offline or messages are waiting. Clicking it opens [`super::target_picker`].

use emberhut_api::room_target::TargetBadge;
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::component::button::{Button, ButtonCustomVariant, ButtonVariants as _};
use gpui_kit::component::{Icon, Sizable as _};
use gpui_kit::prelude::*;
use gpui_kit::{App, ClickEvent, Entity, TestSupportExt as _, Window, div, px, transparent_black};

use crate::store::Store;
use crate::ui::palette::Pal;
use crate::ui::widgets::dot;

/// The target chip, for tests to find.
pub(super) const TARGET_CHIP: &str = "room-target";

/// Spoken / tooltip text for a target badge.
#[must_use]
pub(super) fn chip_words(badge: &TargetBadge, problem: Option<&str>) -> String {
    let mut words = if !badge.online || badge.waiting {
        format!("{} is offline: waiting or change target", badge.label)
    } else if badge.own {
        format!("{} runs this room's turns, its own choice", badge.label)
    } else {
        format!("{} runs turns here, automatically chosen", badge.label)
    };
    if let Some(problem) = problem {
        words.push_str(". ");
        words.push_str(problem);
    }
    words
}

/// The chip showing where the open room's turns run; icon alone when `compact`.
pub(super) fn target_chip<F: Fn(&ClickEvent, &mut Window, &mut App) + 'static>(
    store: &Entity<Store>,
    badge: &TargetBadge,
    compact: bool,
    p: &Pal,
    cx: &App,
    on_click: F,
) -> impl IntoElement + use<F> {
    let problem = store.read(cx).room_target_problem().map(str::to_owned);
    let words = chip_words(badge, problem.as_deref());
    let warn = !badge.online || badge.waiting || problem.is_some();
    let look = ButtonCustomVariant::new(cx)
        .color(transparent_black())
        .foreground(if warn { p.warn } else { p.muted })
        .hover(p.hover)
        .active(p.pressed)
        .shadow(false);
    let icon = if warn {
        AssetIcon::TriangleAlert
    } else if badge.machine.is_some() {
        AssetIcon::Laptop
    } else {
        AssetIcon::Server
    };
    Button::new(TARGET_CHIP)
        .custom(look)
        .xsmall()
        .flex_none()
        .rounded(px(11.))
        .border_1()
        .border_color(p.border)
        .icon(Icon::new(icon).size(px(13.)))
        .when(!compact, |chip| chip.label(badge.label.clone()))
        .when(badge.own, |chip| {
            chip.child(
                div()
                    .id("room-target-own")
                    .flex_none()
                    .child(dot(p.accent, 6.))
                    .test_support(),
            )
        })
        .dropdown_caret(!compact)
        .tooltip(words.clone())
        .accessibility_label(words)
        .on_click(on_click)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chip_words_describe_auto_pinned_and_offline_targets() {
        assert_eq!(
            chip_words(&TargetBadge::server(), None),
            "Server runs turns here, automatically chosen"
        );
        let pinned = TargetBadge {
            label: "Workstation · api".to_owned(),
            machine: Some("workstation".into()),
            folder: Some("~/api".to_owned()),
            online: true,
            own: true,
            waiting: false,
        };
        assert_eq!(
            chip_words(&pinned, None),
            "Workstation · api runs this room's turns, its own choice"
        );
        let offline = TargetBadge {
            online: false,
            waiting: true,
            ..pinned
        };
        assert_eq!(
            chip_words(&offline, Some("Not changed: busy")),
            "Workstation · api is offline: waiting or change target. Not changed: busy"
        );
    }
}
