//! The activity on a task's page that shows its plan, under a filter (All · Turns · Plan ·
//! Files), newest first and grouped so a long history reads in a screen: one row a session
//! (`<title> on <machine> · 12 turns · last 6:37 AM`, with `Open ›` for its transcript and Move
//! to task…), the running one first with the amber spinner, opening to its turns; the plan's
//! lines, the history's notes and the files in time order between and after them, a run of
//! one-line updates folded into one row (`12 updates · 6:28–6:34 AM`) that opens to them. A
//! turn reads as one entry beside its time: what it came to in one line, what it was asked and
//! its receipts (✓ Ticked, – Skipped, ⚠ Blocked, a file made). Each list shows a page at a time,
//! with Show more for the next. The whole transcript is the session's own page.

use gpui_kit::assets::IconName;
use gpui_kit::prelude::*;
use gpui_kit::{AnyElement, Div, ElementId, FontWeight, Hsla, div, px};

use super::text::link_button;
use super::{Part, TaskView, section};
use crate::prose::direction;
use crate::store::sessions::places::SessionPlace;
use crate::store::sessions::view::SessionRef;
use crate::store::tasks::activity::{self, Event, EventKind, Filter, Turn};
use crate::store::tasks::activity_groups::{self, Entry, Group, Paging, Updates};
use crate::store::tasks::live_words;
use crate::store::tasks::moving::Moving;
use crate::store::tasks::runs::RunState;
use crate::ui::a11y::{self, Accessible as _};
use crate::ui::controls::tab_stop;
use crate::ui::move_to_task;
use crate::ui::palette::Pal;
use crate::ui::reads::clamped;
use crate::ui::sessions::{self, Open};
use crate::ui::tasks::marks::glyph;
use crate::ui::tasks::plan_marks;

/// The width of the time column.
const TIME_WIDTH: f32 = 60.;

/// The activity, when the task has any.
pub(super) fn section_of(
    mut body: Div,
    part: &Part<'_>,
    view: &TaskView,
    cx: &Context<'_, TaskView>,
) -> Div {
    let items = activity::feed(part.page, part.now, view.feed);
    // The feed is read once a frame while the filter shows all of it.
    let nothing_at_all = if view.feed == Filter::All {
        items.is_empty()
    } else {
        activity::feed(part.page, part.now, Filter::All).is_empty()
    };
    if nothing_at_all {
        return body;
    }
    let p = part.p;
    let note = activity::sessions_note(&items);
    body = body.child(
        div()
            .flex()
            .items_end()
            .gap(px(8.))
            .child(section(p, "Activity").pt(px(20.)))
            .child(div().flex_1())
            .children(note.map(|note| {
                div()
                    .pb(px(6.))
                    .text_size(px(11.5))
                    .text_color(p.faint)
                    .child(note)
            })),
    );
    body = body.child(filters(p, view.feed, cx));
    if items.is_empty() {
        return body.child(
            div()
                .py(px(8.))
                .text_size(px(12.5))
                .text_color(p.muted)
                .child("Nothing here yet."),
        );
    }
    let names = session_names(part);
    let entries = activity_groups::entries(items, view.feed, part.now, |key| names(key));
    let key = format!("activity-rows-{}", view.feed.label());
    let shown = activity_groups::ROWS.shown(entries.len(), view.more_of(&key));
    for entry in entries.iter().take(shown) {
        body = body.child(match entry {
            Entry::Group(group) => group_rows(part, group, view, cx),
            Entry::Turn(turn) => turn_row(part, turn, view.turn, true),
            Entry::Updates(updates) => updates_rows(part, updates, view, cx),
            Entry::Event(event) => event_row(part, event).into_any_element(),
        });
    }
    body.children(more(
        p,
        activity_groups::ROWS,
        entries.len(),
        shown,
        key,
        cx,
    ))
}

/// The sessions' names as the app knows them (`<title> on <machine>`), by id, for a session
/// the page itself doesn't list.
fn session_names(part: &Part<'_>) -> impl Fn(&str) -> Option<String> {
    let known: Vec<(String, String)> = part
        .read
        .state()
        .map_or_default(crate::store::sessions::lists::all)
        .into_iter()
        .map(|session| {
            let name = crate::store::sessions::words::short_title(&session.title);
            let label = if session.place.is_empty() {
                name.to_owned()
            } else {
                format!("{name} on {}", session.place)
            };
            (session.id.as_str().to_owned(), label)
        })
        .collect();
    // The session running the task now, as its live state names it.
    let running = part
        .task
        .live
        .as_ref()
        .and_then(|live| live.run.as_ref())
        .filter(|run| !run.worker)
        .and_then(|run| {
            let session = run.session.as_ref()?;
            let place = run.place.as_deref().unwrap_or_else(|| run.machine.as_str());
            let label = format!("{} on {place}", live_words::run_who(run));
            Some((session.as_str().to_owned(), label))
        });
    move |key: &str| {
        known
            .iter()
            .chain(&running)
            .find(|(id, _)| id == key)
            .map(|(_, label)| label.clone())
    }
}

/// Show more under a paged list, while some of it is hidden.
fn more(
    p: &Pal,
    paging: Paging,
    total: usize,
    shown: usize,
    key: String,
    cx: &Context<'_, TaskView>,
) -> Option<Div> {
    let words = paging.more_words(total, shown)?;
    Some(div().pt(px(6.)).child(
        link_button(p, ElementId::Name(format!("{key}-more").into()), words).on_click(cx.listener(
            move |this, _, _, cx| {
                this.show_more(&key);
                cx.notify();
            },
        )),
    ))
}

/// A folded row's chevron.
fn chevron(p: &Pal, open: bool) -> impl IntoElement {
    glyph(
        if open {
            IconName::ChevronDown
        } else {
            IconName::ChevronRight
        },
        p.faint,
        12.,
    )
}

/// A session's row (its name, and under it `12 turns · last 6:37 AM` with Open and Move to
/// task…) and, opened, its turns a page at a time. The running one is open until it is folded.
fn group_rows(
    part: &Part<'_>,
    group: &Group,
    view: &TaskView,
    cx: &Context<'_, TaskView>,
) -> AnyElement {
    let p = part.p;
    let running = group.live();
    let key = format!("activity-group-{}", group.key);
    let open = running != view.is_open(&key);
    let line = group.line(part.now);
    let toggled = key.clone();
    let mark = if running {
        plan_marks::running(p, 11., view.turn).into_any_element()
    } else {
        glyph(IconName::SquareTerminal, p.faint, 12.).into_any_element()
    };
    let toggle = tab_stop(
        div()
            .id(ElementId::Name(key.clone().into()))
            .button_named(format!("{}, {line}", group.label))
            .aria_expanded(open)
            .aria_value(a11y::folded(open))
            .flex()
            .items_center()
            .gap(px(8.))
            .flex_1()
            .min_w_0()
            .py(px(4.))
            .rounded(px(6.))
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            .child(
                div()
                    .w(px(TIME_WIDTH - 8.))
                    .flex_none()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .child(chevron(p, open))
                    .child(mark),
            )
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .text_size(px(13.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(if running { p.warn } else { p.text })
                    .child(direction::marked(&group.label)),
            )
            .on_click(cx.listener(move |this, _, _, cx| {
                this.toggle_open(&toggled);
                cx.notify();
            })),
        p,
    );
    // Its name on its own line; how many turns, when, Open and Move to task… under it.
    let mut rows = div().flex().flex_col().pt(px(4.)).child(toggle).child(
        div()
            .flex()
            .items_center()
            .gap(px(8.))
            .pl(px(TIME_WIDTH))
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .text_size(px(11.5))
                    .text_color(p.faint)
                    .child(line),
            )
            .children(group_open(part, group)),
    );
    if !open {
        return rows.into_any_element();
    }
    let paged = format!("{key}-turns");
    let shown = activity_groups::TURNS.shown(group.turns.len(), view.more_of(&paged));
    let mut turns = div()
        .flex()
        .flex_col()
        .ml(px(6.))
        .pl(px(8.))
        .border_l_1()
        .border_color(p.border);
    for turn in group.turns.iter().take(shown) {
        turns = turns.child(turn_row(part, turn, view.turn, false));
    }
    turns = turns.children(more(
        p,
        activity_groups::TURNS,
        group.turns.len(),
        shown,
        paged,
        cx,
    ));
    rows = rows.child(turns);
    rows.into_any_element()
}

/// A session row's `Open ›` (its transcript) and, with plans, Move to task….
fn group_open(part: &Part<'_>, group: &Group) -> Option<Div> {
    let p = part.p;
    let session = group.session.clone()?;
    // A runner's session can move to another task; a worker's stays with its own.
    let movable = part.read.keeps_plans() && !session.as_str().starts_with("w-");
    let moving = movable.then(|| {
        part.page
            .and_then(|page| page.sessions.iter().find(|s| s.id == session))
            .map_or_else(
                || Moving::new(session.clone(), &group.label, vec![part.task.id]),
                |listed| Moving::on_task(listed, part.task.id),
            )
    });
    let place = SessionPlace::Session(SessionRef::whole(session));
    let store = part.store.clone();
    let open = tab_stop(
        div()
            .id(ElementId::Name(
                format!("activity-group-open-{}", group.key).into(),
            ))
            .button_named(format!("Open session: {}", group.label))
            .hint("Opens the session's transcript")
            .flex_none()
            .px(px(4.))
            .rounded(px(5.))
            .text_size(px(11.5))
            .text_color(p.accent)
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            .child("Open ›")
            .on_click(move |_, window, cx| {
                sessions::push(&store, Open::Place(place.clone()), window, cx);
            }),
        p,
    );
    let key = group.key.clone();
    Some(
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap(px(6.))
            .child(open)
            .children(moving.map(|moving| {
                let id = ElementId::Name(format!("activity-group-move-{key}").into());
                move_to_task::link(id, moving, p)
            })),
    )
}

/// Updates in a row, folded (`12 updates · 6:28–6:34 AM`), and, opened, each a page at a time.
fn updates_rows(
    part: &Part<'_>,
    updates: &Updates,
    view: &TaskView,
    cx: &Context<'_, TaskView>,
) -> AnyElement {
    let p = part.p;
    let key = updates.key();
    let open = view.is_open(&key);
    let line = updates.line(part.now);
    let toggled = key.clone();
    let toggle = tab_stop(
        div()
            .id(ElementId::Name(key.clone().into()))
            .button_named(line.clone())
            .aria_expanded(open)
            .aria_value(a11y::folded(open))
            .flex()
            .items_center()
            .gap(px(8.))
            .py(px(4.))
            .rounded(px(6.))
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            .child(
                div()
                    .w(px(TIME_WIDTH - 8.))
                    .flex_none()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .child(chevron(p, open))
                    .child(glyph(IconName::ListChecks, p.faint, 12.)),
            )
            .child(div().text_size(px(12.)).text_color(p.muted).child(line))
            .on_click(cx.listener(move |this, _, _, cx| {
                this.toggle_open(&toggled);
                cx.notify();
            })),
        p,
    );
    let mut rows = div().flex().flex_col().child(toggle);
    if !open {
        return rows.into_any_element();
    }
    let paged = format!("{key}-lines");
    let shown = activity_groups::UPDATES.shown(updates.events.len(), view.more_of(&paged));
    let mut lines = div()
        .flex()
        .flex_col()
        .ml(px(6.))
        .pl(px(8.))
        .border_l_1()
        .border_color(p.border);
    for event in updates.events.iter().take(shown) {
        lines = lines.child(event_row(part, event));
    }
    lines = lines.children(more(
        p,
        activity_groups::UPDATES,
        updates.events.len(),
        shown,
        paged,
        cx,
    ));
    rows = rows.child(lines);
    rows.into_any_element()
}

/// The filter's choices, the one picked lit.
fn filters(p: &Pal, picked: Filter, cx: &Context<'_, TaskView>) -> gpui_kit::Stateful<Div> {
    let mut row = div()
        .id("activity-filter")
        .read_as(gpui_kit::Role::RadioGroup, "Show in the activity")
        .flex()
        .gap(px(4.))
        .pb(px(8.));
    for filter in Filter::ALL {
        let on = filter == picked;
        row = row.child(tab_stop(
            div()
                .id(ElementId::Name(
                    format!("activity-{}", filter.label()).into(),
                ))
                .read_as(gpui_kit::Role::RadioButton, filter.label())
                .aria_selected(on)
                .border_1()
                .rounded(px(6.))
                .px(px(8.))
                .py(px(2.))
                .text_size(px(12.))
                .cursor_pointer()
                .when(on, |d| {
                    d.bg(p.accent_soft)
                        .text_color(p.accent)
                        .font_weight(FontWeight::SEMIBOLD)
                })
                .when(!on, |d| d.text_color(p.muted).hover(|d| d.bg(p.hover)))
                .child(filter.label())
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.feed = filter;
                    cx.notify();
                })),
            p,
        ));
    }
    row
}

/// A turn's colour: amber while it runs, else its STATUS line's.
fn color(p: &Pal, turn: &Turn) -> Hsla {
    if turn.live {
        return p.warn;
    }
    match turn.state {
        Some(RunState::Done) => p.success,
        Some(RunState::Working) => p.info,
        Some(RunState::Blocked) => p.danger,
        Some(RunState::NeedsYou) => p.accent,
        None => p.muted,
    }
}

/// The time column: the clock time today, else the day.
fn time(part: &Part<'_>, at: Option<jiff::Timestamp>) -> Div {
    div()
        .w(px(TIME_WIDTH))
        .flex_none()
        .pt(px(1.))
        .text_size(px(11.5))
        .text_color(part.p.faint)
        .children(at.map(|at| activity::time_label(at, part.now)))
}

/// A turn: when, what it came to, what it was asked, its receipts and, `with_session` (one not
/// under its session's row), its session.
fn turn_row(part: &Part<'_>, turn: &Turn, quarter: u8, with_session: bool) -> AnyElement {
    let p = part.p;
    let said = div()
        .flex()
        .items_start()
        .gap(px(6.))
        .when(turn.live, |d| {
            d.child(div().pt(px(3.)).child(plan_marks::running(p, 11., quarter)))
        })
        .when(!turn.live && turn.state.is_some(), |d| {
            d.child(
                div()
                    .pt(px(6.))
                    .child(crate::ui::widgets::dot(color(p, turn), 6.)),
            )
        })
        .child(
            clamped(turn.said.as_deref().unwrap_or_default(), 3)
                .flex_1()
                .text_size(px(13.))
                .text_color(if turn.live { p.muted } else { p.text }),
        );
    let mut text = div()
        .flex()
        .flex_col()
        .gap(px(3.))
        .flex_1()
        .min_w_0()
        .child(said);
    if let Some(asked) = &turn.asked {
        text = text.child(
            div()
                .truncate()
                .text_size(px(11.5))
                .text_color(p.faint)
                .child(format!("Asked: {asked}")),
        );
    }
    if !turn.receipts.is_empty() {
        text = text.child(
            div()
                .flex()
                .flex_wrap()
                .gap_x(px(12.))
                .gap_y(px(2.))
                .children(turn.receipts.iter().map(|event| receipt(p, event))),
        );
    }
    if with_session && let Some(entry) = session_entry(part, turn) {
        text = text.child(entry);
    }
    div()
        .id(ElementId::Name(format!("activity-{}", turn.run).into()))
        .read_as(
            gpui_kit::Role::Group,
            a11y::line(&[
                &turn.when,
                turn.said.as_deref().unwrap_or_default(),
                turn.asked.as_deref().unwrap_or_default(),
            ]),
        )
        .flex()
        .gap(px(8.))
        .py(px(7.))
        .child(time(part, turn.at))
        .child(text)
        .into_any_element()
}

/// The session a turn ran in: `Open session ›`, and with plans Move to task….
fn session_entry(part: &Part<'_>, turn: &Turn) -> Option<Div> {
    let p = part.p;
    let (session, label) = turn.session.clone()?;
    // A runner's session can move to another task; a worker's stays with its own.
    let movable = part.read.keeps_plans() && !session.as_str().starts_with("w-");
    let moving = movable.then(|| {
        part.page
            .and_then(|page| page.sessions.iter().find(|s| s.id == session))
            .map_or_else(
                || Moving::new(session.clone(), &label, vec![part.task.id]),
                |listed| Moving::on_task(listed, part.task.id),
            )
    });
    let place = SessionPlace::Session(SessionRef::whole(session));
    let store = part.store.clone();
    let open = tab_stop(
        div()
            .id(ElementId::Name(
                format!("activity-session-{}", turn.run).into(),
            ))
            .button_named(format!("Open session: {label}"))
            .hint("Opens the session this turn ran in")
            .border_1()
            .rounded(px(5.))
            .flex()
            .items_center()
            .gap(px(5.))
            .text_size(px(11.5))
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            // A long session name ends in "…"; Open session keeps its words.
            .min_w_0()
            .child(glyph(IconName::SquareTerminal, p.faint, 12.))
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .text_color(p.muted)
                    .child(direction::marked(&label)),
            )
            .child(div().flex_none().text_color(p.faint).child("·"))
            .child(
                div()
                    .flex_none()
                    .text_color(p.accent)
                    .child("Open session ›"),
            )
            .on_click(move |_, window, cx| {
                sessions::push(&store, Open::Place(place.clone()), window, cx);
            }),
        p,
    );
    let run = turn.run;
    Some(
        div()
            .flex()
            .items_center()
            .gap(px(8.))
            .child(open)
            .children(moving.map(|moving| {
                let id = ElementId::Name(format!("activity-session-move-{run}").into());
                move_to_task::link(id, moving, p)
            })),
    )
}

/// A receipt under a turn: `✓ Ticked: <step>` and the like, in its colour.
fn receipt(p: &Pal, event: &Event) -> Div {
    let (icon, color) = mark(p, event.kind);
    // A long step's name ends in "…" inside the line.
    div()
        .flex()
        .items_center()
        .gap(px(4.))
        .max_w_full()
        .text_size(px(11.5))
        .text_color(color)
        .child(glyph(icon, color, 11.))
        .child(div().min_w_0().truncate().child(match event.kind.word() {
            Some(word) => format!("{word}: {}", event.text),
            None => event.text.clone(),
        }))
}

/// An event's icon and colour.
fn mark(p: &Pal, kind: EventKind) -> (IconName, Hsla) {
    match kind {
        EventKind::Ticked => (IconName::Check, p.success),
        EventKind::Skipped => (IconName::Minus, p.faint),
        EventKind::Blocked => (IconName::TriangleAlert, p.danger),
        EventKind::File => (IconName::File, p.muted),
        EventKind::Planned => (IconName::ListChecks, p.muted),
        EventKind::Note => (IconName::Circle, p.faint),
    }
}

/// An event on its own line beside its time.
fn event_row(part: &Part<'_>, event: &Event) -> Div {
    let p = part.p;
    let (icon, color) = mark(p, event.kind);
    div()
        .flex()
        .gap(px(8.))
        .py(px(4.))
        .child(time(part, Some(event.at)))
        .child(
            div()
                .flex()
                .items_start()
                .gap(px(6.))
                .flex_1()
                .min_w_0()
                .text_size(px(12.))
                .child(div().pt(px(2.)).child(glyph(icon, color, 11.)))
                .children(event.kind.word().map(|word| {
                    div()
                        .flex_none()
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(p.text)
                        .child(format!("{word}:"))
                }))
                .child(clamped(&event.text, 2).flex_1().text_color(p.muted)),
        )
}
