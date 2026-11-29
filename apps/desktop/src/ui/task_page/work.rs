//! The work on a task's page: its subtasks with their rollup, a finding's state (and what found
//! and fixes it) or a scan's findings grouped by state, every run newest first, and its sessions
//! on the runners.

use emberhut_api::ids::TaskId;
use emberhut_api::task_page::Run;
use emberhut_api::tasks::TaskStatus;
use emberhut_api::work::RunnerSession;
use gpui_kit::assets::IconName;
use gpui_kit::component::menu::ContextMenuExt as _;
use gpui_kit::prelude::*;
use gpui_kit::{Div, ElementId, FontWeight, div, px};

use super::text::{Long, collapsible, link_button};
use super::thumb::thumb;
use super::{Part, TaskView, fold, fold_row, section};
use crate::store::Page;
use crate::store::files::RemoteFile;
use crate::store::tasks::moving::Moving;
use crate::store::tasks::run_list::{self, Opens, Phase, RunRow};
use crate::store::tasks::runs::{self, RunState, RunStatus};
use crate::store::tasks::{counts, findings};
use crate::ui::a11y::Accessible as _;
use crate::ui::column;
use crate::ui::controls::tab_stop;
use crate::ui::move_to_task;
use crate::ui::palette::Pal;
use crate::ui::tasks::marks::{glyph, landed_mark, progress};
use crate::ui::tasks::row::{self, Look};
use crate::ui::viewer::OpenInViewer;

/// How many runs show before `Show all`.
const RUNS_SHOWN: usize = 5;

/// A parent's subtasks: `7/21 done · 160/300 episodes` with a bar, then each one (archived ones
/// left out), in order, opening its page.
pub(super) fn subtasks(mut body: Div, part: &Part<'_>, cx: &gpui_kit::App) -> Div {
    let Some(rollup) = &part.task.sub else {
        return body;
    };
    let p = part.p;
    let fill = if rollup.waiting.is_empty() {
        p.info
    } else {
        p.accent
    };
    body = body
        .child(section(p, "Subtasks"))
        .child(
            div()
                .text_size(px(13.))
                .font_weight(FontWeight::MEDIUM)
                .child(counts::rollup_summary(rollup)),
        )
        .child(progress(
            p,
            counts::fraction(part.task).unwrap_or(0.0),
            fill,
        ));
    let today = part.now.date();
    for subtask in part
        .page
        .map_or(&[][..], |page| &page.subtasks)
        .iter()
        .filter(|subtask| subtask.status != TaskStatus::Canceled)
    {
        body = body.child(row::row(
            part.store,
            p,
            subtask,
            Look {
                project: None,
                today,
                health: None,
                open: false,
                nested: false,
                under: None,
                swipes: None,
                ticked: part.read.is_ticked(subtask.id),
                turn: 0,
                sessions: &[],
            },
            cx,
        ));
    }
    body
}

/// A link to another task's page, by its key.
fn task_link(p: &Pal, id: &'static str, key: String, task: TaskId) -> gpui_kit::Stateful<Div> {
    link_button(p, id.into(), key).on_click(move |_, window, cx| {
        column::push(Page::Task(task), window, cx);
    })
}

/// A finding: whether it landed, what found it and what fixes it. A scan or review: its
/// findings, the count of each state, opening them grouped by state with what each means.
pub(super) fn finding(
    mut body: Div,
    part: &Part<'_>,
    view: &TaskView,
    cx: &Context<'_, TaskView>,
) -> Div {
    let p = part.p;
    let task = part.page.map_or(part.task, |page| &page.task);
    if task.is_finding() {
        let landed = findings::landed(task);
        body = body.child(section(p, "Finding")).child(
            div()
                .id("finding-state")
                .flex()
                .items_center()
                .gap(px(8.))
                .text_size(px(13.))
                .child(div().w(px(70.)).text_color(p.muted).child("State"))
                .child(landed_mark(p, &landed))
                .child(findings::name(&landed))
                .tooltip(move |window, cx| {
                    gpui_kit::component::tooltip::Tooltip::new(findings::meaning(&landed))
                        .build(window, cx)
                }),
        );
        let lines = [
            ("Found by", "found-by", task.parent),
            ("Fixed by", "fixed-by", task.fixed_by),
        ];
        for (label, id, other) in lines {
            if let Some(other) = other {
                body = body.child(
                    div()
                        .flex()
                        .gap(px(8.))
                        .pt(px(4.))
                        .text_size(px(13.))
                        .child(div().w(px(70.)).text_color(p.muted).child(label))
                        .child(task_link(p, id, part.read.task_key(other), other)),
                );
            }
        }
    }
    findings_list(body, part, view, cx)
}

/// A scan's or a review's findings: a row with the count of each state, opening them grouped
/// by state with what each state means.
fn findings_list(
    mut body: Div,
    part: &Part<'_>,
    view: &TaskView,
    cx: &Context<'_, TaskView>,
) -> Div {
    let p = part.p;
    let Some(found) = part
        .page
        .map(|page| &page.findings)
        .filter(|found| !found.is_empty())
    else {
        return body;
    };
    let groups = findings::grouped(found);
    let mut counts = div().flex().gap(px(8.));
    for (state, rows) in &groups {
        counts = counts.child(
            div()
                .flex()
                .items_center()
                .gap(px(3.))
                .text_size(px(12.))
                .text_color(p.muted)
                .child(landed_mark(p, state))
                .child(rows.len().to_string()),
        );
    }
    let open = view.is_open(fold::FINDINGS);
    body = body.child(
        fold_row(p, "findings", "Findings".to_owned(), open)
            .child(counts)
            .on_click(cx.listener(|this, _, _, cx| {
                this.toggle_open(fold::FINDINGS);
                cx.notify();
            })),
    );
    if !open {
        return body;
    }
    let mut legend = div().flex().flex_col().gap(px(2.)).py(px(4.));
    for state in &findings::ORDER {
        legend = legend.child(
            div()
                .flex()
                .items_center()
                .gap(px(6.))
                .text_size(px(11.))
                .text_color(p.faint)
                .child(landed_mark(p, state))
                .child(findings::meaning(state)),
        );
    }
    body = body.child(legend);
    let today = part.now.date();
    for (state, rows) in groups {
        body = body.child(
            div()
                .flex()
                .items_center()
                .gap(px(6.))
                .pt(px(10.))
                .text_size(px(12.))
                .font_weight(FontWeight::SEMIBOLD)
                .child(landed_mark(p, &state))
                .child(findings::name(&state))
                .child(div().text_color(p.muted).child(rows.len().to_string())),
        );
        for finding in rows {
            body = body.child(row::row(
                part.store,
                p,
                finding,
                Look {
                    project: None,
                    today,
                    health: None,
                    open: false,
                    nested: false,
                    under: None,
                    swipes: None,
                    ticked: part.read.is_ticked(finding.id),
                    turn: 0,
                    sessions: &[],
                },
                cx,
            ));
        }
    }
    body
}

/// A run's colour: orange while it runs, else its STATUS line's.
fn run_color(p: &Pal, run: &Run) -> gpui_kit::Hsla {
    if run.ended.is_none() {
        return p.warn;
    }
    match run
        .status
        .as_deref()
        .and_then(RunStatus::parse)
        .map(|status| status.state)
    {
        Some(RunState::Done) => p.success,
        Some(RunState::Working) => p.info,
        Some(RunState::Blocked) => p.danger,
        Some(RunState::NeedsYou) => p.accent,
        None => p.muted,
    }
}

/// Every run, newest first: when and how long, what it was asked, its answer, its STATUS, its
/// pictures; five, then `Show all n runs`.
pub(super) fn runs(
    mut body: Div,
    part: &Part<'_>,
    view: &TaskView,
    cx: &Context<'_, TaskView>,
) -> Div {
    let all = runs::timeline(part.page);
    if all.is_empty() {
        return body;
    }
    let p = part.p;
    body = body.child(section(p, "Runs"));
    let shown = if view.is_open(fold::ALL_RUNS) {
        all.len()
    } else {
        RUNS_SHOWN.min(all.len())
    };
    let artifacts = part
        .page
        .map_or(&part.task.artifacts[..], |page| &page.task.artifacts);
    for (i, run) in all.iter().take(shown).enumerate() {
        body = body.child(run_row(part, run, i + 1 == shown, artifacts, view, cx));
    }
    if all.len() > shown {
        body = body.child(div().pt(px(6.)).child(
            link_button(p, "all-runs".into(), format!("Show all {} runs", all.len())).on_click(
                cx.listener(|this, _, _, cx| {
                    this.set_open(fold::ALL_RUNS);
                    cx.notify();
                }),
            ),
        ));
    }
    body
}

/// One run on the timeline: its dot (the colour of its STATUS) on the line down the runs, when
/// and how long, what it was asked, its answer, its STATUS, its pictures and videos.
fn run_row(
    part: &Part<'_>,
    run: &Run,
    last: bool,
    artifacts: &[emberhut_api::tasks::Artifact],
    view: &TaskView,
    cx: &Context<'_, TaskView>,
) -> Div {
    let p = part.p;
    let color = run_color(p, run);
    let mut text = div()
        .flex()
        .flex_col()
        .gap(px(3.))
        .flex_1()
        .min_w_0()
        .pb(px(if last { 0. } else { 14. }))
        .child(
            div()
                .text_size(px(11.5))
                .text_color(p.muted)
                .child(runs::run_when(run, part.now)),
        );
    if let Some(asked) = &run.asked {
        text = text.child(
            div()
                .truncate()
                .text_size(px(12.5))
                .text_color(p.muted)
                .child(format!("Asked: {asked}")),
        );
    }
    match run
        .answer
        .as_deref()
        .filter(|answer| !answer.trim().is_empty())
    {
        Some(answer) => {
            let key = format!("run-{}", run.id);
            text = text.child(collapsible(
                p,
                part.store,
                Long {
                    key: &key,
                    text: answer,
                    lines: 2,
                    title: None,
                },
                view,
                cx,
            ));
        }
        None if run.ended.is_none() => {
            let waiting = if run.started.is_none() {
                "Not started yet"
            } else {
                "Working on it…"
            };
            text = text.child(div().text_size(px(12.5)).text_color(p.faint).child(waiting));
        }
        None => {}
    }
    if let Some(status) = run.status.as_deref().and_then(RunStatus::parse) {
        text = text.child(
            div()
                .px(px(7.))
                .py(px(2.))
                .rounded(px(6.))
                .bg(color.opacity(0.15))
                .text_color(color)
                .text_size(px(11.5))
                .font_weight(FontWeight::SEMIBOLD)
                .line_clamp(2)
                .child(status.text),
        );
    } else if let Some(outcome) = run
        .outcome
        .as_deref()
        .filter(|outcome| *outcome != "completed")
    {
        text = text.child(
            div()
                .text_size(px(11.5))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(p.danger)
                .child(format!("Turn {outcome}")),
        );
    }
    text = text.children(run_media(part, run, artifacts));
    let run_id = run.id.get();
    let dot = div()
        .size(px(12.))
        .mt(px(3.))
        .rounded_full()
        .border_2()
        .border_color(color)
        .when(run.ended.is_none(), |d| d.bg(color));
    let rail = div()
        .flex()
        .flex_col()
        .items_center()
        .w(px(12.))
        .child(dot)
        .when(!last, |d| d.child(div().w(px(2.)).flex_1().bg(p.border)));
    let row = div().flex().gap(px(12.)).child(rail).child(text);
    row.debug_selector(move || run_selector(run_id))
}

/// The name a test finds run `run`'s row by.
pub(super) fn run_selector(run: i64) -> String {
    format!("run-row-{run}")
}

/// The name a test finds the thumbnail of `artifact`, shown with run `run`, by.
pub(super) fn media_selector(run: i64, artifact: i64) -> String {
    format!("run-media-{run}-{artifact}")
}

/// The name a test finds the picture inside that thumbnail by.
pub(super) fn picture_selector(run: i64, artifact: i64) -> String {
    format!("run-picture-{run}-{artifact}")
}

/// A run's pictures and videos as thumbnails, each opening in the viewer.
fn run_media(
    part: &Part<'_>,
    run: &Run,
    artifacts: &[emberhut_api::tasks::Artifact],
) -> Option<Div> {
    let p = part.p;
    let media = runs::media(run, artifacts, part.now);
    if media.is_empty() {
        return None;
    }
    let mut thumbs = div().flex().flex_wrap().gap(px(8.)).pt(px(4.));
    for artifact in media {
        let picture = artifact
            .thumb
            .as_deref()
            .and_then(|thumb| part.read.picture(thumb));
        let (url, name) = (artifact.url.clone(), artifact.name.clone());
        let (run_id, artifact_id) = (run.id.get(), artifact.id.get());
        thumbs = thumbs.child(
            div()
                .id(ElementId::Name(
                    format!("run-media-{}-{}", run.id, artifact.id).into(),
                ))
                .debug_selector(move || media_selector(run_id, artifact_id))
                .relative()
                .flex_none()
                .w(px(120.))
                .h(px(84.))
                .cursor_pointer()
                .child(thumb(picture, (120., 84.), 8., p.card, move || {
                    picture_selector(run_id, artifact_id)
                }))
                .when(artifact.kind == "video", |d| {
                    d.child(
                        div()
                            .absolute()
                            .inset_0()
                            .flex()
                            .items_center()
                            .justify_center()
                            .child(glyph(IconName::CirclePlay, p.on_accent, 28.)),
                    )
                })
                .on_click(move |_, window, cx| {
                    let file = RemoteFile::new(url.clone(), name.clone());
                    window.dispatch_action(Box::new(OpenInViewer { file }), cx);
                }),
        );
    }
    Some(thumbs)
}

/// How many runs show under Sessions before `Show all`.
const SESSIONS_SHOWN: usize = 6;

/// With plans, every run of work on the task under Sessions, whether or not anything runs now,
/// the heading saying how many and when the last one finished (`2 · last finished 27 Nov`):
/// each one's mark, who ran it, its state, account and times, and `Open` (its transcript, a
/// worker's too, else a sheet with what it was asked and answered); a runner session's
/// right-click menu has Move to task…. The task's sessions no run names follow, as before.
pub(super) fn run_sessions(
    mut body: Div,
    part: &Part<'_>,
    view: &TaskView,
    cx: &Context<'_, TaskView>,
) -> Div {
    let Some(page) = part.page else {
        return body;
    };
    let rows = run_list::rows(part.task, Some(page), part.now);
    let named: Vec<&str> = rows
        .iter()
        .filter_map(|row| match &row.opens {
            Opens::Session(id) => Some(id.as_str()),
            Opens::Sheet => None,
        })
        .collect();
    let rest: Vec<&RunnerSession> = page
        .sessions
        .iter()
        .filter(|session| !named.contains(&session.id.as_str()))
        .collect();
    if rows.is_empty() && rest.is_empty() {
        return body;
    }
    let p = part.p;
    let note = run_list::heading_note(&rows, &runs::timeline(Some(page)), part.now);
    body = body.child(
        div()
            .flex()
            .items_end()
            .gap(px(8.))
            .child(section(p, "Sessions"))
            .child(div().flex_1())
            .children(note.map(|note| {
                div()
                    .pb(px(6.))
                    .text_size(px(11.5))
                    .text_color(p.faint)
                    .child(note)
            })),
    );
    let shown = if view.is_open(fold::ALL_SESSIONS) {
        rows.len()
    } else {
        SESSIONS_SHOWN.min(rows.len())
    };
    for row in rows.iter().take(shown) {
        body = body.child(listed_run(part, row, cx));
    }
    if rows.len() > shown {
        body = body.child(div().pt(px(4.)).child(
            link_button(p, "all-sessions".into(), format!("Show all {}", rows.len())).on_click(
                cx.listener(|this, _, _, cx| {
                    this.set_open(fold::ALL_SESSIONS);
                    cx.notify();
                }),
            ),
        ));
    }
    for session in rest {
        body = body.child(session_row(part, session, true));
    }
    body
}

/// A run under Sessions: its mark, who ran it, the line under it and `Open`.
fn listed_run(part: &Part<'_>, row: &RunRow, cx: &Context<'_, TaskView>) -> gpui_kit::AnyElement {
    let p = part.p;
    let color = match row.phase {
        Phase::Running => p.warn,
        Phase::Finished => p.success,
        Phase::Failed | Phase::Lost => p.danger,
        Phase::Stopped => p.muted,
    };
    let id = ElementId::Name(format!("task-run-{}", row.run).into());
    let entry = tab_stop(
        div()
            .id(id)
            .button_named(format!("Open: {}, {}", row.who, row.line))
            .hint(match row.opens {
                Opens::Session(_) => "Opens its transcript",
                Opens::Sheet => "Shows what it was asked and what it answered",
            })
            .border_1()
            .rounded(px(8.))
            .cursor_pointer()
            .hover(|d| d.bg(p.hover))
            .flex()
            .items_start()
            .gap(px(10.))
            .py(px(5.))
            .px(px(4.))
            .child(div().pt(px(5.)).child(crate::ui::widgets::dot(color, 8.)))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .flex_1()
                    .min_w_0()
                    .child(div().truncate().text_size(px(13.)).child(row.who.clone()))
                    .child(
                        div()
                            .truncate()
                            .text_size(px(11.5))
                            .text_color(p.muted)
                            .child(row.line.clone()),
                    ),
            )
            .child(
                div()
                    .flex_none()
                    .pt(px(2.))
                    .text_size(px(11.5))
                    .text_color(p.accent)
                    .child("Open"),
            ),
        p,
    );
    let entry = match &row.opens {
        Opens::Session(session) => {
            let place = crate::store::sessions::places::SessionPlace::Session(
                crate::store::sessions::view::SessionRef::whole(session.clone()),
            );
            let store = part.store.clone();
            entry.on_click(move |_, window, cx| {
                crate::ui::sessions::push(
                    &store,
                    crate::ui::sessions::Open::Place(place.clone()),
                    window,
                    cx,
                );
            })
        }
        Opens::Sheet => {
            let sheet = part.page.and_then(|page| {
                run_list::find(Some(page), row.run)
                    .map(|run| run_list::sheet(&run, part.task, page, part.now))
            });
            entry.on_click(cx.listener(move |this, _, _, cx| {
                if let Some((title, text)) = sheet.clone() {
                    this.read_full(title, text);
                    cx.notify();
                }
            }))
        }
    };
    let moving = match (&row.opens, row.movable) {
        (Opens::Session(session), true) => Some(
            part.page
                .and_then(|page| page.sessions.iter().find(|s| &s.id == session))
                .map_or_else(
                    || Moving::new(session.clone(), &row.who, vec![part.task.id]),
                    |listed| Moving::on_task(listed, part.task.id),
                ),
        ),
        _ => None,
    };
    match moving {
        Some(moving) => entry
            .context_menu(move |menu, _, _| menu.item(move_to_task::menu_item(moving.clone())))
            .into_any_element(),
        None => entry.into_any_element(),
    }
}

/// The task's sessions on the runners: each one's state, title, where it runs and what it does;
/// with plans, an `Open session` at its end says what a click does, and its right-click menu has
/// Move to task….
pub(super) fn sessions(mut body: Div, part: &Part<'_>) -> Div {
    let plans = part.read.keeps_plans();
    let Some(sessions) = part
        .page
        .map(|page| &page.sessions)
        .filter(|s| !s.is_empty())
    else {
        return body;
    };
    body = body.child(section(part.p, "Sessions"));
    for session in sessions {
        body = body.child(session_row(part, session, plans));
    }
    body
}

/// A session of the task's on the runners; `plans`: with `Open session` and Move to task….
fn session_row(part: &Part<'_>, session: &RunnerSession, plans: bool) -> gpui_kit::AnyElement {
    let p = part.p;
    {
        let running = session.status == "running";
        let waits = session.ask.is_some();
        let color = if waits {
            p.accent
        } else if running {
            p.success
        } else {
            p.muted
        };
        let line = [
            Some(crate::format::capitalized(&session.status)),
            (!session.place.is_empty()).then(|| session.place.clone()),
            session
                .ask
                .clone()
                .or_else(|| session.doing.clone())
                .or_else(|| session.last.clone()),
        ]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" · ");
        let place = crate::store::sessions::places::SessionPlace::Session(
            crate::store::sessions::view::SessionRef::whole(session.id.clone()),
        );
        let id = ElementId::Name(format!("task-session-{}", session.id).into());
        let row = div()
            .flex()
            .items_start()
            .gap(px(10.))
            .py(px(5.))
            .px(px(4.))
            .child(div().pt(px(5.)).child(crate::ui::widgets::dot(color, 8.)))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .when(plans, Styled::flex_1)
                    .min_w_0()
                    .child(
                        div()
                            .truncate()
                            .text_size(px(13.))
                            .child(session.title.clone()),
                    )
                    .child(
                        div()
                            .truncate()
                            .text_size(px(11.5))
                            .text_color(p.muted)
                            .child(line),
                    ),
            )
            .when(plans, |d| {
                d.child(
                    div()
                        .flex_none()
                        .pt(px(2.))
                        .text_size(px(11.5))
                        .text_color(p.accent)
                        .child("Open session"),
                )
            });
        let entry = crate::ui::sessions::link(part.store, place, id, row, p);
        if plans {
            let moving = Moving::on_task(session, part.task.id);
            entry
                .context_menu(move |menu, _, _| menu.item(move_to_task::menu_item(moving.clone())))
                .into_any_element()
        } else {
            entry.into_any_element()
        }
    }
}
