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

/// The most characters of the words a stalled task quotes from its last turn.
pub(crate) const QUOTE_MAX: usize = 120;

/// A live state in two parts: the state itself, drawn in its colour (`Stalled · 43 h`,
/// `Waiting on the merge queue`), and the quiet words after it (`since its last turn said:
/// Pushed it.`, the session's name), which the head puts on a muted line of its own and a row
/// after the state on its one line.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct LiveWords {
    /// The state, in its colour.
    pub(crate) state: String,
    /// The muted words after it, if any.
    pub(crate) quote: Option<String>,
}

impl LiveWords {
    /// Both parts as one line, for a screen reader: `Stalled · 43 h · since …`.
    #[must_use]
    pub(crate) fn spoken(&self) -> String {
        match &self.quote {
            Some(quote) => format!("{} · {quote}", self.state),
            None => self.state.clone(),
        }
    }
}

/// The first sentence of `text`: up to the first `.`, `!`, `?` or `…` followed by a space
/// (`v0.1.0` and `e.g.,` stay whole), else all of it.
#[must_use]
pub(crate) fn first_sentence(text: &str) -> &str {
    let text = text.trim();
    let mut chars = text.char_indices().peekable();
    while let Some((at, c)) = chars.next() {
        if matches!(c, '.' | '!' | '?' | '…')
            && chars.peek().is_some_and(|&(_, next)| next.is_whitespace())
        {
            return &text[..at + c.len_utf8()];
        }
    }
    text
}

/// What a stalled task's last turn said, to quote: its STATUS line's `waiting on …` or
/// `blocked: …` when it ended with one, else the first sentence of its last line;
/// [`QUOTE_MAX`] characters at most.
fn said_of(live: &TaskLive) -> Option<String> {
    let said = match live.waiting_on.as_deref().map(str::trim) {
        Some(on) if !on.is_empty() && live.blocked => format!("blocked: {on}"),
        Some(on) if !on.is_empty() => format!("waiting on {on}"),
        _ => live
            .last
            .as_ref()
            .and_then(|last| last.line.as_deref())
            .map(first_sentence)
            .filter(|line| !line.is_empty())?
            .to_owned(),
    };
    Some(cut(&said, QUOTE_MAX))
}

/// Between turns: what it waits on (`Waiting on the merge queue`), with whose turn it was
/// muted after it (`Fix the build`); none in any other state.
#[must_use]
pub(crate) fn between_words(task: &Issue, sessions: &[&RunnerSession]) -> Option<LiveWords> {
    let live = task
        .live
        .as_ref()
        .filter(|live| live.state == LiveState::Between)?;
    Some(LiveWords {
        state: between_name(live),
        quote: last_session_title(task, sessions).map(str::to_owned),
    })
}

/// Stalled, as stuck: `Stalled · 40 min`, then muted `since Fix the build said: waiting on the
/// merge queue`. How long since its last turn ended, who said it and what ([`said_of`]); the
/// parts the server didn't send are left out (`Stalled · 40 min` alone). None unless the task
/// is stalled.
#[must_use]
pub(crate) fn stalled_words(
    task: &Issue,
    sessions: &[&RunnerSession],
    now: Timestamp,
) -> Option<LiveWords> {
    let live = task
        .live
        .as_ref()
        .filter(|live| live.state == LiveState::Stalled)?;
    let since = live
        .since
        .as_ref()
        .or_else(|| live.last.as_ref().and_then(|last| last.ended.as_ref()))
        .and_then(clock::instant);
    let state = match since {
        Some(since) => format!("Stalled · {}", span_words(since, now)),
        None => "Stalled".to_owned(),
    };
    let who = last_session_title(task, sessions).unwrap_or("its last turn");
    Some(LiveWords {
        state,
        quote: said_of(live).map(|said| format!("since {who} said: {said}")),
    })
}

/// What a row says of what goes on now, and how it is drawn: which one runs it, what it waits
/// on between turns, or how it stalled.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum RowLive {
    /// A turn of its own runs now.
    Running(LiveWords),
    /// Between turns.
    Between(LiveWords),
    /// Stalled.
    Stalled(LiveWords),
}

impl RowLive {
    /// Its words.
    #[must_use]
    pub(crate) fn words(&self) -> &LiveWords {
        match self {
            Self::Running(words) | Self::Between(words) | Self::Stalled(words) => words,
        }
    }

    /// Its words as one line, for a screen reader.
    #[must_use]
    pub(crate) fn spoken(&self) -> String {
        self.words().spoken()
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
        .map(|state| RowLive::Running(LiveWords { state, quote: None }))
        .or_else(|| between_words(task, sessions).map(RowLive::Between))
        .or_else(|| stalled_words(task, sessions, now).map(RowLive::Stalled))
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

    /// Live words with a state and, maybe, a quote.
    fn words(state: &str, quote: Option<&str>) -> LiveWords {
        LiveWords {
            state: state.to_owned(),
            quote: quote.map(str::to_owned),
        }
    }

    #[test]
    fn between_turns_it_says_what_it_waits_on_and_whose_turn_it_was_muted() {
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
        let between = row_live(&task, &sessions, now());
        assert_eq!(
            between,
            Some(RowLive::Between(words(
                "Waiting on the merge queue",
                Some("Ship it")
            )))
        );
        assert_eq!(
            between.unwrap().spoken(),
            "Waiting on the merge queue · Ship it"
        );
        let blocked = live(&json!({"state": "between", "alarm": false,
            "waitingOn": "the signing key", "blocked": true}));
        assert_eq!(
            between_words(&blocked, &[]),
            Some(words("Blocked: the signing key", None))
        );
        let bare = live(&json!({"state": "between", "alarm": false}));
        assert_eq!(
            between_words(&bare, &[]),
            Some(words("Between turns", None))
        );
    }

    #[test]
    fn a_stalled_task_says_how_long_in_its_state_and_quotes_its_word_apart() {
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
            stalled_words(&task, &[&said], now()),
            Some(words(
                "Stalled · 40 min",
                Some("since Fix the build said: waiting on the merge queue")
            )),
            "its STATUS line first"
        );
        let plain = live(&json!({"state": "stalled", "alarm": false,
            "last": {"ended": "2026-11-25T07:00:00Z", "line": "Drafted it"}}));
        assert_eq!(
            stalled_words(&plain, &[], now()),
            Some(words(
                "Stalled · 3 h",
                Some("since its last turn said: Drafted it")
            ))
        );
        let bare = live(&json!({"state": "stalled", "alarm": false,
            "since": "2026-11-22T10:00:00Z"}));
        assert_eq!(
            stalled_words(&bare, &[], now()),
            Some(words("Stalled · 3 d", None))
        );
        let unknown = live(&json!({"state": "stalled", "alarm": false,
            "waitingOn": "a review", "blocked": true}));
        assert_eq!(
            stalled_words(&unknown, &[], now()),
            Some(words(
                "Stalled",
                Some("since its last turn said: blocked: a review")
            ))
        );
        assert!(matches!(
            row_live(&task, &[], now()),
            Some(RowLive::Stalled(_))
        ));
    }

    #[test]
    fn with_no_status_line_it_quotes_the_first_sentence_only() {
        let task = live(&json!({"state": "stalled", "alarm": false,
            "since": "2026-11-23T15:00:00Z", "last": {"ended": "2026-11-23T15:00:00Z",
            "line": "My advice: ship it. Three reviewers read it through and found nothing broken. The rest can wait."}}));
        assert_eq!(
            stalled_words(&task, &[], now()),
            Some(words(
                "Stalled · 43 h",
                Some("since its last turn said: My advice: ship it.")
            ))
        );
    }

    #[test]
    fn a_sentence_ends_at_its_stop_before_a_space() {
        assert_eq!(first_sentence("Done. Then more."), "Done.");
        assert_eq!(first_sentence("Ready? Yes"), "Ready?");
        assert_eq!(
            first_sentence("Shipped v0.1.0 to the store"),
            "Shipped v0.1.0 to the store"
        );
        assert_eq!(first_sentence("Wait... then go"), "Wait...");
        assert_eq!(first_sentence("  One line only.  "), "One line only.");
        assert_eq!(first_sentence(""), "");
    }

    #[test]
    fn a_long_quote_is_cut_to_its_most_characters() {
        let long = "word ".repeat(60);
        let task = live(&json!({"state": "stalled", "alarm": false,
            "last": {"ended": "2026-11-25T09:00:00Z", "line": long}}));
        let quote = stalled_words(&task, &[], now()).unwrap().quote.unwrap();
        let said = quote.strip_prefix("since its last turn said: ").unwrap();
        assert!(said.ends_with('…'), "{said}");
        assert!(said.chars().count() <= QUOTE_MAX + 1, "{said}");
        let status = live(&json!({"state": "stalled", "alarm": false,
            "waitingOn": "x".repeat(200)}));
        let quote = stalled_words(&status, &[], now()).unwrap().quote.unwrap();
        assert!(quote.ends_with('…'), "a STATUS line too");
    }
}
