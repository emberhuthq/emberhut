//! The sidebar's Views section, under the top rows while the server has views: All tasks, the
//! built-in smart views (Needs you today, Stuck, Running now, Due this week, Mine, Recently
//! done), then the saved views pinned, each with how many tasks it keeps. A view opens Tasks
//! with its filter and order, titled with its name; a saved one's menu renames, unpins or
//! deletes it. The views are the server's, so they are the same on every device.

use emberhut_api::task_filter::TaskView;
use gpui_kit::assets::IconName;
use gpui_kit::component::menu::ContextMenuExt as _;
use gpui_kit::prelude::*;
use gpui_kit::{AnyElement, Div, ElementId, div, px};

use super::palette::Pal;
use super::sidebar::row;
use super::tasks::marks::glyph;
use super::tasks::view_actions;
use super::widgets::section_title;
use super::window::MainWindow;
use crate::store::Page;
use crate::store::tasks::views;

/// A view's icon: the built-in ones each their own, a saved one a bookmark.
fn view_icon(view: &TaskView) -> IconName {
    match view.id.as_str() {
        "needs-today" => IconName::Hand,
        "stuck" => IconName::CircleAlert,
        "running" => IconName::Play,
        "due-week" => IconName::CalendarDays,
        "mine" => IconName::User,
        "done-recent" => IconName::CircleCheck,
        _ => IconName::Bookmark,
    }
}

/// The section; empty while the server has no views or the tasks aren't listed.
pub(super) fn section(
    window: &MainWindow,
    p: &Pal,
    cx: &Context<'_, MainWindow>,
) -> Vec<AnyElement> {
    let store = window.store.read(cx);
    let Some(state) = store.state() else {
        return Vec::new();
    };
    if state.task_views.is_empty() || !crate::store::lookup::lists_tasks(state) {
        return Vec::new();
    }
    let on_tasks = window.column.read(cx).current() == Some(Page::Tasks);
    let list = store.task_filter();
    let mut rows: Vec<AnyElement> = vec![section_title(p, "Views").into_any_element()];
    let all = on_tasks && list.view.is_none() && list.is_empty();
    rows.push(
        view_row("view-all", "All tasks", IconName::Layers, None, all, p)
            .on_click(cx.listener(|this, _, window, cx| {
                this.store
                    .update(cx, |store, cx| store.pick_task_view(None, cx));
                this.open(Page::Tasks, window, cx);
            }))
            .into_any_element(),
    );
    for view in views::listed(state) {
        let selected = on_tasks && list.view.as_deref() == Some(view.id.as_str());
        let id = view.id.clone();
        let row = view_row(
            ElementId::Name(format!("view-{}", view.id).into()),
            &view.name,
            view_icon(view),
            Some(view.count),
            selected,
            p,
        )
        .on_click(cx.listener(move |this, _, window, cx| {
            this.store
                .update(cx, |store, cx| store.pick_task_view(Some(&id), cx));
            this.open(Page::Tasks, window, cx);
        }));
        if views::saved_id(view).is_some() {
            let (store, id, pinned) = (window.store.clone(), view.id.clone(), view.pinned);
            rows.push(
                row.context_menu(move |menu, _, _| view_actions(menu, &store, &id, pinned))
                    .into_any_element(),
            );
        } else {
            rows.push(row.into_any_element());
        }
    }
    rows
}

/// One view's row: its icon, name and count.
fn view_row(
    id: impl Into<ElementId>,
    name: &str,
    icon: IconName,
    count: Option<u32>,
    selected: bool,
    p: &Pal,
) -> gpui_kit::Stateful<Div> {
    let said = match count {
        Some(count) => format!("{name}, {count} tasks"),
        None => name.to_owned(),
    };
    row(id, selected, p)
        .aria_label(said)
        .child(glyph(icon, if selected { p.accent } else { p.muted }, 14.))
        .child(div().truncate().child(name.to_owned()))
        .child(div().flex_1())
        .children(count.map(|count| {
            div()
                .text_size(px(11.5))
                .text_color(p.faint)
                .child(count.to_string())
        }))
}
