//! Your ember's model, on Your ember's page: the models to choose from, the default for every
//! room marked (a click on another makes it the default; one that can't answer now is greyed,
//! with why), then the rooms that chose their own, each with its model and Use default.

use emberhut_api::ember_model::{EmberModel, ModelOption, RoomModel};
use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName;
use gpui_kit::component::button::Button;
use gpui_kit::component::{Icon, Sizable as _};
use gpui_kit::prelude::*;
use gpui_kit::{AnyElement, App, Div, ElementId, Entity, FontWeight, div, px};

use super::parts::{note, problem_line, section};
use crate::store::Store;
use crate::store::settings::ember_model::choice_of;
use crate::ui::a11y::{self, Accessible as _};
use crate::ui::controls::tab_stop;
use crate::ui::palette::Pal;

/// An option's row, by its model's id, for tests to find.
#[must_use]
pub(crate) fn option_id(model: &str) -> String {
    format!("model-option-{model}")
}

/// A room's Use default button, by the room's id, for tests to find.
#[must_use]
pub(crate) fn room_default_id(room: emberhut_api::ids::RoomId) -> String {
    format!("room-model-default-{room}")
}

/// What an option's second line says: why it can't answer, else what it runs on.
#[must_use]
pub(crate) fn option_line(option: &ModelOption) -> String {
    if !option.available {
        return option
            .why
            .clone()
            .unwrap_or_else(|| "Can't answer now".to_owned());
    }
    match option.accounts.as_slice() {
        [] => String::new(),
        accounts => format!("On {}", accounts.join(", ")),
    }
}

/// The blocks' sections: the models with the default marked, then the rooms with their own.
pub(super) fn sections(store: &Entity<Store>, p: &Pal, cx: &App) -> Div {
    let held = store.read(cx);
    let title = format!("{}'s model", held.ember_name());
    let problem = held.ember_models_problem().map(str::to_owned);
    let Some(page) = held.ember_models().cloned() else {
        let line = if problem.is_some() {
            "Couldn't read the models"
        } else {
            "Reading…"
        };
        return div()
            .flex()
            .flex_col()
            .gap(px(6.))
            .child(section(
                p,
                title,
                None,
                vec![note(p, line).into_any_element()],
                None,
            ))
            .children(problem.map(|problem| problem_line(p, problem)));
    };
    let own: Vec<&RoomModel> = page.rooms.iter().filter(|row| row.own.is_some()).collect();
    let footer = own.is_empty().then(|| {
        "Every room uses the default. A room can choose its own from the model in its header."
            .to_owned()
    });
    let mut rows = vec![
        note(
            p,
            "The default answers in every room that hasn't chosen its own. A change applies \
             from the next message.",
        )
        .into_any_element(),
    ];
    rows.extend(
        page.options
            .iter()
            .map(|option| option_row(store, &page, option, p)),
    );
    div()
        .flex()
        .flex_col()
        .gap(px(14.))
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(6.))
                .child(section(p, title, None, rows, footer))
                .children(problem.map(|problem| problem_line(p, problem))),
        )
        .when(!own.is_empty(), |d| {
            let count = own.len();
            let rows = own
                .into_iter()
                .map(|row| room_row(store, &page, row, p))
                .collect();
            d.child(section(
                p,
                "Rooms with their own model",
                Some(count),
                rows,
                None,
            ))
        })
}

/// A model to choose as the default: marked while it is, greyed with why while it can't
/// answer; a click on another that can makes it the default.
fn option_row(
    store: &Entity<Store>,
    page: &EmberModel,
    option: &ModelOption,
    p: &Pal,
) -> AnyElement {
    let choice = choice_of(option);
    let on = page.default.provider == choice.provider && page.default.model == choice.model;
    let line = option_line(option);
    let spoken = a11y::line(&[&option.label, if on { "the default" } else { "" }, &line]);
    let ink = if option.available { p.text } else { p.faint };
    let mark = if on {
        Icon::new(IconName::CircleCheck)
            .size(px(16.))
            .text_color(p.accent)
    } else {
        Icon::new(IconName::Circle)
            .size(px(16.))
            .text_color(p.faint)
    };
    let row = div()
        .id(ElementId::Name(option_id(&option.model).into()))
        .button_named(spoken)
        .aria_selected(on)
        .flex()
        .items_center()
        .gap(px(10.))
        .px(px(6.))
        .py(px(4.))
        .mx(px(-6.))
        .rounded(px(6.))
        .border_1()
        .child(mark)
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .child(
                    div()
                        .text_size(px(13.))
                        .text_color(ink)
                        .when(on, |d| d.font_weight(FontWeight::SEMIBOLD))
                        .child(option.label.clone()),
                )
                .when(!line.is_empty(), |d| {
                    d.child(
                        div()
                            .text_size(px(11.5))
                            .truncate()
                            .text_color(if option.available { p.muted } else { p.warn })
                            .child(line),
                    )
                }),
        )
        .when(!option.available, |d| {
            d.child(
                Icon::new(IconName::TriangleAlert)
                    .size(px(13.))
                    .text_color(p.warn),
            )
        })
        .when(option.available && !on, |d| {
            let store = store.clone();
            d.cursor_pointer()
                .hover(|d| d.bg(p.hover))
                .on_click(move |_, _, cx| {
                    let choice = choice.clone();
                    store.update(cx, |store, cx| {
                        store.choose_ember_model(None, Some(choice), cx);
                    });
                })
        });
    tab_stop(row, p).test_support().into_any_element()
}

/// A room that chose its own model: its name, the model, and Use default.
fn room_row(store: &Entity<Store>, page: &EmberModel, row: &RoomModel, p: &Pal) -> AnyElement {
    let available = page
        .options
        .iter()
        .find(|option| option.provider == row.current.provider && option.model == row.current.model)
        .is_none_or(|option| option.available);
    let (store, room) = (store.clone(), row.room);
    div()
        .flex()
        .items_center()
        .gap(px(10.))
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .child(div().text_size(px(13.)).truncate().child(row.name.clone()))
                .child(
                    div()
                        .text_size(px(11.5))
                        .text_color(if available { p.muted } else { p.warn })
                        .child(if available {
                            row.label.clone()
                        } else {
                            format!("{} · can't answer now", row.label)
                        }),
                ),
        )
        .child(
            Button::new(ElementId::Name(room_default_id(room).into()))
                .small()
                .outline()
                .label("Use default")
                .accessibility_label(format!("{}: use the default, {}", row.name, page.label))
                .on_click(move |_, _, cx| {
                    store.update(cx, |store, cx| {
                        store.choose_ember_model(Some(room), None, cx);
                    });
                }),
        )
        .into_any_element()
}

#[cfg(test)]
mod tests {
    use emberhut_api::ember_model::Provider;

    use super::*;

    #[test]
    fn an_options_line_says_what_it_runs_on_or_why_it_cant() {
        let mut option = ModelOption {
            provider: Provider::Claude,
            model: "claude-opus-5-5".to_owned(),
            label: "Claude Opus 5.5".to_owned(),
            accounts: vec!["work".to_owned(), "personal".to_owned()],
            available: true,
            why: None,
        };
        assert_eq!(option_line(&option), "On work, personal");
        option.accounts.clear();
        assert_eq!(option_line(&option), "");
        option.available = false;
        assert_eq!(option_line(&option), "Can't answer now");
        option.why = Some("Its plan's limit was reached".to_owned());
        assert_eq!(option_line(&option), "Its plan's limit was reached");
    }
}
