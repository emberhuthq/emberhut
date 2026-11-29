//! Tasks: the list by where each task stands (Needs you, Blocked, Running, Waiting on others,
//! Idle, Not started) under a search over every task and the filter pills, with the view it is
//! (its name as the title), New task in the head, the Needs you line on top, the archived tasks
//! folded at the foot, and an empty state that says whether nothing is open or the filter
//! hides it. Words typed in the search that read as a filter are offered in a card above the
//! results; the Save view sheet opens over the list.
//!
//! On a server that keeps plans, Tasks is the main place: under Needs you come what runs and
//! what is blocked, each row with its plan, and at the foot the sessions with no task as items
//! of their own (waiting, running, then the last day's), with a way to every session, so no
//! work leaves the screen.

mod filter_bar;
mod loose;
pub(crate) mod marks;
mod offer;
pub(crate) mod plan_marks;
pub(crate) mod row;
mod sheet;
pub(crate) mod swipe;
pub(crate) mod tick;

use emberhut_api::health_today::HealthToday;
use emberhut_api::state::State;
use emberhut_api::tasks::Issue;
use gpui_kit::Focusable as _;
use gpui_kit::assets::IconName;
use gpui_kit::component::Sizable as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::menu::{DropdownMenu as _, PopupMenuItem};
use gpui_kit::component::spinner::Spinner;
use gpui_kit::prelude::*;
use gpui_kit::{App, Div, Entity, FontWeight, ScrollHandle, SharedString, Window, div, px};
use jiff::civil::Date;

use self::marks::{glyph, progress, thousands};
use self::row::Look;
use self::swipe::RowSwipes;
use super::controls::tab_stop;
use super::palette::{Pal, pal};
use super::widgets::scroller;
use crate::brand::APP_NAME;
use crate::store::lookup;
use crate::store::tasks::clock;
use crate::store::tasks::filter::{ListFilter, describe};
use crate::store::tasks::list::{self, TaskList};
use crate::store::tasks::loose::{self as loose_sessions, Loose};
use crate::store::tasks::search::Found;
use crate::store::tasks::views::{self, ViewSheet};
use crate::store::tasks::words;
use crate::store::{Page, Store};
use crate::ui::a11y::Accessible as _;
use emberhut_api::task_filter::TaskState;

/// How often the running marks turn.
const TURN_EVERY: std::time::Duration = std::time::Duration::from_secs(1);

/// The Tasks page.
pub(crate) struct TasksView {
    store: Entity<Store>,
    search: Entity<InputState>,
    new_title: Entity<InputState>,
    /// The New task field is open.
    adding: bool,
    scroll: ScrollHandle,
    /// The swipe over the rows.
    swipes: RowSwipes,
    /// How far the running marks have turned.
    turn: u8,
    /// The Save view sheet's name field.
    view_name: Entity<InputState>,
    /// The sheet's Pin switch.
    sheet_pinned: bool,
    /// The sheet the name field was last filled for.
    sheet_seen: Option<ViewSheet>,
    /// The filter's popover is open.
    filter_open: bool,
}

impl TasksView {
    /// The page over `store`.
    pub(crate) fn new(
        store: Entity<Store>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> Self {
        cx.observe_in(&store, window, |this, _, window, cx| {
            this.follow_sheet(window, cx);
        })
        .detach();
        let search = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder("Find a task, or say “website blocked this week”")
        });
        cx.subscribe_in(&search, window, |this, input, event: &InputEvent, _, cx| {
            if matches!(event, InputEvent::Change) {
                let text = input.read(cx).value().to_string();
                this.store
                    .update(cx, |store, cx| store.search_tasks(&text, cx));
            }
        })
        .detach();
        let new_title = cx.new(|cx| InputState::new(window, cx).placeholder("What needs doing?"));
        cx.subscribe_in(
            &new_title,
            window,
            |this, _, event: &InputEvent, window, cx| {
                if matches!(event, InputEvent::PressEnter { .. }) {
                    this.add(window, cx);
                }
            },
        )
        .detach();
        let view_name = cx.new(|cx| InputState::new(window, cx).placeholder("Name the view"));
        cx.subscribe_in(&view_name, window, |this, _, event: &InputEvent, _, cx| {
            if matches!(event, InputEvent::PressEnter { .. }) {
                this.finish_sheet(cx);
            }
        })
        .detach();
        Self {
            store,
            search,
            new_title,
            adding: false,
            scroll: ScrollHandle::new(),
            swipes: RowSwipes::default(),
            turn: 0,
            view_name,
            sheet_pinned: true,
            sheet_seen: None,
            filter_open: false,
        }
        .turning(cx)
    }

    /// The store changed: a sheet newly open fills its name field (a rename with the view's
    /// name) and takes the focus.
    fn follow_sheet(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let read = self.store.read(cx);
        let sheet = read.tasks().sheet().cloned();
        if sheet != self.sheet_seen {
            let name = match &sheet {
                Some(ViewSheet::Rename(id)) => read
                    .state()
                    .and_then(|state| views::find(state, id))
                    .map(|view| view.name.clone()),
                _ => None,
            };
            if sheet.is_some() {
                self.sheet_pinned = true;
                let name = name.unwrap_or_default();
                self.view_name
                    .update(cx, |input, cx| input.set_value(name, window, cx));
                let focus = self.view_name.read(cx).focus_handle(cx);
                window.focus(&focus, cx);
            }
            self.sheet_seen = sheet;
        }
        cx.notify();
    }

    /// Opens the filter's popover (its counts are asked for) or closes it.
    pub(super) fn set_filter_open(&mut self, open: bool, cx: &mut Context<'_, Self>) {
        self.filter_open = open;
        if open {
            self.store.update(cx, Store::want_task_counts);
        }
        cx.notify();
    }

    /// Turns the running marks a quarter once a second while the list shows a running task with
    /// a plan (never under Reduce motion): one redraw a second rather than one a frame, which
    /// a long list can't afford.
    fn turning(self, cx: &mut Context<'_, Self>) -> Self {
        cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(TURN_EVERY).await;
                let going = this.update(cx, |this, cx| {
                    let store = this.store.read(cx);
                    let runs = store.keeps_plans()
                        && store.shows_page(Page::Tasks)
                        && store.state().is_some_and(|state| {
                            state.issues.iter().any(|task| {
                                task.plan.is_some() && words::doing(task) == words::Doing::Running
                            })
                        });
                    if runs && !crate::motion::reduced(cx) {
                        this.turn = this.turn.wrapping_add(1);
                        cx.notify();
                    }
                });
                if going.is_err() {
                    break;
                }
            }
        })
        .detach();
        self
    }

    /// Adds the task typed in the New task field, and closes it.
    fn add(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let title = self.new_title.read(cx).value().to_string();
        self.store
            .update(cx, |store, cx| store.create_task(&title, cx));
        self.close_new(window, cx);
    }

    fn close_new(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        self.new_title
            .update(cx, |input, cx| input.set_value("", window, cx));
        self.adding = false;
        cx.notify();
    }

    /// The head: the view's name (Tasks for All; a menu of every view), how many it lists
    /// (and how many run), what a view shows under it, a saved view's menu, New task.
    fn head(&self, p: &Pal, count: usize, running: usize, cx: &Context<'_, Self>) -> Div {
        let read = self.store.read(cx);
        let list = read.task_filter();
        let view = list
            .view
            .as_deref()
            .and_then(|id| read.state().and_then(|state| views::find(state, id)));
        let title = view.map_or_else(|| "Tasks".to_owned(), |view| view.name.clone());
        let about = view.map(|_| {
            let counts = read
                .tasks()
                .query()
                .answer()
                .map_or_default(|answer| answer.facets.clone());
            describe(&list, &counts, read.state())
        });
        let saved = view.filter(|view| !view.builtin).cloned();
        let menu = Self::views_menu(&self.store, read, &title);
        div()
            .flex()
            .flex_col()
            .justify_center()
            .min_h(px(52.))
            .py(px(6.))
            .px(px(24.))
            .border_b_1()
            .border_color(p.border)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(10.))
                    .child(menu)
                    .child(
                        div()
                            .text_size(px(12.))
                            .text_color(p.muted)
                            .child(if running > 0 {
                                format!("{count} open · {running} running")
                            } else {
                                format!("{count} open")
                            }),
                    )
                    .child(div().flex_1())
                    .children(saved.map(|view| Self::saved_menu(&self.store, &view)))
                    .child(Self::new_button(p, cx)),
            )
            .children(about.map(|about| {
                div()
                    .truncate()
                    .text_size(px(11.5))
                    .text_color(p.muted)
                    .child(about)
            }))
    }

    /// The title, a menu of every view: All, the built-in ones, the pinned ones, the others.
    fn views_menu(store: &Entity<Store>, read: &Store, title: &str) -> impl IntoElement + use<> {
        let state = read.state();
        let current = read.task_filter().view;
        let listed: Vec<(String, String, u32)> = state.map_or_default(|state| {
            views::listed(state)
                .into_iter()
                .chain(views::unpinned(state))
                .map(|view| (view.id.clone(), view.name.clone(), view.count))
                .collect()
        });
        let store = store.clone();
        let empty = read.task_filter().is_empty();
        Button::new("tasks-title")
            .label(title.to_owned())
            .ghost()
            .dropdown_caret(!listed.is_empty())
            .accessibility_label(format!("{title}: pick a view"))
            .dropdown_menu(move |mut menu, _, _| {
                let all = store.clone();
                menu = menu.item(
                    PopupMenuItem::new("All tasks")
                        .checked(current.is_none() && empty)
                        .on_click(move |_, _, cx| {
                            all.update(cx, |store, cx| store.pick_task_view(None, cx));
                        }),
                );
                for (id, name, count) in &listed {
                    let (store, id) = (store.clone(), id.clone());
                    menu = menu.item(
                        PopupMenuItem::new(format!("{name}  {count}"))
                            .checked(current.as_deref() == Some(id.as_str()))
                            .on_click(move |_, _, cx| {
                                store.update(cx, |store, cx| store.pick_task_view(Some(&id), cx));
                            }),
                    );
                }
                menu
            })
    }

    /// A saved view's menu: Rename…, Pin or Unpin, Delete.
    fn saved_menu(
        store: &Entity<Store>,
        view: &emberhut_api::task_filter::TaskView,
    ) -> impl IntoElement + use<> {
        let (store, id, pinned) = (store.clone(), view.id.clone(), view.pinned);
        Button::new("tasks-view-menu")
            .icon(IconName::Ellipsis)
            .ghost()
            .small()
            .accessibility_label(format!("{}: rename, pin or delete", view.name))
            .dropdown_menu(move |menu, _, _| view_actions(menu, &store, &id, pinned))
    }

    /// New task.
    fn new_button(p: &Pal, cx: &Context<'_, Self>) -> Button {
        Button::new("new-task")
            .ghost()
            .small()
            .icon(glyph(IconName::Plus, p.muted, 15.))
            .tooltip("New task")
            .on_click(cx.listener(|this, _, window, cx| {
                this.adding = true;
                let focus = this.new_title.read(cx).focus_handle(cx);
                window.focus(&focus, cx);
                cx.notify();
            }))
    }

    /// The New task field, while it is open.
    fn new_task(&self, p: &Pal, hides_projects: bool, cx: &Context<'_, Self>) -> Div {
        let note = if hides_projects {
            "It's yours.".to_owned()
        } else {
            format!("It's yours. {APP_NAME} puts it in a project.")
        };
        div()
            .flex()
            .flex_col()
            .gap(px(6.))
            .mx(px(8.))
            .mt(px(10.))
            .p(px(12.))
            .rounded(px(10.))
            .border_1()
            .border_color(p.border)
            .bg(p.card)
            .child(
                div()
                    .text_size(px(13.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child("New task"),
            )
            .child(Input::new(&self.new_title))
            .child(div().text_size(px(11.5)).text_color(p.muted).child(note))
            .child(
                div()
                    .flex()
                    .gap(px(6.))
                    .justify_end()
                    .child(
                        Button::new("new-task-cancel")
                            .label("Cancel")
                            .small()
                            .on_click(
                                cx.listener(|this, _, window, cx| this.close_new(window, cx)),
                            ),
                    )
                    .child(
                        Button::new("new-task-add")
                            .label("Add")
                            .small()
                            .primary()
                            .on_click(cx.listener(|this, _, window, cx| this.add(window, cx))),
                    ),
            )
    }
}

impl Render for TasksView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let p = pal(cx);
        let today = jiff::ZonedDateTime::now().date();
        let store_entity = self.store.clone();
        let mut body = div()
            .flex()
            .flex_col()
            .px(px(16.))
            .py(px(4.))
            .max_w(px(980.));
        let hides_projects = self.store.read(cx).hides_projects();
        if self.adding {
            body = body.child(self.new_task(&p, hides_projects, cx));
        }
        body = body.child(div().px(px(8.)).pt(px(10.)).child(Input::new(&self.search)));
        let bar = filter_bar::bar(self, &p, cx);
        let store = self.store.read(cx);
        let search = store.tasks().search();
        if search.is_on()
            && let Some(offer) = store.tasks().parse().offer()
        {
            body = body.child(self.offer_card(offer, &p, cx));
        }
        if let Some(sheet) = store.tasks().sheet() {
            body = body.child(self.view_sheet(sheet, &p, cx));
        }
        body = body.child(bar);
        let store = self.store.read(cx);
        let Some(state) = store.state() else {
            return div()
                .size_full()
                .flex()
                .flex_col()
                .child(self.head(&p, 0, 0, cx))
                .child(
                    scroller("tasks-scroll", &self.scroll)
                        .child(body.child(loading(&p, "Loading…"))),
                );
        };
        let filter = store.task_filter();
        let query = store.tasks().query();
        let (list, waiting) = shown_list(store, state, &filter);
        // The sessions with no task go with the list only when nothing narrows it.
        let loose = if store.keeps_plans() && filter.is_empty() {
            loose_sessions::loose(state, jiff::Timestamp::now())
        } else {
            Loose::default()
        };
        // Gathered once for every row: only a running task's row reads them.
        let sessions: Vec<&emberhut_api::work::RunnerSession> = if store.keeps_plans() {
            crate::store::sessions::lists::all(state)
                .into_iter()
                .filter(|session| !session.tasks.is_empty())
                .collect()
        } else {
            Vec::new()
        };
        let rows = Rows {
            store: &store_entity,
            read: store,
            state,
            p: &p,
            today,
            hides_projects,
            swipes: &self.swipes,
            cx,
            turn: self.turn,
            sessions: &sessions,
        };
        if search.is_on() {
            body = body.child(section_head(&p, "Tasks".into(), None, None));
            body = rows.found(body, search.lookup().found(), search.text());
        } else {
            if let Some((head, parts)) = views::needs_line(state, store.needs_count()) {
                body = body.child(needs_row(&p, head, parts, cx));
            }
            if waiting {
                body = body.child(loading(&p, "Filtering…"));
            } else {
                body = rows.list(body, &list, &loose, filter.is_empty());
            }
            if let Some(reason) = query.failure().filter(|_| !filter.is_empty()) {
                body = body.child(note(&p, format!("The filter didn't apply: {reason}")));
            }
            body = body.child(archived_fold(&store_entity, &rows, &p));
        }
        let count = list.len();
        let running = list.of(&TaskState::Running).len();
        div()
            .size_full()
            .flex()
            .flex_col()
            .child(self.head(&p, count, running, cx))
            .child(scroller("tasks-scroll", &self.scroll).child(body))
    }
}

/// The list to show for `filter`, and whether it is still coming: filtered, the server's;
/// an older server without filters keeps the board.
fn shown_list<'a>(store: &'a Store, state: &'a State, filter: &ListFilter) -> (TaskList<'a>, bool) {
    let gone = store.answers().gone();
    let query = store.tasks().query();
    if filter.is_empty() {
        (TaskList::board(state, gone), false)
    } else if let Some(answer) = query.answer() {
        (
            TaskList::found(state, &answer.tasks, answer.total, gone, filter),
            false,
        )
    } else if query.failure().is_some() {
        (TaskList::board(state, gone), false)
    } else {
        (TaskList::default(), true)
    }
}

/// A saved view's actions on `menu`: Rename…, Pin or Unpin, Delete.
pub(crate) fn view_actions(
    mut menu: gpui_kit::component::menu::PopupMenu,
    store: &Entity<Store>,
    id: &str,
    pinned: bool,
) -> gpui_kit::component::menu::PopupMenu {
    let (rename, pin, delete) = (store.clone(), store.clone(), store.clone());
    let (rename_id, pin_id, delete_id) = (id.to_owned(), id.to_owned(), id.to_owned());
    menu = menu
        .item(
            PopupMenuItem::new("Rename…").on_click(move |_, window, cx| {
                let sheet = Some(ViewSheet::Rename(rename_id.clone()));
                rename.update(cx, |store, cx| store.open_view_sheet(sheet, cx));
                crate::ui::column::open(Page::Tasks, window, cx);
            }),
        )
        .item(
            PopupMenuItem::new(if pinned { "Unpin" } else { "Pin" }).on_click(move |_, _, cx| {
                pin.update(cx, |store, cx| store.pin_task_view(&pin_id, !pinned, cx));
            }),
        )
        .item(PopupMenuItem::new("Delete").on_click(move |_, _, cx| {
            delete.update(cx, |store, cx| store.drop_task_view(&delete_id, cx));
        }));
    menu
}

/// The Needs you line on top of the list: `51 need you · 8 later`, its parts under it; it
/// opens Needs you.
fn needs_row(
    p: &Pal,
    head: String,
    parts: Option<String>,
    cx: &Context<'_, TasksView>,
) -> impl IntoElement {
    tab_stop(
        div()
            .id("tasks-needs-you")
            .border_1()
            .button_named(match &parts {
                Some(parts) => format!("{head}: {parts}. Open Needs you"),
                None => format!("{head}. Open Needs you"),
            })
            .flex()
            .items_center()
            .gap(px(10.))
            .mx(px(8.))
            .mt(px(10.))
            .px(px(12.))
            .py(px(9.))
            .rounded(px(10.))
            .bg(p.accent_soft)
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            .child(glyph(IconName::Hand, p.accent, 15.))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .child(
                        div()
                            .text_size(px(13.5))
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(p.accent)
                            .child(head),
                    )
                    .children(
                        parts.map(|parts| {
                            div().text_size(px(11.5)).text_color(p.muted).child(parts)
                        }),
                    ),
            )
            .child(glyph(IconName::ChevronRight, p.muted, 14.))
            .on_click(cx.listener(|_, _, window, cx| {
                crate::ui::column::open(Page::Needs, window, cx);
            })),
        p,
    )
}

/// What the rows are drawn with.
struct Rows<'a> {
    store: &'a Entity<Store>,
    read: &'a Store,
    state: &'a State,
    p: &'a Pal,
    today: Date,
    hides_projects: bool,
    swipes: &'a RowSwipes,
    cx: &'a App,
    turn: u8,
    /// The sessions that work on tasks, gathered once a render.
    sessions: &'a [&'a emberhut_api::work::RunnerSession],
}

impl Rows<'_> {
    /// A row of `task`, and its subtasks under it when they are open.
    fn task(&self, mut column: Div, task: &Issue) -> Div {
        let project = if self.hides_projects {
            None
        } else {
            lookup::project_name(self.state, task.pid)
        };
        let open = self.read.tasks().shows_subtasks(task.id);
        let under = list::under(self.state, task);
        let look = Look {
            project,
            today: self.today,
            health: self.state.health.as_ref(),
            open,
            nested: false,
            under: under.as_deref(),
            swipes: Some(self.swipes),
            ticked: self.read.is_ticked(task.id),
            turn: self.turn,
            sessions: self.sessions,
        };
        column = column.child(row::row(self.store, self.p, task, look, self.cx));
        if open {
            for subtask in list::subtasks(self.state, task.id, self.read.answers().gone()) {
                column = column.child(row::row(
                    self.store,
                    self.p,
                    subtask,
                    Look {
                        nested: true,
                        under: None,
                        open: false,
                        ticked: false,
                        ..look
                    },
                    self.cx,
                ));
            }
        }
        column
    }

    /// The list's sections, the health card on top when nothing narrows it, the empty state
    /// and what the filter hides; with plans, the sessions with no task (`loose`).
    fn list(&self, mut body: Div, list: &TaskList<'_>, loose: &Loose<'_>, unfiltered: bool) -> Div {
        let p = self.p;
        if let Some(health) = self.state.health.as_ref().filter(|_| unfiltered) {
            body = body.child(div().pt(px(12.)).child(health_card(p, health)));
        }
        for section in &list.sections {
            body = body.child(section_head(
                p,
                section.title.clone().into(),
                Some(section.tasks.len()),
                section.state.as_ref(),
            ));
            for task in &section.tasks {
                body = self.task(body, task);
            }
        }
        if !loose.is_empty() {
            body = body.child(loose::section_head(p, loose.len()));
            body = body.children(
                loose
                    .waiting
                    .iter()
                    .chain(&loose.running)
                    .chain(&loose.recent)
                    .map(|session| self.session(session)),
            );
        }
        if list.is_empty() && loose.is_empty() {
            body = body.child(
                div()
                    .px(px(8.))
                    .py(px(18.))
                    .text_size(px(13.))
                    .text_color(p.muted)
                    .child(list.empty_text()),
            );
        }
        if list.hidden > 0 {
            let store = self.store.clone();
            body = body.child(tab_stop(
                div()
                    .id("filter-show-all")
                    .border_1()
                    .rounded(px(6.))
                    .px(px(8.))
                    .py(px(8.))
                    .text_size(px(12.))
                    .text_color(p.muted)
                    .cursor_pointer()
                    .hover(|d| d.text_color(p.accent))
                    .child(format!(
                        "{} more hidden by the filter · Show all",
                        list.hidden
                    ))
                    .on_click(move |_, _, cx| {
                        store.update(cx, |store, cx| {
                            let all = store.task_filter().cleared();
                            store.set_task_filter(ListFilter { view: None, ..all }, cx);
                        });
                    }),
                p,
            ));
        }
        body
    }

    /// A session with no task, as an item of the list: it opens the session.
    fn session(&self, session: &emberhut_api::work::RunnerSession) -> gpui_kit::AnyElement {
        loose::row(self.store, self.p, session)
    }

    /// Tasks found by the server: a spinner while they come, `No task matches …` when none do.
    fn found(&self, mut body: Div, found: Found<'_>, query: &str) -> Div {
        let p = self.p;
        match found {
            Found::Idle => body,
            Found::Loading => body.child(loading(p, "Looking…")),
            Found::Failed(reason) => body.child(note(p, reason.to_owned())),
            Found::Tasks(tasks) => {
                let shown: Vec<&Issue> = tasks
                    .iter()
                    .filter(|task| !self.read.is_gone(task.id))
                    .collect();
                if shown.is_empty() {
                    let text = if query.trim().is_empty() {
                        "Nothing here yet.".to_owned()
                    } else {
                        format!("No task matches “{}”.", query.trim())
                    };
                    return body.child(note(p, text));
                }
                for task in shown {
                    body = self.task(body, task);
                }
                body
            }
        }
    }
}

/// A section's title, its count beside it, colored by where its tasks stand.
fn section_head(
    p: &Pal,
    title: SharedString,
    count: Option<usize>,
    state: Option<&TaskState>,
) -> Div {
    let color = match state {
        Some(TaskState::NeedsYou) => p.accent,
        Some(TaskState::Blocked) => p.danger,
        _ => p.muted,
    };
    div()
        .flex()
        .items_center()
        .gap(px(8.))
        .px(px(8.))
        .pt(px(16.))
        .pb(px(6.))
        .child(
            div()
                .text_size(px(12.))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(color)
                .child(title),
        )
        .children(count.filter(|&count| count > 0).map(|count| {
            div()
                .text_size(px(11.5))
                .text_color(p.faint)
                .child(count.to_string())
        }))
}

/// A grey line in a list.
fn note(p: &Pal, text: impl Into<SharedString>) -> Div {
    div()
        .px(px(8.))
        .py(px(10.))
        .text_size(px(13.))
        .text_color(p.muted)
        .child(text.into())
}

/// A spinner and its words.
pub(crate) fn loading(p: &Pal, text: &'static str) -> Div {
    div()
        .flex()
        .items_center()
        .gap(px(8.))
        .px(px(8.))
        .py(px(10.))
        .text_size(px(12.5))
        .text_color(p.muted)
        .child(Spinner::new().small().color(p.muted))
        .child(text)
}

/// Today from the phone's Health: steps toward the daily target, exercise minutes, and when
/// the phone last sent them.
fn health_card(p: &Pal, health: &HealthToday) -> Div {
    let steps = health.steps.unwrap_or(0.0);
    let sent = health.at.as_ref().and_then(clock::instant).map(|at| {
        format!(
            "Today from Apple Health · sent {}",
            clock::relative(at, jiff::Timestamp::now())
        )
    });
    div()
        .flex()
        .flex_col()
        .gap(px(4.))
        .mx(px(8.))
        .mb(px(6.))
        .p(px(10.))
        .rounded(px(10.))
        .border_1()
        .border_color(p.border)
        .bg(p.card)
        .child(
            div()
                .flex()
                .items_baseline()
                .gap(px(6.))
                .child(glyph(IconName::Footprints, p.success, 14.))
                .child(
                    div()
                        .text_size(px(13.5))
                        .font_weight(FontWeight::SEMIBOLD)
                        .child(format!("{} steps", thousands(steps))),
                )
                .child(
                    div()
                        .text_size(px(12.))
                        .text_color(p.muted)
                        .child(format!("of {}", thousands(health.steps_target))),
                )
                .child(div().flex_1())
                .child(div().text_size(px(12.)).text_color(p.muted).child(
                    health.exercise_min.map_or_else(
                        || "No exercise minutes".to_owned(),
                        |minutes| format!("{} min exercise", thousands(minutes)),
                    ),
                )),
        )
        .child(progress(p, steps / health.steps_target.max(1.0), p.success))
        .children(sent.map(|sent| div().text_size(px(11.)).text_color(p.faint).child(sent)))
}

/// The folded `Archived tasks` row at the foot; open, the archived tasks newest first.
fn archived_fold(store: &Entity<Store>, rows: &Rows<'_>, p: &Pal) -> Div {
    let archived = rows.read.tasks().archived();
    let toggle = store.clone();
    let chevron = if archived.is_some() {
        IconName::ChevronDown
    } else {
        IconName::ChevronRight
    };
    let mut fold = div().flex().flex_col().pt(px(14.)).child(tab_stop(
        div()
            .id("archived-tasks")
            .border_1()
            .flex()
            .items_center()
            .gap(px(6.))
            .px(px(8.))
            .py(px(6.))
            .rounded(px(7.))
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            .text_size(px(12.5))
            .text_color(p.muted)
            .child(glyph(chevron, p.muted, 13.))
            .child("Archived tasks")
            .on_click(move |_, _, cx| toggle.update(cx, Store::toggle_archived_tasks)),
        p,
    ));
    if let Some(archived) = archived {
        fold = rows.found(fold, archived.found(), "");
    }
    fold
}
