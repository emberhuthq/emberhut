//! Runs: every turn of work on a task (one turn of a thread, or one worker session), so a
//! task's state is a fact, not a label. From its runs, a task's live state: running (a run is
//! open and started), queued (sent, waiting behind another turn), waiting (an action for the
//! person), stalled (open, nothing running, nothing asked), done or canceled.

use std::borrow::Cow;
use std::sync::LazyLock;

use jiff::Timestamp;
use regex::Regex;

use super::ask::plain_text;
use super::{RunId, Status, Task, TaskId};

/// What a run is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum RunKind {
    /// A turn of a thread or a runner session.
    Thread,
    /// A worker's session.
    Worker,
}

impl RunKind {
    /// Its word.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Thread => "thread",
            Self::Worker => "worker",
        }
    }

    /// The kind `word` names; anything else is a thread's turn.
    #[must_use]
    pub fn parse(word: &str) -> Self {
        if word == "worker" {
            Self::Worker
        } else {
            Self::Thread
        }
    }
}

/// One turn of work on a task.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Run {
    /// Its id.
    pub id: RunId,
    /// The task it was for.
    pub task: Option<TaskId>,
    /// The machine it ran on (`worker` for a worker's).
    pub machine: String,
    /// Its thread, session or unit.
    pub thread: String,
    /// Its kind.
    pub kind: RunKind,
    /// What it was asked (400 characters at most).
    pub asked: Option<String>,
    /// When it was sent.
    pub requested: Option<Timestamp>,
    /// When it started.
    pub started: Option<Timestamp>,
    /// When it ended.
    pub ended: Option<Timestamp>,
    /// How it ended.
    pub outcome: Option<String>,
    /// Its last answer.
    pub last: Option<String>,
    /// Its status line.
    pub status_line: Option<String>,
    /// It was matched to its task by a guess.
    pub inferred: bool,
    /// Its end was applied to its task.
    pub applied: bool,
}

/// A run to open.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NewRun {
    /// Its task.
    pub task: TaskId,
    /// Its machine.
    pub machine: String,
    /// Its thread, session or unit.
    pub thread: String,
    /// Its kind.
    pub kind: RunKind,
    /// What it was asked.
    pub asked: Option<String>,
    /// It is already running (a worker's session), not only sent.
    pub started: bool,
}

/// Where a task stands now.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum LiveState {
    /// A run is on.
    Running,
    /// Sent, waiting behind another turn.
    Queued,
    /// Waiting on the person.
    Waiting,
    /// Open, with nothing running and nothing asked.
    Stalled,
    /// Not started.
    Todo,
    /// Parked until a day.
    Parked,
    /// Held by its parent, which waits on the person.
    Held,
    /// Done.
    Done,
    /// Put away.
    Canceled,
}

impl LiveState {
    /// Its word.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Queued => "queued",
            Self::Waiting => "waiting",
            Self::Stalled => "stalled",
            Self::Todo => "todo",
            Self::Parked => "parked",
            Self::Held => "held",
            Self::Done => "done",
            Self::Canceled => "canceled",
        }
    }
}

/// The run doing a task.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LiveRun {
    /// Its machine.
    pub machine: String,
    /// That machine in words.
    pub place: String,
    /// Its thread, session or unit.
    pub thread: String,
    /// It is a worker's session.
    pub worker: bool,
    /// When it was sent.
    pub requested: Option<Timestamp>,
    /// When it started.
    pub started: Option<Timestamp>,
    /// The session whose transcript shows it ([`session_of`]).
    pub session: Option<String>,
}

/// How a task's last run ended.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LiveLast {
    /// When.
    pub ended: Option<Timestamp>,
    /// Its last line, plain.
    pub line: Option<String>,
}

/// A task's live state.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Live {
    /// Where it stands.
    pub state: LiveState,
    /// Since when.
    pub since: Option<Timestamp>,
    /// Its run was matched by a guess.
    pub inferred: Option<bool>,
    /// The run doing it.
    pub run: Option<LiveRun>,
    /// Parked until.
    pub until: Option<String>,
    /// The parent holding it.
    pub by: Option<TaskId>,
    /// How its last run ended.
    pub last: Option<LiveLast>,
}

impl Live {
    fn bare(state: LiveState) -> Self {
        Self {
            state,
            since: None,
            inferred: None,
            run: None,
            until: None,
            by: None,
            last: None,
        }
    }
}

/// A machine in words, for the app: a worker runs on the server's own machine.
#[must_use]
pub fn place_of(machine: &str) -> String {
    if machine == RunKind::Worker.as_str() {
        "this machine".to_owned()
    } else {
        machine.to_owned()
    }
}

/// The session whose transcript shows `run`: a runner session's turn is its session (`r-...`);
/// a worker's run is its task's worker session (`w-<task>`), whose transcript is the turn files
/// this server keeps, so none for an `imported` one; none for a coding-thread app's turn, whose
/// steps this server doesn't keep.
#[must_use]
pub fn session_of(run: &Run, imported: bool) -> Option<String> {
    match run.kind {
        RunKind::Worker if !imported => run
            .task
            .map(|task| format!("{}{}", super::wire::WORKER_SESSION_PREFIX, task.get())),
        RunKind::Worker => None,
        RunKind::Thread => run
            .thread
            .starts_with(super::wire::RUNNER_SESSION_PREFIX)
            .then(|| run.thread.clone()),
    }
}

/// A pattern of this module's: none if it didn't compile (its tests say so), and then what it
/// would find isn't found.
fn rx(pattern: &str) -> Option<Regex> {
    Regex::new(pattern).ok()
}

static STATUS: LazyLock<Option<Regex>> =
    LazyLock::new(|| rx(r"(?i)STATUS:\s*(done|working|blocked|needs\s+\w+)\b\s*:?\s*([^\n]*)"));
static LINKS: LazyLock<Option<Regex>> =
    LazyLock::new(|| rx(r"(?:https?://|~/|\.{0,2}/[\w.-]+/)\S*"));
static HASHES: LazyLock<Option<Regex>> = LazyLock::new(|| rx(r"\b[0-9a-f]{7,40}\b"));
static COACHING: LazyLock<Option<Regex>> = LazyLock::new(|| rx(r"\A💬[^\n]*\n+"));
static STATUS_LINES: LazyLock<Option<Regex>> = LazyLock::new(|| rx(r"STATUS:[^\n]*"));
static ASK_TAIL: LazyLock<Option<Regex>> =
    LazyLock::new(|| rx(r"(?is)\s*End your reply with its STATUS line.*\z"));

/// `text` with `pattern`'s matches replaced (as is when the pattern is missing).
fn replace<'t>(
    pattern: &LazyLock<Option<Regex>>,
    text: &'t str,
    with: impl regex::Replacer,
) -> Cow<'t, str> {
    pattern
        .as_ref()
        .map_or(Cow::Borrowed(text), |re| re.replace_all(text, with))
}

/// A run's last status line (`STATUS: done`, `working: ...`, `blocked: ...`, `needs ...`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StatusLine {
    /// `done`, `working`, `blocked` or `needs`.
    pub kind: String,
    /// What it says after the word.
    pub text: String,
    /// The line as written.
    pub raw: String,
}

/// The last `STATUS:` line of a run's answer.
#[must_use]
pub fn parse_status(text: &str) -> Option<StatusLine> {
    let caps = STATUS.as_ref()?.captures_iter(text).last()?;
    let word = caps[1].to_lowercase();
    Some(StatusLine {
        kind: if word.starts_with("needs") {
            "needs".to_owned()
        } else {
            word
        },
        text: caps[2].trim().replace(['*', '_', '`'], ""),
        raw: caps[0].trim().to_owned(),
    })
}

/// A run's answer as its task's page shows it: without the coaching line a turn may open with
/// (`💬 ...`) and without its `STATUS:` lines.
#[must_use]
pub fn answer_text(text: &str) -> String {
    let text = replace(&COACHING, text, "");
    replace(&STATUS_LINES, &text, "").into_owned()
}

/// What a run was asked, as its task's page shows it: without the closing instruction to end
/// the reply with a STATUS line.
#[must_use]
pub fn asked_text(text: &str) -> String {
    replace(&ASK_TAIL, text, "").into_owned()
}

/// A run's answer as one plain line for the app: no status lines, links, paths or commit
/// hashes; the first line with words, 200 characters at most.
#[must_use]
pub fn plain_line(text: &str) -> Option<String> {
    let text = replace(&STATUS, text, "");
    let text = plain_text(&text);
    let text = replace(&LINKS, &text, "");
    let text = replace(&HASHES, &text, |caps: &regex::Captures<'_>| {
        if caps[0].bytes().any(|b| b.is_ascii_digit()) {
            String::new()
        } else {
            caps[0].to_owned()
        }
    });
    let line = text
        .lines()
        .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
        .find(|line| line.chars().any(char::is_alphanumeric))?;
    Some(line.chars().take(200).collect())
}

/// Where the end of a run closed as stale was taken from: the first of these there is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum EndFrom {
    /// The last event heard from its session (a thread's run).
    Heard,
    /// The last line its worker wrote in the task's history while it ran (a worker's run).
    AgentLine,
    /// When its task was done.
    DoneAt,
    /// When its task last changed.
    Updated,
    /// Nothing later is known: when it started.
    Opened,
}

impl EndFrom {
    /// In words, for the admin command's sample.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Heard => "its session's last event",
            Self::AgentLine => "its worker's last line",
            Self::DoneAt => "its task's done time",
            Self::Updated => "its task's last change",
            Self::Opened => "its start",
        }
    }
}

/// What is known of a stale run's end.
#[derive(Clone, Copy, Debug)]
pub struct EndClues<'a> {
    /// When its session was last heard of (a thread's run with a record of its session).
    pub heard: Option<Timestamp>,
    /// Its task's history lines its worker wrote, oldest first, with when (a worker's run; none
    /// for a thread's, whose lines are the assistant's like every other).
    pub agent_lines: &'a [(Timestamp, &'a str)],
    /// When the task's next run started, if one did: this one was over by then.
    pub next: Option<Timestamp>,
    /// When its task was done.
    pub done_at: Option<Timestamp>,
    /// When its task last changed.
    pub updated: Option<Timestamp>,
    /// Its last answer as known elsewhere (its session's record), for a run that has none.
    pub last: Option<&'a str>,
    /// Now.
    pub now: Timestamp,
}

/// A stale run's end, as [`stale_end`] finds it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StaleEnd {
    /// When it ended.
    pub at: Timestamp,
    /// Where that was taken from.
    pub from: EndFrom,
    /// Its answer, for a run that has none: its worker's last line while it ran, else the
    /// answer known elsewhere.
    pub last: Option<String>,
}

/// The end of a run with no process behind it any more, at its last known moment rather than
/// when it was noticed: the first of its session's last event, its worker's last line in the
/// task's history while it ran, its task's done time and its task's last change that is not
/// before it started; else its start. The end is never before its start, nor after now or the
/// start of the task's next run.
#[must_use]
pub fn stale_end(run: &Run, clues: &EndClues<'_>) -> StaleEnd {
    let opened = run
        .started
        .or(run.requested)
        .unwrap_or(Timestamp::UNIX_EPOCH);
    let ceiling = clues.next.map_or(clues.now, |next| next.min(clues.now));
    let ceiling = ceiling.max(opened);
    let within = |at: &Timestamp| *at >= opened && *at <= ceiling;
    let line = if run.kind == RunKind::Worker {
        clues.agent_lines.iter().rev().find(|(at, _)| within(at))
    } else {
        None
    };
    let after = |at: Option<Timestamp>| at.filter(|at| *at >= opened);
    let (at, from) = if let Some(heard) = clues.heard {
        (heard, EndFrom::Heard)
    } else if let Some((at, _)) = line {
        (*at, EndFrom::AgentLine)
    } else if let Some(done) = after(clues.done_at) {
        (done, EndFrom::DoneAt)
    } else if let Some(updated) = after(clues.updated) {
        (updated, EndFrom::Updated)
    } else {
        (opened, EndFrom::Opened)
    };
    let last = match &run.last {
        Some(_) => None,
        None => line
            .map(|(_, text)| (*text).to_owned())
            .or_else(|| clues.last.map(str::to_owned)),
    };
    StaleEnd {
        at: at.clamp(opened, ceiling),
        from,
        last,
    }
}

/// A task's live state from what is actually happening, first match wins: its own open turn or
/// worker session; its worker's unit; an action for the person; not started; parked; held by a
/// parent that waits on the person; else, when it is marked working, stalled.
///
/// `open` must be a run with a process behind it, and `task.worker` a worker that runs: a run
/// whose end was missed (its worker gone, its session over) is not work going on, so the
/// caller leaves it out, and the task falls through to its real status (stalled when it is
/// still marked working, done when done).
#[must_use]
pub fn live_of(
    task: &Task,
    open: Option<&Run>,
    last: Option<&Run>,
    parent: Option<&Task>,
    now: Timestamp,
) -> Live {
    match task.status {
        Status::Done => return Live::bare(LiveState::Done),
        Status::Canceled => return Live::bare(LiveState::Canceled),
        _ => {}
    }
    let last_out = last.map(|run| LiveLast {
        ended: run.ended,
        line: run
            .last
            .as_deref()
            .and_then(|last| plain_line(&answer_text(last))),
    });
    if let Some(run) = open {
        return Live {
            state: if run.started.is_some() {
                LiveState::Running
            } else {
                LiveState::Queued
            },
            since: run.started.or(run.requested),
            inferred: Some(run.inferred),
            run: Some(LiveRun {
                machine: run.machine.clone(),
                place: place_of(&run.machine),
                thread: run.thread.clone(),
                worker: run.kind == RunKind::Worker,
                requested: run.requested,
                started: run.started,
                session: session_of(run, false),
            }),
            last: last_out,
            ..Live::bare(LiveState::Running)
        };
    }
    if let Some(unit) = &task.worker {
        return Live {
            since: Some(task.updated),
            run: Some(LiveRun {
                machine: RunKind::Worker.as_str().to_owned(),
                place: place_of(RunKind::Worker.as_str()),
                thread: unit.clone(),
                worker: true,
                requested: None,
                started: None,
                session: Some(format!(
                    "{}{}",
                    super::wire::WORKER_SESSION_PREFIX,
                    task.id.get()
                )),
            }),
            ..Live::bare(LiveState::Running)
        };
    }
    if task.status == Status::Waiting || task.action.is_some() {
        return Live {
            last: last_out,
            ..Live::bare(LiveState::Waiting)
        };
    }
    if task.status == Status::Todo {
        return Live::bare(LiveState::Todo);
    }
    if let Some(until) = &task.parked_until
        && until.as_str() > now.to_string().as_str()
    {
        return Live {
            until: Some(until.clone()),
            last: last_out,
            ..Live::bare(LiveState::Parked)
        };
    }
    if let Some(parent) = parent
        && (parent.status == Status::Waiting || parent.action.is_some())
    {
        return Live {
            by: Some(parent.id),
            last: last_out,
            ..Live::bare(LiveState::Held)
        };
    }
    Live {
        since: last.and_then(|run| run.ended).or(Some(task.updated)),
        last: last_out,
        ..Live::bare(LiveState::Stalled)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::task::tests::task;

    #[test]
    fn every_pattern_compiles() {
        assert!(STATUS.is_some(), "STATUS");
        assert!(LINKS.is_some(), "LINKS");
        assert!(HASHES.is_some(), "HASHES");
        assert!(COACHING.is_some(), "COACHING");
        assert!(STATUS_LINES.is_some(), "STATUS_LINES");
        assert!(ASK_TAIL.is_some(), "ASK_TAIL");
    }

    fn run(started: bool, ended: bool) -> Run {
        Run {
            id: RunId::new(1),
            task: Some(TaskId::new(1)),
            machine: "runner".to_owned(),
            thread: "r-1".to_owned(),
            kind: RunKind::Thread,
            asked: None,
            requested: Some(Timestamp::UNIX_EPOCH),
            started: started.then_some(Timestamp::UNIX_EPOCH),
            ended: ended.then_some(Timestamp::UNIX_EPOCH),
            outcome: None,
            last: Some("Fixed it in https://example.com/pr/3\nSTATUS: done".to_owned()),
            status_line: None,
            inferred: false,
            applied: false,
        }
    }

    #[test]
    fn what_happens_on_a_task_gives_its_state() {
        let now = Timestamp::UNIX_EPOCH;
        let mut t = task(1);
        t.status = Status::Working;
        assert_eq!(
            live_of(&t, Some(&run(true, false)), None, None, now).state,
            LiveState::Running
        );
        assert_eq!(
            live_of(&t, Some(&run(false, false)), None, None, now).state,
            LiveState::Queued
        );
        let stalled = live_of(&t, None, Some(&run(true, true)), None, now);
        assert_eq!(stalled.state, LiveState::Stalled);
        assert_eq!(stalled.last.unwrap().line.as_deref(), Some("Fixed it in"));
        let mut parent = task(2);
        parent.status = Status::Waiting;
        parent.action = Some("Approve".to_owned());
        assert_eq!(
            live_of(&t, None, None, Some(&parent), now).by,
            Some(TaskId::new(2))
        );
        t.status = Status::Todo;
        assert_eq!(live_of(&t, None, None, None, now).state, LiveState::Todo);
        t.status = Status::Done;
        assert_eq!(live_of(&t, None, None, None, now).state, LiveState::Done);
    }

    fn at(ms: i64) -> Timestamp {
        Timestamp::from_millisecond(ms).unwrap()
    }

    fn clues<'a>(lines: &'a [(Timestamp, &'a str)]) -> EndClues<'a> {
        EndClues {
            heard: None,
            agent_lines: lines,
            next: None,
            done_at: Some(at(9_000)),
            updated: Some(at(9_500)),
            last: None,
            now: at(10_000),
        }
    }

    fn stale_worker() -> Run {
        Run {
            kind: RunKind::Worker,
            started: Some(at(1_000)),
            requested: Some(at(1_000)),
            last: None,
            ..run(true, false)
        }
    }

    #[test]
    fn a_stale_workers_end_is_its_last_line_while_it_ran() {
        let lines = [
            (at(500), "an earlier run's line"),
            (at(3_000), "Drafted it"),
            (at(4_000), "Posted the draft"),
            (at(6_000), "the next run's line"),
        ];
        let end = stale_end(
            &stale_worker(),
            &EndClues {
                next: Some(at(5_000)),
                ..clues(&lines)
            },
        );
        assert_eq!(end.at, at(4_000));
        assert_eq!(end.from, EndFrom::AgentLine);
        assert_eq!(end.last.as_deref(), Some("Posted the draft"));
    }

    #[test]
    fn with_no_line_a_stale_run_ends_when_its_task_did() {
        let end = stale_end(&stale_worker(), &clues(&[]));
        assert_eq!((end.at, end.from), (at(9_000), EndFrom::DoneAt));
        assert_eq!(end.last, None);
        let open = stale_end(
            &stale_worker(),
            &EndClues {
                done_at: None,
                ..clues(&[])
            },
        );
        assert_eq!((open.at, open.from), (at(9_500), EndFrom::Updated));
        let next = stale_end(
            &stale_worker(),
            &EndClues {
                next: Some(at(2_000)),
                ..clues(&[])
            },
        );
        assert_eq!(next.at, at(2_000), "never after the next run's start");
        let before = stale_end(
            &stale_worker(),
            &EndClues {
                done_at: Some(at(10)),
                updated: Some(at(20)),
                ..clues(&[])
            },
        );
        assert_eq!((before.at, before.from), (at(1_000), EndFrom::Opened));
    }

    #[test]
    fn a_stale_threads_end_is_its_sessions_last_event() {
        let mut thread = stale_worker();
        thread.kind = RunKind::Thread;
        let lines = [(at(3_000), "not a thread's line")];
        let end = stale_end(
            &thread,
            &EndClues {
                heard: Some(at(2_000)),
                last: Some("Done it"),
                ..clues(&lines)
            },
        );
        assert_eq!((end.at, end.from), (at(2_000), EndFrom::Heard));
        assert_eq!(end.last.as_deref(), Some("Done it"));
        let later = stale_end(
            &thread,
            &EndClues {
                heard: Some(at(20_000)),
                ..clues(&[])
            },
        );
        assert_eq!(later.at, at(10_000), "never after now");
    }

    #[test]
    fn a_run_opens_its_session_when_this_server_keeps_its_transcript() {
        let thread = run(true, false);
        assert_eq!(session_of(&thread, false).as_deref(), Some("r-1"));
        assert_eq!(session_of(&thread, true).as_deref(), Some("r-1"));
        let app = Run {
            thread: "0a1b-c2d3".to_owned(),
            ..run(true, false)
        };
        assert_eq!(session_of(&app, false), None);
        let worker = stale_worker();
        assert_eq!(session_of(&worker, false).as_deref(), Some("w-1"));
        assert_eq!(
            session_of(&worker, true),
            None,
            "an imported worker's turns aren't here"
        );
    }

    #[test]
    fn a_runs_answer_loses_its_coaching_line_and_status_lines() {
        assert_eq!(
            answer_text("💬 Keep it short\n\nFixed the login.\nSTATUS: done: shipped\nMore"),
            "Fixed the login.\n\nMore"
        );
        assert_eq!(
            answer_text("Said 💬 here\nSTATUS: working"),
            "Said 💬 here\n",
            "only a first line that opens with it is coaching"
        );
        assert_eq!(answer_text(""), "");
    }

    #[test]
    fn what_a_run_was_asked_loses_the_status_instruction() {
        assert_eq!(
            asked_text("Check the build.\n\nend your reply with its STATUS line:\nSTATUS: done"),
            "Check the build."
        );
        assert_eq!(asked_text("Nothing to cut"), "Nothing to cut");
    }

    #[test]
    fn a_status_line_is_read_from_the_end() {
        let status =
            parse_status("STATUS: working: on it\nmore\nSTATUS: blocked: **no key**").unwrap();
        assert_eq!(status.kind, "blocked");
        assert_eq!(status.text, "no key");
        assert_eq!(parse_status("no status").map(|s| s.kind), None);
    }
}
