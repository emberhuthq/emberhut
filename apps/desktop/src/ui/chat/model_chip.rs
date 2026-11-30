//! The chip in the chat's bar with the model that answers in the open room ("Claude Opus
//! 5.5"): marked with a dot when the room chose it, in the warning colour (with a warning
//! sign) when it can't answer now. A click opens the room's picker: "Use default (…)" on top,
//! then the models, one that can't answer greyed with why under it, the room's checked;
//! choosing one saves it for the room, "Use default" puts the room back on the default.

use emberhut_api::ember_model::{EmberModel, ModelBadge, ModelChoice};
use emberhut_api::ids::RoomId;
use emberhut_api::room_target::UnavailableModel;
use gpui_kit::assets::IconName as AssetIcon;
use gpui_kit::component::button::{Button, ButtonCustomVariant, ButtonVariants as _};
use gpui_kit::component::menu::{DropdownMenu as _, PopupMenu, PopupMenuItem};
use gpui_kit::component::{Icon, Sizable as _};
use gpui_kit::prelude::*;
use gpui_kit::{App, ClickEvent, Entity, TestSupportExt as _, Window, div, px, transparent_black};

use crate::store::Store;
use crate::store::settings::ember_model::{choice_of, is_model};
use crate::ui::palette::Pal;
use crate::ui::widgets::dot;

/// The chip, for tests to find.
pub(super) const MODEL_CHIP: &str = "room-model";

/// The words the chip says to a screen reader and on hover.
#[must_use]
pub(super) fn chip_words(badge: &ModelBadge, problem: Option<&str>) -> String {
    let mut words = if !badge.available {
        format!("{} can't answer now: choose another model", badge.label)
    } else if badge.own {
        format!("{} answers in this room, its own choice", badge.label)
    } else {
        format!("{} answers here, the default for every room", badge.label)
    };
    if let Some(problem) = problem {
        words.push_str(". ");
        words.push_str(problem);
    }
    words
}

/// The chip with `badge`'s model for `room`, which opens its picker; its icon alone when
/// `compact`.
pub(super) fn model_chip(
    store: &Entity<Store>,
    room: RoomId,
    badge: &ModelBadge,
    compact: bool,
    p: &Pal,
    cx: &App,
) -> impl IntoElement + use<> {
    let problem = store.read(cx).ember_models_problem().map(str::to_owned);
    let words = chip_words(badge, problem.as_deref());
    let warn = !badge.available || problem.is_some();
    let look = ButtonCustomVariant::new(cx)
        .color(transparent_black())
        .foreground(if warn { p.warn } else { p.muted })
        .hover(p.hover)
        .active(p.pressed)
        .shadow(false);
    let icon = if warn {
        AssetIcon::TriangleAlert
    } else {
        AssetIcon::Brain
    };
    let store = store.clone();
    Button::new(MODEL_CHIP)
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
                    .id("room-model-own")
                    .flex_none()
                    .child(dot(p.accent, 6.))
                    .test_support(),
            )
        })
        .dropdown_caret(!compact)
        .tooltip(words.clone())
        .accessibility_label(words)
        .dropdown_menu(move |menu, _, cx| picker(menu, &store, room, cx))
}

/// The room's picker, as the store has the models when it opens; it reads them again when it
/// has none yet.
fn picker(menu: PopupMenu, store: &Entity<Store>, room: RoomId, cx: &mut App) -> PopupMenu {
    let held = store.read(cx);
    let (page, badge) = (held.ember_models().cloned(), held.room_model());
    let unavailable: Vec<UnavailableModel> = held
        .room_target_page(room)
        .map_or_default(|target| target.unavailable.clone());
    let problem = held.ember_models_problem().map(str::to_owned);
    let Some(page) = page else {
        store.update(cx, Store::load_ember_models);
        return menu.item(PopupMenuItem::label(
            problem.unwrap_or_else(|| "Reading the models…".to_owned()),
        ));
    };
    items(
        menu.min_w(px(240.)),
        store,
        room,
        &page,
        badge.as_ref(),
        &unavailable,
    )
}

/// The picker's items: "Use default (…)", then each model.
fn items(
    mut menu: PopupMenu,
    store: &Entity<Store>,
    room: RoomId,
    page: &EmberModel,
    badge: Option<&ModelBadge>,
    unavailable: &[UnavailableModel],
) -> PopupMenu {
    let own = badge.filter(|badge| badge.own);
    menu = menu
        .item(
            PopupMenuItem::new(format!("Use default ({})", page.label))
                .checked(own.is_none())
                .on_click(choose(store, room, None, own.is_none())),
        )
        .separator();
    for option in &page.options {
        let choice = choice_of(option);
        let checked = own.is_some_and(|own| is_model(&choice, own));
        let target_why = unavailable
            .iter()
            .find(|u| u.model == option.model)
            .map(|u| u.why.clone());
        let available = option.available && target_why.is_none();
        let why = target_why.or_else(|| (!option.available).then(|| option.why.clone()).flatten());
        menu = menu.item(
            PopupMenuItem::new(option.label.clone())
                .checked(checked)
                .disabled(!available)
                .on_click(choose(store, room, Some(choice), checked)),
        );
        if let Some(why) = why {
            menu =
                menu.item(PopupMenuItem::element(move |_, cx| why_line(&why, cx)).disabled(true));
        }
    }
    menu
}

/// Why a model can't answer, small under its name.
fn why_line(why: &str, cx: &App) -> impl IntoElement + use<> {
    let p = crate::ui::palette::pal(cx);
    div()
        .text_size(px(11.5))
        .text_color(p.faint)
        .child(why.to_owned())
}

/// What choosing an item does: sends the room's new model, unless it is the room's already.
fn choose(
    store: &Entity<Store>,
    room: RoomId,
    choice: Option<ModelChoice>,
    already: bool,
) -> impl Fn(&ClickEvent, &mut Window, &mut App) + 'static {
    let store = store.clone();
    move |_, _, cx| {
        if already {
            return;
        }
        let choice = choice.clone();
        store.update(cx, |store, cx| {
            store.choose_ember_model(Some(room), choice, cx);
        });
    }
}

#[cfg(test)]
mod tests {
    use emberhut_api::ember_model::Provider;

    use super::*;

    fn badge(own: bool, available: bool) -> ModelBadge {
        ModelBadge {
            provider: Provider::Gemini,
            model: "gemini-pro-orchestrator-neon".to_owned(),
            label: "Gemini Neon".to_owned(),
            own,
            available,
        }
    }

    #[test]
    fn the_chip_says_whose_choice_the_model_is_and_when_it_cant_answer() {
        assert_eq!(
            chip_words(&badge(false, true), None),
            "Gemini Neon answers here, the default for every room"
        );
        assert_eq!(
            chip_words(&badge(true, true), None),
            "Gemini Neon answers in this room, its own choice"
        );
        assert_eq!(
            chip_words(
                &badge(true, false),
                Some("Not changed: can't reach the server")
            ),
            "Gemini Neon can't answer now: choose another model. Not changed: can't reach the \
             server"
        );
    }
}
