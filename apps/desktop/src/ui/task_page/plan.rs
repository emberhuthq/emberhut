//! The top of a task's page on a server that keeps plans, so the first screen says what is
//! done, what runs now, what is next and what needs the user:
//!
//! - the head, pinned over the page so it never scrolls away, a few short lines under the
//!   title: its state (amber spinner and which session or worker runs it where while it runs,
//!   and `quiet 25m` when nothing moved for a while; what it waits on between turns; how long
//!   it has been stalled and on whose word, with Start it), Now (the current step), Needs you,
//!   and the session at work with Open session and Move to task…;
//! - the plan: its summary (`4 of 9 done · 1 blocked · 1 skipped`) over a bar of one segment
//!   a step, then the checklist: done steps ticked and dimmed, the current one lit amber with
//!   how long it has run, a blocked one with what blocks it, a skipped one struck through,
//!   sub-steps indented, a step's result as a chip. A long plan folds around the current step
//!   (`5 done ›`, the last done one, the current one, the next two, `3 more ›`), sub-steps
//!   and all, so a step with dozens of them is a few rows too;
//! - under it the head's other lines: what blocks it, where it runs, what the open turn was
//!   asked, the last run, the ETA;
//! - an empty plan's "No plan yet", and quietly when a turn of work ended without one;
//! - the decision in a card of its own when the task waits on the user.

use emberhut_api::ids::SessionId;
use emberhut_api::task_live::LiveState;
use emberhut_api::task_plan::{PlanStep, StepState};
use emberhut_api::tasks::TaskStatus;
use gpui_kit::assets::IconName;
use gpui_kit::component::Sizable as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::prelude::*;
use gpui_kit::{Div, ElementId, FontWeight, Hsla, div, px};

use super::text::{follow, rich};
use super::{Part, TaskView, fold};
use crate::prose::direction;
use crate::store::sessions::places::SessionPlace;
use crate::store::sessions::view::SessionRef;
use crate::store::sessions::words::short_title;
use crate::store::tasks::live_words::{self, RowLive};
use crate::store::tasks::moving::Moving;
use crate::store::tasks::plan::{self, Item, StepRow};
use crate::store::tasks::{clock, run_list, words};
use crate::ui::a11y::Accessible as _;
use crate::ui::controls::tab_stop;
use crate::ui::move_to_task;
use crate::ui::palette::Pal;
use crate::ui::reads::{flowing, starts_right};
use crate::ui::sessions::{self, Open};
use crate::ui::tasks::marks::{glyph, status_icon, tone_color};
use crate::ui::tasks::plan_marks;

/// The head, pinned over the page so a long plan or history never scrolls it away: the title,
/// the state line, Now, what needs the user, and the session at work (or the worker) with Open
/// session.
pub(super) fn head(part: &Part<'_>, view: &TaskView, cx: &Context<'_, TaskView>) -> Div {
    let (p, task) = (part.p, part.task);
    let full = part.page.and_then(|page| page.plan.as_ref());
    let mut lines: Vec<(&'static str, Div)> = vec![("State", state_line(part, view.turn))];
    let current = full.and_then(plan::now_line).or_else(|| {
        task.plan
            .as_ref()
            .and_then(|summary| summary.current.as_ref())
            .map(|step| step.title.clone())
    });
    if let Some(current) = current {
        lines.push(("Now", one_line(current, p.text)));
    }
    if task.status == TaskStatus::Waiting {
        if let Some(action) = &task.action {
            // The action's keys and links open as they do anywhere on the page.
            lines.push((
                "Needs you",
                div()
                    .text_color(p.accent)
                    .font_weight(FontWeight::MEDIUM)
                    .child(rich("head-action", action, Some(1), part.store)),
            ));
        } else if let Some(decision) = &task.decision {
            lines.push(("Needs you", one_line(decision.question.clone(), p.accent)));
        }
    }
    let thread_room = part
        .page
        .and_then(|page| page.thread.as_ref().map(|thread| thread.room))
        .or(task.thread_room);
    let open_thread = thread_room.map(|room| {
        let store = part.store.clone();
        div().pt(px(6.)).child(
            Button::new("task-open-thread")
                .label("Open thread")
                .xsmall()
                .ghost()
                .on_click(move |_, _, cx| {
                    store.update(cx, |store, cx| store.switch_room(room, cx));
                }),
        )
    });
    div()
        .flex()
        .flex_col()
        .child(super::title::title(part, view, cx))
        .children(open_thread)
        .child(labelled(p, lines))
        .children(session_line(part))
}

/// The head's other lines, under the plan: what blocks it, where it runs (or when it looks
/// next), what it waits on, what the open turn was asked, the last run, and the ETA.
pub(super) fn more_lines(body: Div, part: &Part<'_>) -> Div {
    let (p, task) = (part.p, part.task);
    let now = part.now.timestamp();
    let mut lines: Vec<(&'static str, Div)> = Vec::new();
    if let Some(blocker) = task
        .plan
        .as_ref()
        .and_then(|summary| summary.blocker.clone())
    {
        lines.push(("Blocked", words_of(blocker, p.danger, false)));
    }
    // The lines the page's live card has without plans.
    for (label, value) in super::top::live_lines(part) {
        lines.push((label, words_of(value, p.text, false)));
    }
    let summary = task.plan.as_ref();
    let updated = summary.and_then(|summary| plan::eta_line(summary, now));
    // The plan's estimate, else the task's own; without either the line only says when the
    // plan last moved.
    let eta = summary
        .and_then(|summary| summary.eta.clone())
        .or_else(|| task.eta.clone());
    match (eta, updated) {
        (Some(_), Some(line)) if summary.is_some_and(|s| s.eta.is_some()) => {
            lines.push(("ETA", words_of(line, p.muted, false)));
        }
        (Some(eta), Some(line)) => {
            lines.push(("ETA", words_of(format!("{eta} · {line}"), p.muted, false)));
        }
        (Some(eta), None) => lines.push(("ETA", words_of(eta, p.muted, false))),
        (None, Some(line)) => lines.push((
            "Updated",
            words_of(
                line.trim_start_matches("updated ").to_owned(),
                p.muted,
                false,
            ),
        )),
        (None, None) => {}
    }
    if lines.is_empty() {
        return body;
    }
    body.child(labelled(p, lines).pt(px(12.)))
}

/// Lines beside their labels.
fn labelled(p: &Pal, lines: Vec<(&'static str, Div)>) -> Div {
    let mut list = div().flex().flex_col().gap(px(5.)).pt(px(8.));
    for (label, value) in lines {
        list = list.child(
            div()
                .flex()
                .items_start()
                .gap(px(12.))
                .text_size(px(12.5))
                .child(
                    div()
                        .w(px(72.))
                        .flex_none()
                        .text_color(p.muted)
                        .child(label),
                )
                .child(value.flex_1().min_w_0()),
        );
    }
    list
}

/// How much of the running session's title the state line keeps, in characters.
const RUNNING_TITLE: usize = 40;

/// A pinned head line's words, on one line ending in "…".
fn one_line(words: String, color: Hsla) -> Div {
    div()
        .truncate()
        .text_color(color)
        .font_weight(FontWeight::MEDIUM)
        .child(words)
}

/// A head line's words.
fn words_of(words: String, color: Hsla, strong: bool) -> Div {
    div()
        .line_clamp(2)
        .text_color(color)
        .when(strong, |d| d.font_weight(FontWeight::MEDIUM))
        .child(words)
}

/// The state line: its mark, its name and for how long, and `quiet 25m` when it has gone quiet.
fn state_line(part: &Part<'_>, turn: u8) -> Div {
    let (p, task) = (part.p, part.task);
    let now = part.now.timestamp();
    let running = words::doing(task) == words::Doing::Running;
    let mark = if running {
        plan_marks::running(p, 12., turn).into_any_element()
    } else {
        status_icon(p, task).into_any_element()
    };
    let sessions = part
        .read
        .state()
        .map_or_default(crate::store::sessions::lists::all);
    let quiet = plan::quiet(task, &sessions, now);
    // An open task with nothing behind it reads as stuck, says since when and on whose word,
    // and offers to start it.
    let no_one = run_list::no_one_on_it(task);
    // Which one runs it, or what it waits on between turns, else the state's name; and for
    // how long. What its last turn said (or whose turn it was) goes on a muted line under it.
    let (state, quote) = match live_words::row_live(task, &sessions, now) {
        // It says how long itself.
        Some(RowLive::Stalled(words)) => (words.state, words.quote),
        live => {
            let (state, quote) = match live {
                // A long session title is cut, so where it runs and for how long still show.
                Some(RowLive::Running(words)) => (
                    live_words::running_line_cut(task, RUNNING_TITLE).unwrap_or(words.state),
                    words.quote,
                ),
                Some(RowLive::Between(words)) => (words.state, words.quote),
                _ => (words::name(task), None),
            };
            match since_of(part) {
                Some(since) => (format!("{state} · {since}"), quote),
                None => (state, quote),
            }
        }
    };
    let color = if no_one {
        p.danger
    } else {
        tone_color(p, words::tone(task))
    };
    let line = div()
        .w_full()
        .flex()
        .items_center()
        .gap(px(6.))
        .child(div().flex_none().child(mark))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .text_color(color)
                .font_weight(FontWeight::MEDIUM)
                // Two lines at most with the quote under it: the head stays short over the page.
                .map(|d| {
                    if quote.is_some() {
                        d.truncate()
                    } else {
                        d.line_clamp(2)
                    }
                })
                .child(state),
        )
        .children(quiet.map(|quiet| {
            div()
                .flex()
                .flex_none()
                .items_center()
                .gap(px(3.))
                .text_color(p.muted)
                .child(glyph(IconName::Clock, p.muted, 11.))
                .child(quiet)
        }));
    // A stalled task's Start it sits under how it stalled.
    div()
        .flex()
        .flex_col()
        .items_start()
        .gap(px(4.))
        .child(line)
        .children(quote.map(|quote| {
            // Under the state's words, past its mark.
            div()
                .w_full()
                .pl(px(18.))
                .truncate()
                .text_color(p.muted)
                .child(quote)
        }))
        .when(no_one, |d| d.child(start_it(part)))
}

/// How long it has been in its live state: `3h`.
fn since_of(part: &Part<'_>) -> Option<String> {
    part.task
        .live
        .as_ref()
        .and_then(|live| live.since.as_ref())
        .and_then(clock::instant)
        .map(|since| clock::span(since, part.now.timestamp()))
}

/// `Start it`: sends the task `Start it`, so its worker starts (or the assistant carries it
/// on); a spinner while it goes out, and the reply box's note says where it went.
fn start_it(part: &Part<'_>) -> gpui_kit::AnyElement {
    let (p, id) = (part.p, part.task.id);
    if part.read.tasks().reply(id).sending {
        return div()
            .text_size(px(12.))
            .text_color(p.muted)
            .child("Starting…")
            .into_any_element();
    }
    let store = part.store.clone();
    div()
        .child(
            Button::new("task-start-it")
                .label(run_list::START_IT)
                .icon(glyph(IconName::Play, p.accent, 12.))
                .xsmall()
                .outline()
                .tooltip(format!(
                    "Asks {} to start on it now",
                    crate::brand::APP_NAME
                ))
                .on_click(move |_, _, cx| {
                    store.update(cx, |store, cx| store.start_task(id, cx));
                }),
        )
        .into_any_element()
}

/// The session at work: `<title> on <machine> · updated 1 minute ago · Open session ›`; a
/// running one first, then a live worker run (`Emberhut's worker · started 5 minutes ago`),
/// then the session the task's live run names when the page doesn't list it (`<title> on
/// <machine> · started 5 minutes ago`), else the newest.
fn session_line(part: &Part<'_>) -> Option<Div> {
    let sessions = part.page.map_or_default(|page| page.sessions.as_slice());
    let running = sessions.iter().find(|session| session.is_running());
    if running.is_none()
        && let Some((session, started)) = run_list::worker_at_work(part.task, part.page)
    {
        let mut words = format!("{}'s worker", crate::brand::APP_NAME);
        if let Some(at) = started {
            words = format!(
                "{words} · started {}",
                clock::relative(at, part.now.timestamp())
            );
        }
        return Some(
            div()
                .mt(px(8.))
                .flex()
                .child(open_session(part, session, words)),
        );
    }
    if running.is_none()
        && let Some(line) = live_session_line(part)
    {
        return Some(line);
    }
    let session = running.or_else(|| {
        sessions
            .iter()
            .max_by(|a, b| a.updated_at.as_str().cmp(b.updated_at.as_str()))
    })?;
    let mut words = short_title(&session.title).to_owned();
    if !session.place.is_empty() {
        words = format!("{words} on {}", session.place);
    }
    if let Some(at) = clock::instant(&session.updated_at) {
        words = format!(
            "{words} · updated {}",
            clock::relative(at, part.now.timestamp())
        );
    }
    let open = open_session(part, session.id.clone(), words);
    let moving = Moving::on_task(session, part.task.id);
    Some(
        div()
            .flex()
            .items_center()
            .gap(px(6.))
            .mt(px(8.))
            .child(open)
            .when(part.read.keeps_plans(), |d| {
                d.child(move_to_task::link("task-head-session-move", moving, part.p))
            }),
    )
}

/// The session a running task's live run names, when the page lists no running one (its
/// runner's sessions aren't listed yet, say): `<title> on <machine> · started 5 minutes ago`,
/// with Open session and Move to task….
fn live_session_line(part: &Part<'_>) -> Option<Div> {
    let live = part
        .task
        .live
        .as_ref()
        .filter(|live| live.state == LiveState::Running)?;
    let run = live.run.as_ref().filter(|run| !run.worker)?;
    let session = run.session.clone()?;
    let who = live_words::run_who(run);
    let place = run.place.as_deref().unwrap_or_else(|| run.machine.as_str());
    let mut words = format!("{who} on {place}");
    if let Some(at) = run.started.as_ref().and_then(clock::instant) {
        words = format!(
            "{words} · started {}",
            clock::relative(at, part.now.timestamp())
        );
    }
    let moving = Moving::new(session.clone(), &who, vec![part.task.id]);
    Some(
        div()
            .flex()
            .items_center()
            .gap(px(6.))
            .mt(px(8.))
            .child(open_session(part, session, words))
            .child(move_to_task::link("task-head-session-move", moving, part.p)),
    )
}

/// The head's session line: what is at work, and `Open session ›` opening its transcript.
fn open_session(part: &Part<'_>, session: SessionId, words: String) -> gpui_kit::Stateful<Div> {
    let p = part.p;
    let place = SessionPlace::Session(SessionRef::whole(session));
    let store = part.store.clone();
    tab_stop(
        div()
            .id("task-head-session")
            .button_named(format!("Open session: {words}"))
            .hint("Opens the session at work on this task")
            .border_1()
            .rounded(px(7.))
            .flex_1()
            .min_w_0()
            .px(px(6.))
            .py(px(4.))
            .flex()
            .items_center()
            .gap(px(6.))
            .text_size(px(12.))
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            .child(glyph(IconName::SquareTerminal, p.faint, 13.))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .text_color(p.muted)
                    .child(words),
            )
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
    )
}

/// The plan: its summary, its bar and its checklist; "No plan yet" while it is empty. Nothing
/// on a server that keeps no plans.
pub(super) fn section_of(
    mut body: Div,
    part: &Part<'_>,
    view: &TaskView,
    cx: &Context<'_, TaskView>,
) -> Div {
    let full = part.page.and_then(|page| page.plan.as_ref());
    let Some(summary) = full.map(|plan| &plan.summary).or(part.task.plan.as_ref()) else {
        return body;
    };
    let p = part.p;
    body = body.child(
        super::section(p, "Plan")
            .pt(px(18.))
            .debug_selector(|| super::PLAN.to_owned()),
    );
    // A plan is empty when it has no step; one whose every step is skipped has a total of 0
    // but still shows. Until the page comes, the summary says.
    if full.map_or(summary.is_empty(), |full| full.steps.is_empty()) {
        return body.child(empty(part));
    }
    let (line, bar) = match full {
        Some(full) => (plan::summary_line(full), plan::bar_of_plan(full)),
        None => (
            format!("{} of {} done", summary.done, summary.total),
            plan::bar_of_summary(summary, false),
        ),
    };
    let (count, rest) = line
        .split_once(" · ")
        .map_or((line.as_str(), None), |(count, rest)| (count, Some(rest)));
    body = body.child(
        div()
            .flex()
            .items_baseline()
            .gap(px(8.))
            .child(
                div()
                    .text_size(px(14.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(count.to_owned()),
            )
            .children(rest.map(|rest| {
                div()
                    .text_size(px(12.5))
                    .text_color(p.muted)
                    .child(rest.to_owned())
            })),
    );
    if let Some(bar) = bar {
        body = body.child(
            div()
                .pt(px(6.))
                .pb(px(8.))
                .child(plan_marks::bar(p, &bar, 5.)),
        );
    }
    let Some(full) = full else {
        return body;
    };
    let items = plan::checklist(
        full,
        view.is_open(fold::PLAN_EARLIER),
        view.is_open(fold::PLAN_LATER),
    );
    let mut list = div()
        .id("plan-steps")
        .read_as(gpui_kit::Role::List, "Plan")
        .flex()
        .flex_col()
        .gap(px(1.));
    for item in items {
        list = list.child(match item {
            Item::Step(row) => step_row(part, &row).into_any_element(),
            Item::Earlier { count, all_done } => {
                let words = if all_done {
                    format!("{count} done ›")
                } else {
                    format!("{count} earlier ›")
                };
                unfold(p, "plan-earlier", words, fold::PLAN_EARLIER, cx).into_any_element()
            }
            Item::Later(count) => unfold(
                p,
                "plan-later",
                format!("{count} more ›"),
                fold::PLAN_LATER,
                cx,
            )
            .into_any_element(),
        });
    }
    body.child(list)
}

/// An empty plan: a dashed box with "No plan yet" and, on the assistant's task, that it writes
/// the steps when it starts (the user's own to-do says `To do · No plan yet`), and when a turn
/// ended without one.
fn empty(part: &Part<'_>) -> Div {
    let p = part.p;
    let mine = !crate::store::lookup::is_assistants(part.task);
    let unplanned = part
        .task
        .plan
        .as_ref()
        .and_then(|summary| plan::unplanned_line(summary, part.now.timestamp()));
    let ghost = || {
        div()
            .flex()
            .items_center()
            .gap(px(10.))
            .child(
                div()
                    .size(px(14.))
                    .rounded_full()
                    .border_1()
                    .border_color(p.border),
            )
            .child(div().h(px(6.)).w(px(140.)).rounded_full().bg(p.border))
    };
    div()
        .flex()
        .flex_col()
        .gap(px(8.))
        .p(px(14.))
        .rounded(px(12.))
        .border_1()
        .border_dashed()
        .border_color(p.border)
        .child(ghost())
        .child(ghost())
        .child(
            div()
                .pt(px(4.))
                .text_size(px(13.5))
                .font_weight(FontWeight::SEMIBOLD)
                .child(if mine {
                    format!("To do · {}", plan::NO_PLAN)
                } else {
                    plan::NO_PLAN.to_owned()
                }),
        )
        // The assistant writes the steps of its own tasks only.
        .when(!mine, |d| {
            d.child(div().text_size(px(12.5)).text_color(p.muted).child(format!(
                "{} writes the steps when it starts.",
                crate::brand::APP_NAME
            )))
        })
        .children(unplanned.map(|line| div().text_size(px(11.5)).text_color(p.faint).child(line)))
}

/// A folded part of the checklist: a click opens it.
fn unfold(
    p: &Pal,
    id: &'static str,
    words: String,
    key: &'static str,
    cx: &Context<'_, TaskView>,
) -> gpui_kit::Stateful<Div> {
    tab_stop(
        div()
            .id(id)
            .button_named(words.trim_end_matches(" ›").to_owned())
            .aria_expanded(false)
            .border_1()
            .rounded(px(7.))
            .flex()
            .items_center()
            .gap(px(11.))
            .py(px(5.))
            .px(px(8.))
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            .text_size(px(12.5))
            .text_color(p.muted)
            .child(div().w(px(18.)).flex().justify_center().child(glyph(
                IconName::ChevronsUpDown,
                p.faint,
                13.,
            )))
            .child(words)
            .on_click(cx.listener(move |this, _, _, cx| {
                this.set_open(key);
                cx.notify();
            })),
        p,
    )
}

/// A step's tick: a filled disc with a check when done, an amber ring around an amber core
/// while being worked on, a red ring with `!` when blocked, a faint dashed ring with a dash when
/// skipped, a ring to do.
fn tick(p: &Pal, state: &StepState, size: f32) -> Div {
    let ring = |color: Hsla| {
        div()
            .size(px(size))
            .flex_none()
            .rounded_full()
            .border_color(color)
            .flex()
            .items_center()
            .justify_center()
    };
    match state {
        StepState::Done => {
            ring(p.success)
                .bg(p.success)
                .child(glyph(IconName::Check, p.surface, size * 0.62))
        }
        StepState::Doing => ring(p.warn)
            .border_2()
            .child(div().size(px(size * 0.42)).rounded_full().bg(p.warn)),
        StepState::Blocked => ring(p.danger)
            .border_2()
            .text_size(px(size * 0.6))
            .font_weight(FontWeight::EXTRA_BOLD)
            .text_color(p.danger)
            .child("!"),
        StepState::Skipped => ring(p.faint).border_1().border_dashed().child(glyph(
            IconName::Minus,
            p.faint,
            size * 0.6,
        )),
        _ => ring(p.muted).border_1(),
    }
}

/// One step of the checklist.
fn step_row(part: &Part<'_>, row: &StepRow<'_>) -> gpui_kit::Stateful<Div> {
    let (p, step) = (part.p, row.step);
    let size = if row.nested { 15. } else { 18. };
    let lit = row.current && step.state == StepState::Doing;
    let title_color = match step.state {
        StepState::Done => p.muted,
        StepState::Skipped => p.faint,
        _ => p.text,
    };
    let so_far = lit
        .then(|| plan::so_far(step, part.now.timestamp()))
        .flatten();
    let title = div()
        .flex()
        .items_center()
        .gap(px(8.))
        .child(
            // A step's name, maybe Arabic, reads the way it starts.
            flowing(&step.title)
                .text_size(px(if row.nested { 13. } else { 13.5 }))
                .text_color(title_color)
                .when(lit, |d| d.font_weight(FontWeight::SEMIBOLD))
                .when(step.state == StepState::Skipped, Styled::line_through),
        )
        .children(step.link.clone().map(|link| result_chip(part, step, link)))
        .children(so_far.map(|so_far| {
            div()
                .flex_none()
                .text_size(px(11.5))
                .text_color(p.warn)
                .child(so_far)
        }));
    div()
        .id(ElementId::Name(
            plan::step_key(part.task.id, step.id).into(),
        ))
        .read_as(gpui_kit::Role::ListItem, plan::spoken(step))
        .flex()
        .items_start()
        .gap(px(11.))
        .py(px(6.))
        .px(px(8.))
        .when(row.nested, |d| d.ml(px(29.)))
        .rounded(px(8.))
        .when(lit, |d| d.bg(p.warn.opacity(0.09)))
        .when(step.state == StepState::Blocked, |d| {
            d.bg(p.danger.opacity(0.06))
        })
        .child(
            div()
                .h(px(19.))
                .flex()
                .items_center()
                .child(tick(p, &step.state, size)),
        )
        .child(
            div()
                .flex()
                .flex_col()
                .gap(px(2.))
                .flex_1()
                .min_w_0()
                .child(title)
                .children(below(part, step)),
        )
}

/// What a step says under its title: `Now: <note>` while it is worked on, what blocks it (and
/// that the answer is below when the task asks), `Skipped: <note>`, else its note.
fn below(part: &Part<'_>, step: &PlanStep) -> Option<Div> {
    let p = part.p;
    let note = step
        .note
        .as_deref()
        .map(str::trim)
        .filter(|note| !note.is_empty());
    let line = div().text_size(px(12.)).line_clamp(3);
    Some(match step.state {
        StepState::Doing => line.text_color(p.muted).child(format!("Now: {}", note?)),
        StepState::Blocked => {
            let asks = part.task.status == TaskStatus::Waiting && part.task.decision.is_some();
            line.flex()
                .items_start()
                .gap(px(4.))
                .text_color(p.danger)
                .child(glyph(IconName::TriangleAlert, p.danger, 12.))
                // What blocks it wraps beside the mark instead of running past the page.
                .child(flowing(note.unwrap_or("Blocked")))
                .when(asks, |d| {
                    d.child(
                        div()
                            .flex_none()
                            .text_color(p.accent)
                            .font_weight(FontWeight::MEDIUM)
                            .child("Answer below ↓"),
                    )
                })
        }
        StepState::Skipped => line
            .text_color(p.faint)
            .child(format!("Skipped: {}", note?)),
        _ => {
            let note = note?;
            line.text_color(p.muted)
                .when(starts_right(note), Styled::text_right)
                .child(direction::marked_by_first(note))
        }
    })
}

/// A step's result as a chip: its link in short words, opened as any link on the page is.
fn result_chip(part: &Part<'_>, step: &PlanStep, link: String) -> gpui_kit::Stateful<Div> {
    let p = part.p;
    let store = part.store.clone();
    let label = plan::link_label(&link);
    tab_stop(
        div()
            .id(ElementId::Name(
                format!("{}-link", plan::step_key(part.task.id, step.id)).into(),
            ))
            .button_named(format!("Open {label}"))
            .hint("Opens what this step produced")
            .flex_none()
            .max_w(px(220.))
            .border_1()
            .border_color(p.border)
            .rounded(px(6.))
            .px(px(6.))
            .py(px(1.))
            .flex()
            .items_center()
            .gap(px(4.))
            .text_size(px(11.5))
            .text_color(p.muted)
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            .child(glyph(IconName::Link, p.faint, 11.))
            .child(div().truncate().child(label))
            .on_click(move |_, window, cx| follow(&store, &link, window, cx)),
        p,
    )
}

/// The decision, when the task waits on the user, in a card of its own under the plan:
/// `Needs you` over what it asks.
pub(super) fn needs_you(
    body: Div,
    part: &Part<'_>,
    view: &TaskView,
    cx: &Context<'_, TaskView>,
) -> Div {
    let task = part.task;
    if task.status != TaskStatus::Waiting || task.decision.is_none() {
        return super::top::asks(body, part, view, cx);
    }
    let p = part.p;
    let card = div()
        .mt(px(16.))
        .p(px(14.))
        .rounded(px(12.))
        .border_1()
        .border_color(p.accent.opacity(0.35))
        .bg(p.accent_soft.opacity(0.55))
        .flex()
        .flex_col()
        .child(
            div()
                .flex()
                .items_center()
                .gap(px(6.))
                .text_size(px(11.5))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(p.accent)
                .child(glyph(IconName::Hand, p.accent, 13.))
                .child("Needs you"),
        );
    body.child(super::top::asks(card, part, view, cx))
}
