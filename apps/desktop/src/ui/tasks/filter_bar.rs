//! The filter pills row above the Tasks list: `+ Filter` (a popover of every facet's values,
//! each a chip with its count), one removable pill per facet picked (past two, they fold into
//! `N filters ▾` with Clear beside it), and the Sort menu on the right.
//!
//! The counts are the server's: what picking that value would keep, the other facets as they
//! are. A value no task has is greyed; one picked is filled, with a check.

use emberhut_api::task_filter::{Facet, FacetCounts, FacetValue, TaskQueryAnswer, TaskSort};
use gpui_kit::assets::IconName;
use gpui_kit::component::Disableable as _;
use gpui_kit::component::Sizable as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::menu::{DropdownMenu as _, PopupMenuItem};
use gpui_kit::component::popover::Popover;
use gpui_kit::component::spinner::Spinner;
use gpui_kit::prelude::*;
use gpui_kit::{AnyElement, Div, ElementId, Entity, FontWeight, SharedString, div, px};

use super::TasksView;
use super::marks::glyph;
use crate::prose::direction;
use crate::store::Store;
use crate::store::tasks::filter::{ListFilter, SORTS, pill_text, sort_name};
use crate::store::tasks::views::ViewSheet;
use crate::ui::a11y::Accessible as _;
use crate::ui::controls::tab_stop;
use crate::ui::palette::{Pal, pal};

/// The facets shown while the projects are hidden leave Project out.
fn offered(answer: Option<&TaskQueryAnswer>, hides_projects: bool) -> Vec<&FacetCounts> {
    answer.map_or_default(|answer| {
        answer
            .facets
            .iter()
            .filter(|counts| !counts.values.is_empty())
            .filter(|counts| !(hides_projects && counts.facet == Facet::Project))
            .collect()
    })
}

/// The row.
pub(super) fn bar(view: &TasksView, p: &Pal, cx: &mut Context<'_, TasksView>) -> Div {
    let store = view.store.clone();
    let list = store.read(cx).task_filter();
    let add = filter_button(view, &list, cx);
    let read = store.read(cx);
    let counts: Vec<FacetCounts> = read
        .tasks()
        .query()
        .answer()
        .map_or_default(|answer| answer.facets.clone());
    let state = read.state();
    let pills: Vec<(Facet, String)> = list
        .picks()
        .map(|pick| (pick.facet.clone(), pill_text(pick, &counts, state)))
        .collect();
    let mut row = div()
        .flex()
        .flex_wrap()
        .items_center()
        .gap(px(6.))
        .px(px(8.))
        .py(px(6.))
        .child(add);
    if pills.len() > 2 {
        row = row.children(folded(&store, &list, pills, p));
    } else {
        for (facet, text) in pills {
            let next = list.without(&facet);
            let id = ElementId::Name(format!("task-pill-{}", facet.as_str()).into());
            row = row.child(pill(&store, id, text, next, p));
        }
    }
    let text = list.filter.text.trim();
    if !text.is_empty() {
        let mut next = list.cleared();
        next.filter.facets.clone_from(&list.filter.facets);
        row = row.child(pill(
            &store,
            "task-pill-words".into(),
            format!("“{text}”"),
            next,
            p,
        ));
    }
    row.child(div().flex_1())
        .child(sort_menu(&store, list.sort.as_ref()))
}

/// A removable pill: `text` and ✕; a click leaves `next`.
fn pill(
    store: &Entity<Store>,
    id: ElementId,
    text: String,
    next: ListFilter,
    p: &Pal,
) -> impl IntoElement {
    let store = store.clone();
    tab_stop(
        div()
            .id(id)
            .border_1()
            .button_named(format!("{text}. Remove this filter"))
            .flex()
            .items_center()
            .gap(px(4.))
            .max_w_full()
            .px(px(10.))
            .py(px(3.))
            .rounded_full()
            .bg(p.accent_soft)
            .text_color(p.accent)
            .text_size(px(12.))
            .font_weight(FontWeight::MEDIUM)
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            // A long project's name ends in "…" inside the bar.
            .child(div().min_w_0().truncate().child(direction::marked(&text)))
            .child(glyph(IconName::X, p.accent, 11.))
            .on_click(move |_, _, cx| set(&store, next.clone(), cx)),
        p,
    )
}

/// Past two pills: `N filters ▾` (a menu of them, each removed by a click) and Clear.
fn folded(
    store: &Entity<Store>,
    list: &ListFilter,
    pills: Vec<(Facet, String)>,
    p: &Pal,
) -> [AnyElement; 2] {
    let count = pills.len();
    let (menu_store, menu_list) = (store.clone(), list.clone());
    let menu = Button::new("task-filters-folded")
        .label(format!("{count} filters"))
        .small()
        .primary()
        .dropdown_caret(true)
        .accessibility_label(format!("{count} filters on: show them"))
        .dropdown_menu(move |mut menu, _, _| {
            for (facet, text) in &pills {
                let (store, next) = (menu_store.clone(), menu_list.without(facet));
                menu = menu.item(
                    PopupMenuItem::new(format!("{text}  ✕"))
                        .on_click(move |_, _, cx| set(&store, next.clone(), cx)),
                );
            }
            menu
        });
    let (clear_store, cleared) = (store.clone(), list.cleared());
    let clear = tab_stop(
        div()
            .id("task-filters-clear")
            .button_named("Clear the filters")
            .border_1()
            .rounded(px(6.))
            .px(px(6.))
            .text_size(px(12.))
            .text_color(p.accent)
            .cursor_pointer()
            .child("Clear")
            .on_click(move |_, _, cx| set(&clear_store, cleared.clone(), cx)),
        p,
    );
    [menu.into_any_element(), clear.into_any_element()]
}

fn set(store: &Entity<Store>, next: ListFilter, cx: &mut gpui_kit::App) {
    store.update(cx, |store, cx| store.set_task_filter(next, cx));
}

/// The Sort menu: `↓ Deadline`, each order checked when it is the one.
fn sort_menu(store: &Entity<Store>, sort: Option<&TaskSort>) -> impl IntoElement {
    let current = sort.cloned().unwrap_or(TaskSort::Board);
    let store = store.clone();
    Button::new("task-sort")
        .label(format!("↓ {}", sort_name(&current)))
        .small()
        .ghost()
        .dropdown_caret(true)
        .accessibility_label(format!("Sorted by {}", sort_name(&current).to_lowercase()))
        .dropdown_menu(move |mut menu, _, _| {
            menu = menu.item(PopupMenuItem::label("Sort by"));
            for sort in SORTS {
                let store = store.clone();
                let checked = sort == current;
                menu = menu.item(
                    PopupMenuItem::new(sort_name(&sort).to_owned())
                        .checked(checked)
                        .on_click(move |_, _, cx| {
                            let sort = sort.clone();
                            store.update(cx, |store, cx| store.sort_tasks(sort, cx));
                        }),
                );
            }
            menu
        })
}

/// `+ Filter`, and its popover while it is open.
fn filter_button(view: &TasksView, list: &ListFilter, cx: &mut Context<'_, TasksView>) -> Popover {
    let store = view.store.clone();
    let this = cx.entity();
    let on = list.count() > 0;
    let trigger = Button::new("task-filter-add")
        .label("Filter")
        .icon(IconName::Plus)
        .small()
        .accessibility_label("Filter the tasks");
    let trigger = if on {
        trigger.primary()
    } else {
        trigger.outline()
    };
    let opened = this.clone();
    Popover::new("task-filter-pop")
        .open(view.filter_open)
        .on_open_change(move |open, _, cx| {
            let open = *open;
            opened.update(cx, |view, cx| view.set_filter_open(open, cx));
        })
        .trigger(trigger)
        .content(move |_, _, cx| filter_sheet(&store, &this, cx))
}

/// The popover's body: a section per facet, every value a chip with its count, and the footer.
fn filter_sheet(store: &Entity<Store>, view: &Entity<TasksView>, cx: &gpui_kit::App) -> AnyElement {
    let p = pal(cx);
    let read = store.read(cx);
    let list = read.task_filter();
    let answer = read.tasks().query().answer();
    div()
        .flex()
        .flex_col()
        .gap(px(10.))
        .w(px(360.))
        .child(
            div()
                .flex()
                .items_baseline()
                .gap(px(6.))
                .child(
                    div()
                        .text_size(px(13.5))
                        .font_weight(FontWeight::SEMIBOLD)
                        .child("Filter"),
                )
                .child(
                    div()
                        .text_size(px(11.5))
                        .text_color(p.muted)
                        .child("counts in this list"),
                ),
        )
        .child(
            div()
                .id("task-filter-scroll")
                .max_h(px(420.))
                .overflow_y_scroll()
                .child(facet_sections(store, read, &list, &p)),
        )
        .child(footer(
            store,
            view,
            list.filter.is_empty(),
            answer.map(|answer| answer.total),
            &p,
        ))
        .into_any_element()
}

/// Every facet's section, or why there are none yet.
fn facet_sections(store: &Entity<Store>, read: &Store, list: &ListFilter, p: &Pal) -> Div {
    let query = read.tasks().query();
    let facets = offered(query.answer(), read.hides_projects());
    let mut body = div().flex().flex_col().gap(px(10.)).pr(px(6.));
    if facets.is_empty() {
        body = body.child(match query.failure().filter(|_| !query.is_waiting()) {
            None => div()
                .flex()
                .items_center()
                .gap(px(8.))
                .text_size(px(12.5))
                .text_color(p.muted)
                .child(Spinner::new().small().color(p.muted))
                .child("Counting…"),
            Some(reason) => div()
                .text_size(px(12.5))
                .text_color(p.muted)
                .child(format!("No filters from this server: {reason}")),
        });
    }
    for counts in facets {
        let mut chips = div().flex().flex_wrap().gap(px(6.));
        for value in &counts.values {
            chips = chips.child(chip(store, list, &counts.facet, value, p));
        }
        body = body.child(
            div()
                .flex()
                .flex_col()
                .gap(px(6.))
                .child(
                    div()
                        .text_size(px(10.5))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(p.muted)
                        .child(counts.label.to_uppercase()),
                )
                .child(chips),
        );
    }
    body
}

/// Save as view… (with a filter on) and Show N tasks.
fn footer(
    store: &Entity<Store>,
    view: &Entity<TasksView>,
    unfiltered: bool,
    total: Option<u32>,
    p: &Pal,
) -> Div {
    let (save_store, save_view) = (store.clone(), view.clone());
    let close = view.clone();
    div()
        .flex()
        .items_center()
        .gap(px(8.))
        .pt(px(10.))
        .border_t_1()
        .border_color(p.border)
        .child(
            Button::new("task-filter-save")
                .label("Save as view…")
                .small()
                .outline()
                .disabled(unfiltered)
                .on_click(move |_, _, cx| {
                    save_view.update(cx, |view, cx| view.set_filter_open(false, cx));
                    save_store.update(cx, |store, cx| {
                        store.open_view_sheet(Some(ViewSheet::Save), cx);
                    });
                }),
        )
        .child(div().flex_1())
        .child(
            Button::new("task-filter-show")
                .label(total.map_or_else(
                    || "Show tasks".to_owned(),
                    |total| format!("Show {total} {}", if total == 1 { "task" } else { "tasks" }),
                ))
                .small()
                .primary()
                .on_click(move |_, _, cx| {
                    close.update(cx, |view, cx| view.set_filter_open(false, cx));
                }),
        )
}

/// One value's chip: its words and count; filled with a check when picked, greyed at none.
fn chip(
    store: &Entity<Store>,
    list: &ListFilter,
    facet: &Facet,
    value: &FacetValue,
    p: &Pal,
) -> impl IntoElement {
    let picked = list.has(facet, &value.value);
    let empty = value.count == 0 && !picked;
    let (store, facet_on, word) = (store.clone(), facet.clone(), value.value.clone());
    let said: SharedString = format!(
        "{}: {}, {} {}{}",
        facet.label(),
        value.label,
        value.count,
        if value.count == 1 { "task" } else { "tasks" },
        if picked { ", picked" } else { "" }
    )
    .into();
    let chip = div()
        .id(ElementId::Name(
            format!("chip-{}-{}", facet.as_str(), value.value).into(),
        ))
        .button_named(said)
        .flex()
        .items_center()
        .gap(px(5.))
        .px(px(9.))
        .py(px(3.))
        .rounded_full()
        .border_1()
        .text_size(px(12.))
        .cursor_pointer();
    let chip = if picked {
        chip.bg(p.accent)
            .border_color(p.accent)
            .text_color(p.on_accent)
            .child(glyph(IconName::Check, p.on_accent, 11.))
    } else if empty {
        chip.border_color(p.border).text_color(p.faint)
    } else {
        chip.border_color(p.border)
            .bg(p.hover)
            .text_color(p.text)
            .hover(|d| d.bg(p.pressed))
    };
    let count_color = if picked {
        p.on_accent
    } else if empty {
        p.faint
    } else {
        p.muted
    };
    tab_stop(
        chip.child(value.label.clone())
            .child(
                div()
                    .text_size(px(11.))
                    .text_color(count_color)
                    .child(value.count.to_string()),
            )
            .on_click(move |_, _, cx| {
                store.update(cx, |store, cx| {
                    store.toggle_task_facet(&facet_on, &word, cx);
                });
            }),
        p,
    )
}
