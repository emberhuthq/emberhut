//! Default tasks model, on Your ember's page, under Your ember's model: what the runners'
//! coding sessions run on when neither the session nor its task names a model. Each runner's
//! own default first, then the models to choose from, the default marked (a click on another
//! makes it the default). A Gemini model runs on the runner's ACP agent, with no Claude account.

use emberhut_api::ember_model::{ModelChoice, ModelOption};
use emberhut_api::tasks_model::TasksModel;
use gpui_kit::TestSupportExt as _;
use gpui_kit::assets::IconName;
use gpui_kit::component::Icon;
use gpui_kit::prelude::*;
use gpui_kit::{AnyElement, App, Div, ElementId, Entity, FontWeight, div, px};

use super::parts::{note, problem_line, section};
use crate::store::Store;
use crate::store::settings::ember_model::choice_of;
use crate::store::settings::tasks_model::on_acp;
use crate::ui::a11y::{self, Accessible as _};
use crate::ui::controls::tab_stop;
use crate::ui::palette::Pal;

/// The section's title.
pub(crate) const TITLE: &str = "Default tasks model";

/// A row, by its model's id (`runner-default` for each runner's own), for tests to find.
#[must_use]
pub(crate) fn row_id(model: Option<&str>) -> String {
    format!("tasks-model-{}", model.unwrap_or("runner-default"))
}

/// What a row's second line says: where the model runs.
#[must_use]
pub(crate) fn runs_on(model: Option<&str>) -> &'static str {
    match model {
        None => "The model each runner is set up with",
        Some(model) if on_acp(model) => "On the runner's ACP agent, no Claude account",
        Some(_) => "On Claude Code, on the runner's Claude accounts",
    }
}

/// The section: each runner's default, then the models, the default marked.
pub(super) fn section_of(store: &Entity<Store>, p: &Pal, cx: &App) -> Div {
    let held = store.read(cx);
    let problem = held.tasks_model_problem().map(str::to_owned);
    let Some(page) = held.tasks_model().cloned() else {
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
                TITLE,
                None,
                vec![note(p, line).into_any_element()],
                None,
            ))
            .children(problem.map(|problem| problem_line(p, problem)));
    };
    let mut rows = vec![
        note(
            p,
            "Coding tasks and sessions on your runners use it when they don't name a model. \
             A task can choose its own on its page.",
        )
        .into_any_element(),
        row(store, &page, None, p),
    ];
    rows.extend(
        page.options
            .iter()
            .map(|option| row(store, &page, Some(option), p)),
    );
    div()
        .flex()
        .flex_col()
        .gap(px(6.))
        .child(section(p, TITLE, None, rows, None))
        .children(problem.map(|problem| problem_line(p, problem)))
}

/// One choice: each runner's own default (`option` none) or a model; marked while it is the
/// default, a click on another makes it the default.
fn row(
    store: &Entity<Store>,
    page: &TasksModel,
    option: Option<&ModelOption>,
    p: &Pal,
) -> AnyElement {
    let choice: Option<ModelChoice> = option.map(choice_of);
    let model = choice.as_ref().map(|c| c.model.as_str());
    let on = page.default.as_ref().map(|c| c.model.as_str()) == model;
    let label = option.map_or("Each runner's default", |o| o.label.as_str());
    let line = runs_on(model);
    let spoken = a11y::line(&[label, if on { "the default" } else { "" }, line]);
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
        .id(ElementId::Name(row_id(model).into()))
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
                        .text_color(p.text)
                        .when(on, |d| d.font_weight(FontWeight::SEMIBOLD))
                        .child(label.to_owned()),
                )
                .child(
                    div()
                        .text_size(px(11.5))
                        .truncate()
                        .text_color(p.muted)
                        .child(line),
                ),
        )
        .when(!on, |d| {
            let store = store.clone();
            d.cursor_pointer()
                .hover(|d| d.bg(p.hover))
                .on_click(move |_, _, cx| {
                    let choice = choice.clone();
                    store.update(cx, |store, cx| store.choose_tasks_model(choice, cx));
                })
        });
    tab_stop(row, p).test_support().into_any_element()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_rows_line_says_where_it_runs() {
        assert_eq!(runs_on(None), "The model each runner is set up with");
        assert!(runs_on(Some("gemini-pro-orchestrator-neon")).contains("ACP agent"));
        assert!(runs_on(Some("claude-opus-5-5")).contains("Claude Code"));
        assert_eq!(row_id(None), "tasks-model-runner-default");
    }
}
