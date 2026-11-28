//! Every run of work on a task's page that shows its plan, listed under Sessions whether or not
//! anything runs now: each one's state (running, finished, stopped, failed, lost), who ran it and
//! on which account, when it started and ended, and what opening it shows (its session's
//! transcript, a worker's included, else a sheet with what it was asked and what it answered).
//! The head's session at work covers a live worker run too, and a task with nothing behind it
//! says so rather than "working".

use emberhut_api::ids::{RunId, SessionId};
use emberhut_api::task_live::LiveState;
use emberhut_api::task_page::{Run, TaskPage};
use emberhut_api::tasks::{Issue, TaskStatus};
use jiff::ZonedDateTime;

use super::clock;
use super::runs::{self, RunStatus};
use crate::brand::APP_NAME;
use crate::store::sessions::words::short_title;

/// What the head says of an open task with nothing behind it.
pub(crate) const NO_ONE: &str = "No one is on it";

/// What "Start it" sends to the task.
pub(crate) const START_IT: &str = "Start it";

/// Where a run stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Phase {
    /// A process is behind it now.
    Running,
    /// It ended as it should.
    Finished,
    /// It was stopped.
    Stopped,
    /// It failed.
    Failed,
    /// Nothing was behind it any more, and the server closed it (or its end was never heard).
    Lost,
}

impl Phase {
    /// Its word on the page.
    #[must_use]
    pub(crate) const fn word(self) -> &'static str {
        match self {
            Self::Running => "Running",
            Self::Finished => "Finished",
            Self::Stopped => "Stopped",
            Self::Failed => "Failed",
            Self::Lost => "Lost",
        }
    }
}

/// What opening a run shows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Opens {
    /// The transcript of its session (a runner's `r-…`, a worker's `w-<task>`).
    Session(SessionId),
    /// No transcript on this server (an imported run, say): a sheet with what it was asked,
    /// its answer, its times and how it ended.
    Sheet,
}

/// A run as the Sessions list shows it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct RunRow {
    /// The run's id.
    pub(crate) run: RunId,
    /// Where it stands.
    pub(crate) phase: Phase,
    /// Who ran it: the assistant's worker, or its session's title.
    pub(crate) who: String,
    /// The line under it: its state, account, when it started and ended.
    pub(crate) line: String,
    /// What opening it shows.
    pub(crate) opens: Opens,
    /// It ran in a runner's session, which can move to another task.
    pub(crate) movable: bool,
}

/// Whether a process is behind `run` now: the server says so, or (an older server, which
/// doesn't) it has no end and the task's open run is its thread.
#[must_use]
pub(crate) fn is_live(run: &Run, task: &Issue) -> bool {
    if run.live {
        return true;
    }
    let open = task
        .live
        .as_ref()
        .filter(|live| matches!(live.state, LiveState::Running | LiveState::Queued))
        .and_then(|live| live.run.as_ref());
    run.ended.is_none()
        && run.outcome.is_none()
        && open.is_some_and(|open| open.session.is_none() && open.thread == run.thread)
}

/// Where `run` stands.
#[must_use]
pub(crate) fn phase(run: &Run, task: &Issue) -> Phase {
    if is_live(run, task) {
        return Phase::Running;
    }
    match run
        .outcome
        .as_deref()
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("lost") => Phase::Lost,
        Some("stopped" | "canceled" | "cancelled" | "killed" | "interrupted") => Phase::Stopped,
        Some("failed" | "error" | "errored") => Phase::Failed,
        Some(_) => Phase::Finished,
        None if run.ended.is_some() => Phase::Finished,
        None => Phase::Lost,
    }
}

/// What opening `run` shows: its session's transcript, as the server names it or (an older
/// server) as the page lists the session it ran in; else its sheet.
#[must_use]
pub(crate) fn opens(run: &Run, page: &TaskPage) -> Opens {
    if let Some(session) = &run.session {
        return Opens::Session(session.clone());
    }
    page.sessions
        .iter()
        .find(|session| !run.thread.is_empty() && session.id.as_str() == run.thread)
        .map_or(Opens::Sheet, |session| Opens::Session(session.id.clone()))
}

/// Whether `run` is a worker's.
fn is_worker(run: &Run) -> bool {
    run.kind == "worker"
        || run
            .session
            .as_ref()
            .is_some_and(|session| session.as_str().starts_with("w-"))
}

/// Who ran `run`: the assistant's worker, else its session's (or thread's) title.
#[must_use]
pub(crate) fn who(run: &Run, page: &TaskPage) -> String {
    if is_worker(run) {
        return format!("{APP_NAME}'s worker");
    }
    let session = page
        .sessions
        .iter()
        .find(|session| !run.thread.is_empty() && session.id.as_str() == run.thread);
    match (session, &run.title) {
        (Some(session), _) if !session.place.is_empty() => {
            format!("{} on {}", short_title(&session.title), session.place)
        }
        (Some(session), _) => short_title(&session.title).to_owned(),
        (None, Some(title)) if !title.trim().is_empty() => short_title(title).to_owned(),
        _ => "A turn of work".to_owned(),
    }
}

/// When `run` started and ended: a run over whose end was never heard doesn't say `so far`.
#[must_use]
pub(crate) fn times(run: &Run, phase: Phase, now: &ZonedDateTime) -> String {
    let start = run.started.as_ref().and_then(clock::instant);
    match (start, &run.ended) {
        (Some(start), None) if phase != Phase::Running => {
            format!("Started {} · no end heard", clock::day_and_time(start, now))
        }
        _ => runs::run_when(run, now),
    }
}

/// The task's runs as the Sessions list shows them, newest first.
#[must_use]
pub(crate) fn rows(task: &Issue, page: Option<&TaskPage>, now: &ZonedDateTime) -> Vec<RunRow> {
    let Some(page) = page else {
        return Vec::new();
    };
    runs::timeline(Some(page))
        .iter()
        // A turn rebuilt from an older server's history has nothing to open or list.
        .filter(|run| run.id.get() > 0)
        .map(|run| {
            let phase = phase(run, task);
            let opens = opens(run, page);
            let line = [
                Some(phase.word().to_owned()),
                run.account
                    .clone()
                    .filter(|account| !account.trim().is_empty()),
                Some(times(run, phase, now)),
                run.imported.then(|| "imported".to_owned()),
            ]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" · ");
            let movable = matches!(&opens, Opens::Session(id) if id.as_str().starts_with("r-"));
            RunRow {
                run: run.id,
                phase,
                who: who(run, page),
                line,
                opens,
                movable,
            }
        })
        .collect()
}

/// The Sessions heading's note: `2 · 1 running`, `2 · last finished 27 Nov`.
#[must_use]
pub(crate) fn heading_note(rows: &[RunRow], runs: &[Run], now: &ZonedDateTime) -> Option<String> {
    if rows.is_empty() {
        return None;
    }
    let running = rows
        .iter()
        .filter(|row| row.phase == Phase::Running)
        .count();
    let tail = if running > 0 {
        Some(format!("{running} running"))
    } else {
        runs.iter()
            .filter_map(|run| run.ended.as_ref().and_then(clock::instant))
            .max()
            .map(|ended| format!("last finished {}", day(ended, now)))
    };
    Some(
        [Some(rows.len().to_string()), tail]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" · "),
    )
}

/// A day as the Sessions note says it: `today`, `yesterday`, `27 Nov`.
fn day(at: jiff::Timestamp, now: &ZonedDateTime) -> String {
    let zoned = at.to_zoned_datetime(now.time_zone().clone());
    match crate::store::lookup::days_from(zoned.date(), now.date()) {
        Some(0) => "today".to_owned(),
        Some(1) => "yesterday".to_owned(),
        _ => zoned.strftime("%-d %b").to_string(),
    }
}

/// The run a sheet shows, by id.
#[must_use]
pub(crate) fn find(page: Option<&TaskPage>, run: RunId) -> Option<Run> {
    runs::timeline(page).into_iter().find(|r| r.id == run)
}

/// A run's sheet, when this server keeps no transcript of it: its title, and in markdown its
/// state, account and times, what it was asked, its answer and its STATUS line.
#[must_use]
pub(crate) fn sheet(
    run: &Run,
    task: &Issue,
    page: &TaskPage,
    now: &ZonedDateTime,
) -> (String, String) {
    let phase = phase(run, task);
    let title = format!("{} · {}", who(run, page), phase.word());
    let mut facts = vec![format!("**{}**", phase.word())];
    if let Some(account) = run.account.as_ref().filter(|a| !a.trim().is_empty()) {
        facts.push(format!("on {account}"));
    }
    facts.push(times(run, phase, now));
    let mut parts = vec![facts.join(" · ")];
    if let Some(outcome) = run.outcome.as_deref().filter(|o| !o.is_empty()) {
        parts.push(format!("How it ended: {outcome}"));
    }
    let kept = |text: Option<&str>| {
        text.map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_owned)
    };
    parts.push("**Asked**".to_owned());
    parts.push(kept(run.asked.as_deref()).unwrap_or_else(|| "Not kept.".to_owned()));
    parts.push("**Answer**".to_owned());
    parts.push(kept(run.answer.as_deref()).unwrap_or_else(|| "No answer kept.".to_owned()));
    if let Some(status) = run.status.as_deref().and_then(RunStatus::parse) {
        parts.push(status.text);
    }
    parts.push(if run.imported {
        "_It came from an import, so this server has no transcript of it._".to_owned()
    } else {
        "_This server keeps no transcript of it._".to_owned()
    });
    let text = parts.join("\n\n");
    (title, text)
}

/// The worker run at work when no runner session runs: its transcript and when it started,
/// from the page's live runs or (before the page comes) the task's open run.
#[must_use]
pub(crate) fn worker_at_work(
    task: &Issue,
    page: Option<&TaskPage>,
) -> Option<(SessionId, Option<jiff::Timestamp>)> {
    let started = |at: Option<&emberhut_api::time::Timestamp>| at.and_then(clock::instant);
    let from_page = page
        .and_then(|page| page.runs.as_ref())
        .into_iter()
        .flatten()
        .find(|run| run.live && is_worker(run))
        .and_then(|run| {
            let session = run.session.clone()?;
            Some((session, started(run.started.as_ref())))
        });
    if from_page.is_some() {
        return from_page;
    }
    let live = task.live.as_ref()?;
    let run = live.run.as_ref().filter(|run| run.worker)?;
    if !matches!(live.state, LiveState::Running | LiveState::Queued) {
        return None;
    }
    Some((run.session.clone()?, started(run.started.as_ref())))
}

/// An open task with nothing behind it: "No one is on it", with Start it.
#[must_use]
pub(crate) fn no_one_on_it(task: &Issue) -> bool {
    task.live
        .as_ref()
        .is_some_and(|live| live.state == LiveState::Stalled)
        && !matches!(task.status, TaskStatus::Done | TaskStatus::Canceled)
}

#[cfg(test)]
#[path = "run_list_tests.rs"]
mod tests;
