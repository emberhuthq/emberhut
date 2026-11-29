//! A session read the way Claude Code reads: the agent's words first, and the tool work between
//! them folded into one calm line per group in plain words (`Read 5 files, ran the tests · 1
//! failed`), its edits as one compact card. Thinking, a turn's ordinary end, timers and tokens
//! stay out of it unless asked for. The phone has the same rules in
//! `apps/mobile/src/features/sessions/fold.ts`; both fold `apps/fixtures/session-steps.json` to
//! `apps/fixtures/session-folds.json`, so the two apps say the same words. Pure functions over
//! the steps.

use std::collections::HashMap;

use emberhut_api::ids::ToolCallId;
use emberhut_api::runner::steps::{SessionStep, StepKind, TodoStatus};
use emberhut_api::task_plan::{Plan, StepState};

use super::turns::ToolCall;

/// What a tool call is, for its group's words.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(crate) enum CallKind {
    /// A file read.
    Read,
    /// A search of the code.
    Search,
    /// A test run.
    Test,
    /// Another command.
    Run,
    /// An edit.
    Edit,
    /// A file written whole.
    Write,
    /// A web search.
    Web,
    /// A page read.
    Fetch,
    /// A helper agent.
    Agent,
    /// Anything else.
    Other,
}

/// Calls a reader never needs: the to-do list shows them, loading a tool says nothing, a
/// question has its own card.
pub(crate) const QUIET_TOOLS: [&str; 8] = [
    "TodoWrite",
    "TaskCreate",
    "TaskUpdate",
    "TaskList",
    "TaskGet",
    "TaskOutput",
    "ToolSearch",
    "AskUserQuestion",
];

/// The commands that run tests, as whole words.
const TEST_COMMANDS: [&str; 22] = [
    "npm test",
    "npm run test",
    "pnpm test",
    "pnpm run test",
    "yarn test",
    "yarn run test",
    "bun test",
    "bun run test",
    "cargo test",
    "cargo nextest",
    "pytest",
    "vitest",
    "jest",
    "go test",
    "dotnet test",
    "node --test",
    "swift test",
    "xcodebuild test",
    "gradlew test",
    "mvn test",
    "rspec",
    "phpunit",
];

/// The minus sign of a count of removed lines.
const MINUS: char = '\u{2212}';

/// Whether `c` is part of a word (a letter, a digit or `_`).
fn is_word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// Whether `text` has `phrase` as whole words.
fn has_words(text: &str, phrase: &str) -> bool {
    text.match_indices(phrase).any(|(at, _)| {
        let before = text[..at].chars().next_back().is_none_or(|c| !is_word(c));
        let after = text[at + phrase.len()..]
            .chars()
            .next()
            .is_none_or(|c| !is_word(c));
        before && after
    })
}

/// Whether a command runs tests.
#[must_use]
pub(crate) fn is_test_command(command: &str) -> bool {
    TEST_COMMANDS
        .iter()
        .any(|phrase| has_words(command, phrase))
}

/// The last part of a path, whichever separator it uses.
#[must_use]
pub(crate) fn base_name(path: Option<&str>) -> &str {
    path.unwrap_or_default()
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or_default()
}

/// What a call is.
#[must_use]
pub(crate) fn call_kind(call: &SessionStep) -> CallKind {
    match call.name.as_deref() {
        Some("Read" | "NotebookRead") => CallKind::Read,
        Some("Grep" | "Glob" | "LS") => CallKind::Search,
        Some("Bash") if is_test_command(call.summary.as_deref().unwrap_or_default()) => {
            CallKind::Test
        }
        Some("Bash") => CallKind::Run,
        Some("Edit" | "MultiEdit" | "NotebookEdit") => CallKind::Edit,
        Some("Write") => CallKind::Write,
        Some("WebSearch") => CallKind::Web,
        Some("WebFetch") => CallKind::Fetch,
        Some("Agent" | "Task") => CallKind::Agent,
        _ => CallKind::Other,
    }
}

/// An edit's changed lines counted: `+ ` added, `- ` removed.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Counts {
    /// Lines added.
    pub(crate) add: usize,
    /// Lines removed.
    pub(crate) del: usize,
}

impl Counts {
    /// `+3 −1`.
    #[must_use]
    pub(crate) fn words(self) -> String {
        format!("+{} {MINUS}{}", self.add, self.del)
    }

    /// Whether any line changed.
    #[must_use]
    pub(crate) fn any(self) -> bool {
        self.add + self.del > 0
    }
}

/// A diff's changed lines counted.
#[must_use]
pub(crate) fn diff_counts(diff: Option<&str>) -> Counts {
    let mut counts = Counts::default();
    for line in diff.unwrap_or_default().split('\n') {
        if line.starts_with("+ ") {
            counts.add += 1;
        } else if line.starts_with("- ") {
            counts.del += 1;
        }
    }
    counts
}

/// Whether a line of output says `<n> failed` (or failing) with `n` above zero, as a word.
fn says_failed(text: &str) -> bool {
    [" failed", " failing"].iter().any(|word| {
        text.match_indices(word).any(|(at, _)| {
            let after = text[at + word.len()..]
                .chars()
                .next()
                .is_none_or(|c| !is_word(c));
            let before = &text[..at];
            let digits = before
                .chars()
                .rev()
                .take_while(char::is_ascii_digit)
                .count();
            let start = before.len() - digits;
            after
                && digits > 0
                && !before[start..].starts_with('0')
                && before[..start]
                    .chars()
                    .next_back()
                    .is_none_or(|c| !is_word(c))
        })
    })
}

/// A test run whose output says something failed, though the command itself exited fine
/// (`npm test | tail`).
fn failed_output(text: &str) -> bool {
    let line_says = text.split('\n').any(|line| {
        let digit_after = |prefix: &str, first: fn(char) -> bool| {
            line.strip_prefix(prefix)
                .and_then(|rest| rest.chars().next())
                .is_some_and(first)
        };
        digit_after("not ok ", |c| c.is_ascii_digit())
            || digit_after("# fail ", |c| matches!(c, '1'..='9'))
    });
    line_says
        || says_failed(text)
        || text.contains("test result: FAILED")
        || text.contains("FAILED (failures=")
}

/// The call failed: its result says so, or a test run's output does.
#[must_use]
pub(crate) fn call_failed(call: &ToolCall<'_>) -> bool {
    if call.failed() {
        return true;
    }
    call_kind(call.call) == CallKind::Test
        && failed_output(
            call.result
                .and_then(|r| r.text.as_deref())
                .unwrap_or_default(),
        )
}

/// `one` for one, else `many` with `#` the count.
fn counted(n: usize, one: &str, many: &str) -> String {
    if n == 1 {
        one.to_owned()
    } else {
        many.replace('#', &n.to_string())
    }
}

/// The kinds in the order a reader cares about: what changed, whether the tests pass, then what
/// it looked at.
const WEIGHT: [CallKind; 10] = [
    CallKind::Edit,
    CallKind::Write,
    CallKind::Test,
    CallKind::Run,
    CallKind::Agent,
    CallKind::Read,
    CallKind::Search,
    CallKind::Web,
    CallKind::Fetch,
    CallKind::Other,
];

/// The files of `calls`, each once, in order.
fn files<'a>(calls: &[&ToolCall<'a>]) -> Vec<&'a str> {
    let mut out: Vec<&str> = Vec::new();
    for call in calls {
        let name = base_name(call.call.summary.as_deref());
        if !out.contains(&name) {
            out.push(name);
        }
    }
    out
}

/// A text with its first letter a capital.
fn capital(text: &str) -> String {
    let mut chars = text.chars();
    chars.next().map_or_else(String::new, |first| {
        first.to_uppercase().chain(chars).collect()
    })
}

/// A finished group's calls in words, past tense, the two that matter most first, the rest
/// counted: `Edited view.ts +12 −3, ran the tests`, `Edited 3 files, ran the tests and 2 more`.
#[must_use]
pub(crate) fn group_label(calls: &[ToolCall<'_>]) -> String {
    let of = |kind: CallKind| -> Vec<&ToolCall<'_>> {
        calls.iter().filter(|c| call_kind(c.call) == kind).collect()
    };
    let edits = of(CallKind::Edit);
    let changed: Vec<&ToolCall<'_>> = edits.iter().copied().chain(of(CallKind::Write)).collect();
    let mut parts: Vec<String> = Vec::new();
    for kind in WEIGHT {
        let these = of(kind);
        if these.is_empty() {
            continue;
        }
        let n = these.len();
        match kind {
            CallKind::Edit | CallKind::Write => {
                if kind == CallKind::Write && !edits.is_empty() {
                    continue; // counted with the edits
                }
                let f = files(&changed);
                if f.len() != 1 {
                    let verb = if edits.is_empty() {
                        "created"
                    } else {
                        "edited"
                    };
                    parts.push(format!("{verb} {} files", f.len()));
                } else if edits.is_empty() {
                    parts.push(format!("created {}", f[0]));
                } else {
                    let total = changed.iter().fold(Counts::default(), |had, c| {
                        let n = diff_counts(c.call.diff.as_deref());
                        Counts {
                            add: had.add + n.add,
                            del: had.del + n.del,
                        }
                    });
                    parts.push(if total.any() {
                        format!("edited {} {}", f[0], total.words())
                    } else {
                        format!("edited {}", f[0])
                    });
                }
            }
            CallKind::Test => parts.push("ran the tests".to_owned()),
            CallKind::Run => parts.push(counted(n, "ran a command", "ran # commands")),
            CallKind::Agent => parts.push(counted(n, "ran a helper agent", "ran # helper agents")),
            CallKind::Read => {
                let f = files(&these);
                parts.push(if f.len() == 1 {
                    format!("read {}", f[0])
                } else {
                    format!("read {} files", f.len())
                });
            }
            CallKind::Search => {
                parts.push(counted(n, "searched the code", "searched the code # times"));
            }
            CallKind::Web => parts.push(counted(n, "searched the web", "searched the web # times")),
            CallKind::Fetch => parts.push(counted(n, "read a page", "read # pages")),
            CallKind::Other => parts.push(counted(n, "used a tool", "used # tools")),
        }
    }
    let shown = if parts.len() > 2 {
        format!("{} and {} more", parts[..2].join(", "), parts.len() - 2)
    } else {
        parts.join(", ")
    };
    capital(&shown)
}

/// A command without its leading `cd <folder> &&` (or `;`), as `^cd\s+\S+\s*(&&|;)\s*` would
/// take it off.
fn without_cd(command: &str) -> &str {
    let Some(rest) = command.strip_prefix("cd") else {
        return command;
    };
    let folder = rest.trim_start();
    if folder.len() == rest.len() {
        return command;
    }
    let run = folder.find(char::is_whitespace).unwrap_or(folder.len());
    let mut ends: Vec<usize> = folder[..run]
        .char_indices()
        .map(|(i, c)| i + c.len_utf8())
        .collect();
    ends.reverse();
    for end in ends {
        let after = folder[end..].trim_start();
        if let Some(rest) = after.strip_prefix("&&").or_else(|| after.strip_prefix(';')) {
            return rest.trim_start();
        }
    }
    command
}

/// A call as one line of an opened group, past tense and plain: `Read store.js`, `Edited
/// view.ts +3 −1`, or the command.
#[must_use]
pub(crate) fn call_line(call: &ToolCall<'_>) -> String {
    let step = call.call;
    let summary = step.summary.as_deref().unwrap_or_default();
    match call_kind(step) {
        CallKind::Read => format!("Read {}", base_name(step.summary.as_deref())),
        CallKind::Search => format!("Searched for {summary}").trim_end().to_owned(),
        CallKind::Test | CallKind::Run => format!(
            "$ {}",
            without_cd(summary).split('\n').next().unwrap_or_default()
        ),
        CallKind::Edit => {
            let counts = diff_counts(step.diff.as_deref());
            let name = base_name(step.summary.as_deref());
            if counts.any() {
                format!("Edited {name} {}", counts.words())
            } else {
                format!("Edited {name}")
            }
        }
        CallKind::Write => format!("Created {}", base_name(step.summary.as_deref())),
        CallKind::Web => format!("Searched the web for {summary}")
            .trim_end()
            .to_owned(),
        CallKind::Fetch => format!("Read {}", step.summary.as_deref().unwrap_or("a page")),
        CallKind::Agent => format!("Helper agent: {summary}").trim_end().to_owned(),
        CallKind::Other => {
            let doing = step
                .doing
                .as_deref()
                .or(step.name.as_deref())
                .unwrap_or("Tool");
            doing
                .strip_prefix("Using ")
                .map_or_else(|| doing.to_owned(), |rest| format!("Used {rest}"))
        }
    }
}

/// What a call is doing, present tense, for the live line: `Editing view.ts`, `Running the
/// tests`.
#[must_use]
pub(crate) fn present_words(call: &SessionStep) -> String {
    let name = base_name(call.summary.as_deref());
    match call_kind(call) {
        CallKind::Read => format!("Reading {name}"),
        CallKind::Search => "Searching the code".to_owned(),
        CallKind::Test => "Running the tests".to_owned(),
        CallKind::Run => {
            let doing = call.doing.as_deref().unwrap_or_default();
            let what = doing.strip_prefix("Running: ").unwrap_or(doing).trim();
            // The runner's `doing` is Claude's own description when it gave one, else the
            // command: words read better.
            let command_like = what.contains(['|', '&', ';', '$', '<', '>']);
            if !what.is_empty() && !command_like && Some(what) != call.summary.as_deref() {
                what.to_owned()
            } else {
                "Running a command".to_owned()
            }
        }
        CallKind::Edit => format!("Editing {name}"),
        CallKind::Write => format!("Creating {name}"),
        CallKind::Web => "Searching the web".to_owned(),
        CallKind::Fetch => "Reading a page".to_owned(),
        CallKind::Agent => format!(
            "Helper agent: {}",
            call.summary.as_deref().unwrap_or("working")
        ),
        CallKind::Other => call
            .doing
            .clone()
            .unwrap_or_else(|| format!("Using {}", call.name.as_deref().unwrap_or("a tool"))),
    }
}

/// One file's edits in a group, merged into one card.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct EditCard {
    /// The file's name.
    pub(crate) file: String,
    /// Its path, as the call gave it.
    pub(crate) path: String,
    /// The changed lines, each edit's after the last (`…` between).
    pub(crate) diff: String,
    /// Its lines added and removed.
    pub(crate) counts: Counts,
    /// Written whole (a new file, or one replaced).
    pub(crate) created: bool,
    /// The first edit's call, for its own key.
    pub(crate) seq: u64,
}

/// The edits of `calls`, one card per file in the order first edited; failed edits left out.
#[must_use]
pub(crate) fn edit_cards(calls: &[ToolCall<'_>]) -> Vec<EditCard> {
    let mut cards: Vec<EditCard> = Vec::new();
    for call in calls {
        let kind = call_kind(call.call);
        let Some(diff) = call.call.diff.as_deref().filter(|d| !d.is_empty()) else {
            continue;
        };
        if !matches!(kind, CallKind::Edit | CallKind::Write) || call_failed(call) {
            continue;
        }
        let path = call.call.summary.clone().unwrap_or_default();
        let counts = diff_counts(Some(diff));
        if let Some(had) = cards.iter_mut().find(|card| card.path == path) {
            had.diff = format!("{}\n…\n{diff}", had.diff);
            had.counts.add += counts.add;
            had.counts.del += counts.del;
        } else {
            cards.push(EditCard {
                file: base_name(Some(&path)).to_owned(),
                path,
                diff: diff.to_owned(),
                counts,
                created: kind == CallKind::Write,
                seq: call.call.seq,
            });
        }
    }
    cards
}

/// A run of tool work between the agent's words.
#[derive(Debug, PartialEq)]
pub(crate) struct Group<'a> {
    /// Its first step's seq: a stable key, so opening it survives new steps.
    pub(crate) key: u64,
    /// Its calls, each with its result.
    pub(crate) calls: Vec<ToolCall<'a>>,
    /// Its thinking blocks.
    pub(crate) thoughts: Vec<&'a SessionStep>,
    /// Its calls in words (`Thought` when it only thought).
    pub(crate) label: String,
    /// How many of its calls failed.
    pub(crate) failed: usize,
    /// Its edits, one card per file.
    pub(crate) edits: Vec<EditCard>,
    /// A call in it still runs (the turn is live and its result isn't in).
    pub(crate) running: bool,
    /// The running call in the present tense.
    pub(crate) now: Option<String>,
}

impl Group<'_> {
    /// A group with nothing a reader would see: thinking alone, while thinking stays hidden.
    #[must_use]
    pub(crate) fn is_only_thought(&self) -> bool {
        self.calls.is_empty()
    }
}

/// One item of a turn, read calmly.
#[derive(Debug, PartialEq)]
pub(crate) enum CalmItem<'a> {
    /// A message to the session.
    Said(&'a SessionStep),
    /// The agent's words.
    Text(&'a SessionStep),
    /// A run of tool work.
    Group(Group<'a>),
    /// A question to the user.
    Question(&'a SessionStep),
    /// The runner's note, or a turn that was stopped or failed.
    Note(&'a SessionStep),
}

impl CalmItem<'_> {
    /// Its first step's place, as its key.
    #[cfg(test)]
    #[must_use]
    pub(crate) fn seq(&self) -> u64 {
        match self {
            Self::Said(s) | Self::Text(s) | Self::Question(s) | Self::Note(s) => s.seq,
            Self::Group(group) => group.key,
        }
    }
}

/// A group being gathered.
struct Gathering<'a> {
    key: u64,
    calls: Vec<ToolCall<'a>>,
    thoughts: Vec<&'a SessionStep>,
}

/// A turn's steps as a reader takes them: messages, the agent's words, its questions and the
/// runner's notes in order, each run of calls (and thinking) between them one group. A turn's
/// ordinary end says nothing; one that was stopped or failed stays as a note. `live`: the turn
/// runs now, so a call with no result yet is running.
#[must_use]
pub(crate) fn calm_items<'a>(steps: &[&'a SessionStep], live: bool) -> Vec<CalmItem<'a>> {
    let mut inside: HashMap<&ToolCallId, Vec<&'a SessionStep>> = HashMap::new();
    let mut results: HashMap<&ToolCallId, &'a SessionStep> = HashMap::new();
    for step in steps {
        if let Some(parent) = &step.parent {
            inside.entry(parent).or_default().push(step);
        }
        if step.kind == StepKind::Result
            && let Some(id) = &step.call
        {
            results.entry(id).or_insert(step);
        }
    }
    let mut out: Vec<CalmItem<'a>> = Vec::new();
    let mut group: Option<Gathering<'a>> = None;
    let flush = |group: &mut Option<Gathering<'a>>, out: &mut Vec<CalmItem<'a>>| {
        if let Some(g) = group.take()
            && (!g.calls.is_empty() || !g.thoughts.is_empty())
        {
            out.push(CalmItem::Group(finish(g, live)));
        }
    };
    for step in steps.iter().copied() {
        if step.parent.is_some() {
            continue;
        }
        match step.kind {
            StepKind::Tool => {
                if QUIET_TOOLS.contains(&step.name.as_deref().unwrap_or_default()) {
                    continue;
                }
                let g = group.get_or_insert_with(|| Gathering {
                    key: step.seq,
                    calls: Vec::new(),
                    thoughts: Vec::new(),
                });
                let id = step.call.as_ref();
                g.calls.push(ToolCall {
                    call: step,
                    result: id.and_then(|id| results.get(id).copied()),
                    inside: id
                        .and_then(|id| inside.get(id).cloned())
                        .unwrap_or_default(),
                });
            }
            StepKind::Thinking => {
                group
                    .get_or_insert_with(|| Gathering {
                        key: step.seq,
                        calls: Vec::new(),
                        thoughts: Vec::new(),
                    })
                    .thoughts
                    .push(step);
            }
            StepKind::Result | StepKind::Todos => {}
            StepKind::End => {
                flush(&mut group, &mut out);
                if step.outcome.as_deref().is_some_and(|o| o != "completed") {
                    out.push(CalmItem::Note(step));
                }
            }
            StepKind::User => {
                flush(&mut group, &mut out);
                out.push(CalmItem::Said(step));
            }
            StepKind::Text => {
                flush(&mut group, &mut out);
                if !step.text.as_deref().unwrap_or_default().trim().is_empty() {
                    out.push(CalmItem::Text(step));
                }
            }
            StepKind::Question => {
                flush(&mut group, &mut out);
                out.push(CalmItem::Question(step));
            }
            _ => {
                flush(&mut group, &mut out);
                out.push(CalmItem::Note(step));
            }
        }
    }
    flush(&mut group, &mut out);
    out
}

/// A gathered group, worded.
fn finish(g: Gathering<'_>, live: bool) -> Group<'_> {
    let open = live
        .then(|| g.calls.iter().rev().find(|c| c.result.is_none()))
        .flatten();
    // While it runs, its line and its edits card speak of what it finished; the call it's on is
    // the live line's.
    let done: Vec<ToolCall<'_>> = if open.is_some() {
        g.calls
            .iter()
            .filter(|c| c.result.is_some())
            .cloned()
            .collect()
    } else {
        g.calls.clone()
    };
    Group {
        key: g.key,
        label: if g.calls.is_empty() {
            "Thought".to_owned()
        } else if done.is_empty() {
            String::new()
        } else {
            group_label(&done)
        },
        failed: g.calls.iter().filter(|c| call_failed(c)).count(),
        edits: edit_cards(&done),
        running: open.is_some(),
        now: open.map(|c| present_words(c.call)),
        calls: g.calls,
        thoughts: g.thoughts,
    }
}

/// Where a checklist's item is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CheckState {
    /// Done.
    Done,
    /// Being done now.
    Doing,
    /// Not started.
    Todo,
    /// Stuck.
    Blocked,
    /// Left out.
    Skipped,
}

/// Where a session's checklist comes from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Source {
    /// Its task's plan.
    Plan,
    /// Its own newest to-do list.
    Todos,
}

/// One item of a checklist.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct CheckItem {
    /// Its id.
    pub(crate) id: String,
    /// Its words (an item in progress in its active words).
    pub(crate) title: String,
    /// Where it is.
    pub(crate) state: CheckState,
}

/// The session's checklist: the task's plan when it has one, else its own to-do list.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Checklist {
    /// Where it comes from.
    pub(crate) source: Source,
    /// Its items, in order.
    pub(crate) items: Vec<CheckItem>,
}

/// The session's newest to-do list as a checklist; none without one.
#[must_use]
pub(crate) fn todo_checklist(steps: &[SessionStep]) -> Option<Checklist> {
    let step = steps
        .iter()
        .rev()
        .find(|s| s.kind == StepKind::Todos && s.parent.is_none())?;
    if step.todos.is_empty() {
        return None;
    }
    Some(Checklist {
        source: Source::Todos,
        items: step
            .todos
            .iter()
            .enumerate()
            .map(|(i, todo)| CheckItem {
                id: todo.id.clone().unwrap_or_else(|| i.to_string()),
                title: match (&todo.status, &todo.active_form) {
                    (TodoStatus::InProgress, Some(active)) => active.clone(),
                    _ => todo.content.clone(),
                },
                state: match todo.status {
                    TodoStatus::Completed => CheckState::Done,
                    TodoStatus::InProgress => CheckState::Doing,
                    _ => CheckState::Todo,
                },
            })
            .collect(),
    })
}

/// A task's plan as a checklist (its top-level steps); none while it has no steps.
#[must_use]
pub(crate) fn plan_checklist(plan: &Plan) -> Option<Checklist> {
    let items: Vec<CheckItem> = plan
        .steps
        .iter()
        .filter(|step| step.parent.is_none())
        .map(|step| CheckItem {
            id: step.id.to_string(),
            title: step.title.clone(),
            state: match step.state {
                StepState::Done => CheckState::Done,
                StepState::Doing => CheckState::Doing,
                StepState::Blocked => CheckState::Blocked,
                StepState::Skipped => CheckState::Skipped,
                _ => CheckState::Todo,
            },
        })
        .collect();
    (!items.is_empty()).then_some(Checklist {
        source: Source::Plan,
        items,
    })
}

/// Where a checklist stands.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct ChecklistNow<'a> {
    /// Items done.
    pub(crate) done: usize,
    /// Items in all (skipped ones not counted).
    pub(crate) total: usize,
    /// The item on now, or the next one.
    pub(crate) now: Option<&'a str>,
}

/// Where `list` stands: done of total, and the step on now (or the next one).
#[must_use]
pub(crate) fn checklist_now(list: &Checklist) -> ChecklistNow<'_> {
    let shown: Vec<&CheckItem> = list
        .items
        .iter()
        .filter(|i| i.state != CheckState::Skipped)
        .collect();
    let first = |state: CheckState| shown.iter().find(|i| i.state == state);
    let now = first(CheckState::Doing)
        .or_else(|| first(CheckState::Blocked))
        .or_else(|| first(CheckState::Todo));
    ChecklistNow {
        done: shown.iter().filter(|i| i.state == CheckState::Done).count(),
        total: shown.len(),
        now: now.map(|i| i.title.as_str()),
    }
}

#[cfg(test)]
mod tests {
    use std::fmt::Write as _;

    use emberhut_api::ids::TurnId;
    use emberhut_api::runner::steps::TodoItem;

    use super::*;
    use crate::store::sessions::turns::turns;

    /// An item in a line, the way session-folds.json writes it.
    fn item_line(item: &CalmItem<'_>) -> String {
        match item {
            CalmItem::Group(g) => {
                let mut line = format!("group: {}", g.label);
                if g.failed > 0 {
                    write!(line, " · {} failed", g.failed).unwrap();
                }
                if !g.edits.is_empty() {
                    let cards: Vec<String> = g
                        .edits
                        .iter()
                        .map(|e| format!("{} {}", e.file, e.counts.words()))
                        .collect();
                    write!(line, " [{}]", cards.join(", ")).unwrap();
                }
                line
            }
            CalmItem::Said(step) => {
                format!("said by {}", step.by.as_ref().map_or("?", |by| by.as_str()))
            }
            CalmItem::Note(step) => format!(
                "note: {}",
                step.outcome
                    .as_deref()
                    .or(step.text.as_deref())
                    .unwrap_or_default()
            ),
            CalmItem::Text(_) => "text".to_owned(),
            CalmItem::Question(_) => "question".to_owned(),
        }
    }

    /// A recorded Claude Code session (two turns on a small example repo, then a question), as
    /// the runner writes it.
    fn recorded() -> Vec<SessionStep> {
        serde_json::from_str(include_str!("../../../../fixtures/session-steps.json")).unwrap()
    }

    #[test]
    fn a_recorded_session_folds_as_the_phone_folds_it() {
        let expected: serde_json::Value =
            serde_json::from_str(include_str!("../../../../fixtures/session-folds.json")).unwrap();
        let steps = recorded();
        let got: Vec<serde_json::Value> = turns(&steps)
            .iter()
            .map(|turn| {
                let items: Vec<String> = calm_items(&turn.steps, false)
                    .iter()
                    .map(item_line)
                    .collect();
                serde_json::json!({"turn": turn.id.map(TurnId::as_str), "items": items})
            })
            .collect();
        assert_eq!(serde_json::Value::Array(got), expected);
    }

    #[test]
    fn the_agents_words_stay_whole_and_in_order() {
        let steps = recorded();
        let words: Vec<u64> = turns(&steps)
            .iter()
            .flat_map(|turn| calm_items(&turn.steps, false))
            .filter(|i| matches!(i, CalmItem::Text(_)))
            .map(|i| i.seq())
            .collect();
        let all: Vec<u64> = steps
            .iter()
            .filter(|s| s.kind == StepKind::Text && s.parent.is_none())
            .map(|s| s.seq)
            .collect();
        assert_eq!(words, all);
    }

    #[test]
    fn no_quiet_tool_result_todo_or_ordinary_end_shows() {
        let steps = recorded();
        let all = turns(&steps);
        let items: Vec<CalmItem<'_>> = all
            .iter()
            .flat_map(|turn| calm_items(&turn.steps, false))
            .collect();
        for item in &items {
            assert!(!matches!(item, CalmItem::Note(_)));
            if let CalmItem::Group(g) = item {
                for call in &g.calls {
                    let name = call.call.name.as_deref().unwrap_or_default();
                    assert!(!QUIET_TOOLS.contains(&name), "{name}");
                }
            }
        }
    }

    fn s(seq: u64, kind: StepKind) -> SessionStep {
        let mut step = SessionStep::new(seq, kind);
        step.turn = Some(TurnId::from("r-a:1"));
        step
    }

    fn tool(seq: u64, name: &str, summary: &str) -> SessionStep {
        let mut step = s(seq, StepKind::Tool);
        step.name = Some(name.into());
        step.summary = Some(summary.into());
        step.call = Some(ToolCallId::from(format!("c{seq}").as_str()));
        step
    }

    fn with_diff(mut step: SessionStep, diff: &str) -> SessionStep {
        step.diff = Some(diff.into());
        step
    }

    fn result(seq: u64, of: u64, error: bool, text: &str) -> SessionStep {
        let mut step = s(seq + 1000, StepKind::Result);
        step.call = Some(ToolCallId::from(format!("c{of}").as_str()));
        step.error = Some(error);
        step.text = Some(text.into());
        step
    }

    fn calls<'a>(steps: &'a [SessionStep], results: &'a [SessionStep]) -> Vec<ToolCall<'a>> {
        steps
            .iter()
            .map(|call| ToolCall {
                call,
                result: results.iter().find(|r| r.call == call.call),
                inside: Vec::new(),
            })
            .collect()
    }

    fn label(steps: &[SessionStep]) -> String {
        group_label(&calls(steps, &[]))
    }

    #[test]
    fn a_live_turn_says_what_the_running_call_does() {
        let mut said = s(1, StepKind::User);
        said.text = Some("go".into());
        let steps = [
            said,
            tool(2, "Read", "src/a.ts"),
            result(3, 2, false, ""),
            with_diff(tool(4, "Edit", "src/view.ts"), "- a\n+ b"),
        ];
        let all: Vec<&SessionStep> = steps.iter().collect();
        let items = calm_items(&all, true);
        let CalmItem::Group(g) = &items[1] else {
            panic!("a group");
        };
        assert!(g.running);
        assert_eq!(g.now.as_deref(), Some("Editing view.ts"));
        assert_eq!(
            g.label, "Read a.ts",
            "only what it finished: the edit is the live line's"
        );
        assert_eq!(g.edits, []);
    }

    #[test]
    fn a_finished_turn_doesnt_spin_on_a_call_that_never_answered() {
        let mut end = s(2, StepKind::End);
        end.outcome = Some("interrupted".into());
        let steps = [tool(1, "Bash", "sleep 9"), end];
        let all: Vec<&SessionStep> = steps.iter().collect();
        let items = calm_items(&all, false);
        assert!(matches!(&items[0], CalmItem::Group(g) if !g.running));
        assert!(matches!(items[1], CalmItem::Note(_)));
    }

    #[test]
    fn thinking_alone_is_a_group_of_its_own() {
        let mut text = s(2, StepKind::Text);
        text.text = Some("Done.".into());
        let steps = [s(1, StepKind::Thinking), text];
        let all: Vec<&SessionStep> = steps.iter().collect();
        let items = calm_items(&all, true);
        assert!(
            matches!(&items[0], CalmItem::Group(g) if g.label == "Thought" && g.is_only_thought())
        );
    }

    #[test]
    fn a_label_counts_files_once_and_puts_what_changed_first() {
        let steps = [
            tool(1, "Grep", "render"),
            tool(2, "Read", "src/a.ts"),
            tool(3, "Read", "src/b.ts"),
            tool(4, "Read", "src/a.ts"),
            tool(5, "Bash", "git status"),
            tool(6, "Bash", "ls"),
            with_diff(tool(7, "Edit", "src/a.ts"), "- x\n+ y\n+ z"),
            with_diff(tool(8, "Edit", "src/b.ts"), "+ w"),
        ];
        assert_eq!(label(&steps), "Edited 2 files, ran 2 commands and 2 more");
        let one = [
            tool(1, "Read", "a.ts"),
            with_diff(tool(2, "Edit", "src/view.ts"), "- x\n+ y\n+ z"),
        ];
        assert_eq!(label(&one), "Edited view.ts +2 −1, read a.ts");
    }

    #[test]
    fn a_label_names_a_test_run_a_new_file_the_web_and_helpers() {
        let tests = [
            tool(1, "Bash", "cd app && pnpm test -- --run"),
            tool(2, "Write", "test/view.test.js"),
        ];
        assert_eq!(label(&tests), "Created view.test.js, ran the tests");
        let web = [
            tool(3, "WebSearch", "q"),
            tool(4, "WebFetch", "https://x"),
            tool(5, "WebFetch", "https://y"),
        ];
        assert_eq!(label(&web), "Searched the web, read 2 pages");
        let helpers = [
            tool(1, "Agent", "Explore"),
            tool(2, "Task", "Review"),
            tool(3, "mcp__x__y", ""),
        ];
        assert_eq!(label(&helpers), "Ran 2 helper agents, used a tool");
    }

    #[test]
    fn a_failure_is_an_error_or_a_test_run_that_says_so() {
        let failed = |step: SessionStep, result: SessionStep| {
            let (steps, results) = ([step], [result]);
            call_failed(&calls(&steps, &results)[0])
        };
        assert!(failed(tool(1, "Bash", "ls nope"), result(1, 1, true, "")));
        assert!(failed(
            tool(2, "Bash", "npm test 2>&1 | tail -5"),
            result(2, 2, false, "# tests 7\n# pass 6\n# fail 1")
        ));
        assert!(!failed(
            tool(3, "Bash", "npm test"),
            result(3, 3, false, "# tests 7\n# pass 7\n# fail 0")
        ));
        assert!(!failed(
            tool(4, "Bash", "grep 'not ok' log"),
            result(4, 4, false, "not ok 1 - x")
        ));
        assert!(failed(
            tool(5, "Bash", "cargo test"),
            result(5, 5, false, "12 passed; 10 failed")
        ));
        assert!(!failed(
            tool(6, "Bash", "cargo test"),
            result(6, 6, false, "0 failed; x10 failed")
        ));
        assert!(is_test_command("cd x && npm run test"));
        assert!(!is_test_command("npm testing"));
        assert!(!is_test_command("ajest"));
    }

    #[test]
    fn edit_cards_merge_a_files_edits_and_leave_out_failed_ones() {
        let steps = [
            with_diff(tool(1, "Edit", "src/a.ts"), "- x\n+ y"),
            with_diff(tool(2, "Write", "src/n.ts"), "+ 1\n+ 2"),
            with_diff(tool(3, "Edit", "src/a.ts"), "+ z"),
        ];
        let cards = edit_cards(&calls(&steps, &[]));
        let short: Vec<(&str, usize, usize, bool)> = cards
            .iter()
            .map(|c| (c.file.as_str(), c.counts.add, c.counts.del, c.created))
            .collect();
        assert_eq!(short, [("a.ts", 2, 1, false), ("n.ts", 2, 0, true)]);
        assert_eq!(cards[0].diff, "- x\n+ y\n…\n+ z");
        let failed = [with_diff(tool(1, "Edit", "a.ts"), "+ y")];
        assert_eq!(edit_cards(&calls(&failed, &[result(1, 1, true, "")])), []);
        assert_eq!(
            diff_counts(Some("- a\n+ b\n+ c\n  d\n…")),
            Counts { add: 2, del: 1 }
        );
    }

    #[test]
    fn present_words_use_the_agents_description_never_the_command() {
        let bash = |summary: &str, doing: &str| {
            let mut step = tool(1, "Bash", summary);
            step.doing = Some(doing.into());
            present_words(&step)
        };
        assert_eq!(
            bash("git log -3", "Running: Check the last commits"),
            "Check the last commits"
        );
        assert_eq!(bash("ls | head", "Running: ls | head"), "Running a command");
        assert_eq!(
            bash("cargo test -p x", "Running: cargo test -p x"),
            "Running the tests"
        );
    }

    #[test]
    fn a_call_line_is_plain() {
        let line = |step: SessionStep| call_line(&calls(&[step], &[])[0]);
        assert_eq!(line(tool(1, "Read", "src/store.js")), "Read store.js");
        assert_eq!(
            line(tool(2, "Bash", "cd /w/x && npm test\nmore")),
            "$ npm test"
        );
        assert_eq!(line(tool(3, "Bash", "cd x;ls")), "$ ls");
        assert_eq!(line(tool(4, "Bash", "cdx && ls")), "$ cdx && ls");
        assert_eq!(
            line(with_diff(tool(5, "Edit", "src/view.ts"), "- a\n+ b\n+ c")),
            "Edited view.ts +2 −1"
        );
        let mut other = tool(6, "mcp__x__y", "");
        other.doing = Some("Using mcp__x__y".into());
        assert_eq!(line(other), "Used mcp__x__y");
    }

    #[test]
    fn the_checklist_is_the_newest_todo_list_or_the_plan() {
        let todo = |content: &str, status: TodoStatus, active: Option<&str>| TodoItem {
            id: None,
            content: content.into(),
            status,
            active_form: active.map(Into::into),
        };
        let mut first = s(1, StepKind::Todos);
        first.todos = vec![todo("A", TodoStatus::Pending, None)];
        let mut second = s(2, StepKind::Todos);
        second.todos = vec![
            todo("A", TodoStatus::Completed, None),
            todo("B", TodoStatus::InProgress, Some("Doing B")),
            todo("C", TodoStatus::Pending, None),
        ];
        let list = todo_checklist(&[first, second]).unwrap();
        let short: Vec<(&str, CheckState)> = list
            .items
            .iter()
            .map(|i| (i.title.as_str(), i.state))
            .collect();
        assert_eq!(
            short,
            [
                ("A", CheckState::Done),
                ("Doing B", CheckState::Doing),
                ("C", CheckState::Todo)
            ]
        );
        assert_eq!(
            checklist_now(&list),
            ChecklistNow {
                done: 1,
                total: 3,
                now: Some("Doing B")
            }
        );
        assert_eq!(todo_checklist(&[s(1, StepKind::Text)]), None);
        let plan: Plan = serde_json::from_value(serde_json::json!({
            "summary": {"done": 1, "total": 2},
            "steps": [
                {"id": 1, "title": "One", "state": "done", "updated": "2026-11-28T06:00:00Z"},
                {"id": 2, "parent": 1, "title": "Half", "state": "done", "updated": "2026-11-28T06:00:00Z"},
                {"id": 3, "title": "Two", "state": "skipped", "updated": "2026-11-28T06:00:00Z"},
                {"id": 4, "title": "Three", "state": "todo", "updated": "2026-11-28T06:00:00Z"}
            ]
        }))
        .unwrap();
        let list = plan_checklist(&plan).unwrap();
        assert_eq!(list.source, Source::Plan);
        assert_eq!(
            checklist_now(&list),
            ChecklistNow {
                done: 1,
                total: 2,
                now: Some("Three")
            }
        );
    }
}
