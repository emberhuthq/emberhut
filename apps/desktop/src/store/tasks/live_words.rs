//! A task's live state in the words its row and its page's head use: which session or worker
//! runs it now and where, what it waits on between turns, and how long it has been stalled and
//! on whose word. The phone says the same.

use emberhut_api::task_live::{LiveRun, LiveState, TaskLive};
use emberhut_api::tasks::Issue;
use emberhut_api::work::RunnerSession;
use jiff::Timestamp;

use super::clock;
use crate::brand::APP_NAME;
use crate::store::sessions::words::short_title;

/// Who does a run: its session's short title, the task's worker, or "a session" when the
/// server names neither.
#[must_use]
pub(crate) fn run_who(run: &LiveRun) -> String {
    if run.worker {
        return format!("{APP_NAME}'s worker");
    }
    match run.title.as_deref().map(str::trim) {
        Some(title) if !title.is_empty() => short_title(title).to_owned(),
        _ => "a session".to_owned(),
    }
}

/// `Running · Fix the build on the Linux PC`: while a turn of its own runs now; none otherwise.
#[must_use]
pub(crate) fn running_line(task: &Issue) -> Option<String> {
    let live = task
        .live
        .as_ref()
        .filter(|live| live.state == LiveState::Running)?;
    let run = live.run.as_ref()?;
    let place = run.place.as_deref().unwrap_or_else(|| run.machine.as_str());
    Some(format!("Running · {} on {place}", run_who(run)))
}

/// [`running_line`] with the session's title cut at `most` characters, so a long title
/// still leaves room for where it runs (`Running · Emberhut releases: RC on Git… on runner`).
#[must_use]
pub(crate) fn running_line_cut(task: &Issue, most: usize) -> Option<String> {
    let live = task
        .live
        .as_ref()
        .filter(|live| live.state == LiveState::Running)?;
    let run = live.run.as_ref()?;
    let place = run.place.as_deref().unwrap_or_else(|| run.machine.as_str());
    Some(format!("Running · {} on {place}", cut(&run_who(run), most)))
}

/// `text` cut at `most` characters, ending in "…" when it was longer.
#[must_use]
pub(crate) fn cut(text: &str, most: usize) -> String {
    match text.char_indices().nth(most) {
        Some((at, _)) => format!("{}…", text[..at].trim_end()),
        None => text.to_owned(),
    }
}

/// A span in words: `40 min` under an hour, `3 h` under two days, else `4 d`.
#[must_use]
pub(crate) fn span_words(from: Timestamp, to: Timestamp) -> String {
    let minutes = (to.as_second() - from.as_second()).max(0) / 60;
    if minutes < 60 {
        return format!("{minutes} min");
    }
    let hours = minutes / 60;
    if hours < 48 {
        format!("{hours} h")
    } else {
        format!("{} d", hours / 24)
    }
}

/// Between turns: `Waiting on the merge queue`, `Blocked: the signing key`, or `Between turns`
/// when its turn named nothing.
#[must_use]
pub(crate) fn between_name(live: &TaskLive) -> String {
    match live.waiting_on.as_deref().map(str::trim) {
        Some(on) if !on.is_empty() && live.blocked => format!("Blocked: {on}"),
        Some(on) if !on.is_empty() => format!("Waiting on {on}"),
        _ => "Between turns".to_owned(),
    }
}

/// The session that last worked on `task`, by its short title: the newest of `sessions` that
/// name it and run no turn now.
#[must_use]
pub(crate) fn last_session_title<'a>(
    task: &Issue,
    sessions: &[&'a RunnerSession],
) -> Option<&'a str> {
    sessions
        .iter()
        .filter(|session| session.tasks.contains(&task.id) && !session.is_running())
        .max_by(|a, b| a.updated_at.as_str().cmp(b.updated_at.as_str()))
        .map(|session| short_title(&session.title))
}

/// Between turns, with whose turn it was: `Waiting on the merge queue · Fix the build`; none in
/// any other state.
#[must_use]
pub(crate) fn between_line(task: &Issue, sessions: &[&RunnerSession]) -> Option<String> {
    let live = task
        .live
        .as_ref()
        .filter(|live| live.state == LiveState::Between)?;
    let name = between_name(live);
    Some(match last_session_title(task, sessions) {
        Some(who) => format!("{name} · {who}"),
        None => name,
    })
}

/// Stalled, as stuck: `Stalled · 40 min since Fix the build said: waiting on the merge queue`.
/// How long since its last turn ended, who said it and what (its turn's "waiting on …", else
/// its last line); the parts the server didn't send are left out (`Stalled · 40 min`). None
/// unless the task is stalled.
#[must_use]
pub(crate) fn stalled_line(
    task: &Issue,
    sessions: &[&RunnerSession],
    now: Timestamp,
) -> Option<String> {
    let live = task
        .live
        .as_ref()
        .filter(|live| live.state == LiveState::Stalled)?;
    let since = live
        .since
        .as_ref()
        .or_else(|| live.last.as_ref().and_then(|last| last.ended.as_ref()))
        .and_then(clock::instant);
    let said = match live.waiting_on.as_deref().map(str::trim) {
        Some(on) if !on.is_empty() && live.blocked => Some(format!("blocked: {on}")),
        Some(on) if !on.is_empty() => Some(format!("waiting on {on}")),
        _ => live
            .last
            .as_ref()
            .and_then(|last| last.line.as_deref())
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .map(str::to_owned),
    };
    let who = last_session_title(task, sessions).unwrap_or("its last turn");
    let mut text = "Stalled".to_owned();
    if let Some(since) = since {
        text.push_str(" · ");
        text.push_str(&span_words(since, now));
    }
    if let Some(said) = said {
        text.push_str(if since.is_some() {
            " since "
        } else {
            " · since "
        });
        text.push_str(who);
        text.push_str(" said: ");
        text.push_str(&said);
    }
    Some(text)
}

/// What a row says of what goes on now, and how it is drawn: which one runs it, what it waits
/// on between turns, or how it stalled.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum RowLive {
    /// A turn of its own runs now.
    Running(String),
    /// Between turns.
    Between(String),
    /// Stalled.
    Stalled(String),
}

impl RowLive {
    /// Its words.
    #[must_use]
    pub(crate) fn text(&self) -> &str {
        match self {
            Self::Running(text) | Self::Between(text) | Self::Stalled(text) => text,
        }
    }
}

/// A task row's line on what goes on now; none when nothing runs, waits between turns or
/// stalled.
#[must_use]
pub(crate) fn row_live(
    task: &Issue,
    sessions: &[&RunnerSession],
    now: Timestamp,
) -> Option<RowLive> {
    running_line(task)
        .map(RowLive::Running)
        .or_else(|| between_line(task, sessions).map(RowLive::Between))
        .or_else(|| stalled_line(task, sessions, now).map(RowLive::Stalled))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::fixtures::issue;

    fn now() -> Timestamp {
        "2026-11-25T10:00:00Z".parse().unwrap()
    }

    #[test]
    fn the_heads_running_line_cuts_a_long_title_and_keeps_where() {
        let task = live(&json!({"state": "running", "alarm": false, "run": {
            "machine": "pc", "place": "the PC", "thread": "r-1",
            "title": "Release candidate on the web, both desktops and updates", "worker": false,
            "requested": null, "started": null}}));
        assert_eq!(
            running_line_cut(&task, 24).as_deref(),
            Some("Running · Release candidate on the… on the PC")
        );
        assert_eq!(
            running_line_cut(&task, 200),
            running_line(&task),
            "a short title whole"
        );
        assert_eq!(cut("Fix it", 6), "Fix it");
    }

    fn live(state: &serde_json::Value) -> Issue {
        issue(1, "working", json!({"live": state}))
    }

    fn session(id: &str, title: &str, status: &str, tasks: &[i64], at: &str) -> RunnerSession {
        serde_json::from_value(json!({"id": id, "machine": "runner", "title": title,
            "project": "", "status": status, "updatedAt": at, "place": "Linux PC",
            "doing": null, "account": null, "accountName": null, "ask": null, "last": null,
            "direct": false, "model": null, "tasks": tasks, "room": 1}))
        .unwrap()
    }

    #[test]
    fn a_running_task_says_which_one_runs_it_and_where() {
        let task = live(&json!({"state": "running", "alarm": false, "run": {
            "machine": "runner", "place": "the Linux PC", "thread": "r-1",
            "title": "Emberhut · Fix the build", "worker": false, "requested": null,
            "started": "2026-11-25T09:55:00Z", "session": "r-1"}}));
        assert_eq!(
            running_line(&task).as_deref(),
            Some("Running · Fix the build on the Linux PC")
        );
        let worker = live(&json!({"state": "running", "alarm": false, "run": {
            "machine": "worker", "thread": "w-1", "title": "The task", "worker": true,
            "requested": null, "started": null}}));
        assert_eq!(
            running_line(&worker),
            Some(format!("Running · {APP_NAME}'s worker on worker"))
        );
        let queued = live(&json!({"state": "queued", "alarm": false, "run": {
            "machine": "runner", "thread": "r-1", "title": null, "worker": false,
            "requested": null, "started": null}}));
        assert_eq!(running_line(&queued), None, "queued isn't running yet");
        assert_eq!(row_live(&queued, &[], now()), None);
    }

    #[test]
    fn between_turns_it_says_what_it_waits_on_and_whose_turn_it_was() {
        let older = session("r-1", "Old one", "completed", &[1], "2026-11-25T08:00:00Z");
        let newer = session(
            "r-2",
            "Emberhut · Ship it",
            "completed",
            &[1],
            "2026-11-25T09:00:00Z",
        );
        let other = session(
            "r-3",
            "Elsewhere",
            "completed",
            &[2],
            "2026-11-25T09:30:00Z",
        );
        let sessions = [&older, &newer, &other];
        let task = live(&json!({"state": "between", "alarm": false,
            "since": "2026-11-25T09:50:00Z", "waitingOn": "the merge queue"}));
        assert_eq!(
            row_live(&task, &sessions, now()),
            Some(RowLive::Between(
                "Waiting on the merge queue · Ship it".to_owned()
            ))
        );
        let blocked = live(&json!({"state": "between", "alarm": false,
            "waitingOn": "the signing key", "blocked": true}));
        assert_eq!(
            between_line(&blocked, &[]).as_deref(),
            Some("Blocked: the signing key")
        );
        let bare = live(&json!({"state": "between", "alarm": false}));
        assert_eq!(between_line(&bare, &[]).as_deref(), Some("Between turns"));
    }

    #[test]
    fn a_stalled_task_says_how_long_and_on_whose_word() {
        let said = session(
            "r-1",
            "Fix the build",
            "completed",
            &[1],
            "2026-11-25T09:20:00Z",
        );
        let task = live(&json!({"state": "stalled", "alarm": false,
            "since": "2026-11-25T09:20:00Z", "waitingOn": "the merge queue",
            "last": {"ended": "2026-11-25T09:20:00Z", "line": "Pushed it"}}));
        assert_eq!(
            stalled_line(&task, &[&said], now()).as_deref(),
            Some("Stalled · 40 min since Fix the build said: waiting on the merge queue")
        );
        let plain = live(&json!({"state": "stalled", "alarm": false,
            "last": {"ended": "2026-11-25T07:00:00Z", "line": "Drafted it"}}));
        assert_eq!(
            stalled_line(&plain, &[], now()).as_deref(),
            Some("Stalled · 3 h since its last turn said: Drafted it")
        );
        let bare = live(&json!({"state": "stalled", "alarm": false,
            "since": "2026-11-22T10:00:00Z"}));
        assert_eq!(
            stalled_line(&bare, &[], now()).as_deref(),
            Some("Stalled · 3 d")
        );
        let unknown = live(&json!({"state": "stalled", "alarm": false,
            "waitingOn": "a review", "blocked": true}));
        assert_eq!(
            stalled_line(&unknown, &[], now()).as_deref(),
            Some("Stalled · since its last turn said: blocked: a review")
        );
        assert!(matches!(
            row_live(&task, &[], now()),
            Some(RowLive::Stalled(_))
        ));
    }
}
