//! Tasks made for runner sessions: every session works for a task, so a session started
//! without one (the person's own, or one the assistant started with no task named) gets a task
//! of its own, titled from what it was first asked.
//!
//! This module holds the rules: the title a task gets from a session's first message
//! ([`title_from`], [`session_title`]), the history lines the server writes on such tasks and
//! on a session's move to another task, and which history lines are the server's own
//! bookkeeping rather than anyone's note ([`is_bookkeeping`]), which decides whether a task
//! made for a session that moved away is empty enough to be put away; and the check that a
//! session started for a task isn't briefed for another ([`brief_names_other`]).

use super::TaskId;
use super::plan::UNPLANNED_TURN_LINE;

/// The most words a title made from a message keeps.
pub const TITLE_WORDS: usize = 6;

/// The longest a title made from a message may be, in characters.
pub const TITLE_MAX: usize = 60;

/// The history line of a task made for one of the person's own sessions.
#[must_use]
pub fn opened_from(place: &str) -> String {
    format!("{OPENED_FROM}{place}")
}

/// How [`opened_from`]'s line starts.
const OPENED_FROM: &str = "Opened from a session on the ";

/// The history line of a task made for a session the assistant started without naming one.
pub const MADE_FOR_SESSION: &str = "Made for a session started without a task";

/// The history line of a task made for a session that could not be started, and so was put
/// away at once.
#[must_use]
pub fn not_started(why: &str) -> String {
    format!("{NOT_STARTED}{why}")
}

/// How [`not_started`]'s line starts.
const NOT_STARTED: &str = "Its session could not be started: ";

/// The history line of the task a session moved to: `session` is how the session is named
/// ([`session_label`]), `from` the tasks it moved from.
#[must_use]
pub fn moved_here(session: &str, from: &[TaskId]) -> String {
    if from.is_empty() {
        format!("{SESSION}{session}{MOVED_HERE}")
    } else {
        let keys: Vec<String> = from.iter().map(|task| task.key()).collect();
        format!("{SESSION}{session}{MOVED_HERE} from {}", keys.join(", "))
    }
}

/// The history line of a task a session moved away from, to `to`.
#[must_use]
pub fn moved_to(session: &str, to: TaskId) -> String {
    format!("{SESSION}{session}{MOVED_TO}{}", to.key())
}

/// The history line of a task made for a session, put away when its session moved to `to` and
/// it had nothing of its own.
#[must_use]
pub fn merged_into(to: TaskId) -> String {
    format!("Merged into {}", to.key())
}

/// How a session is named in a history line: its id, and its title in quotes when it has one.
#[must_use]
pub fn session_label(id: &str, title: &str) -> String {
    let title = title.trim();
    if title.is_empty() {
        id.to_owned()
    } else {
        format!("{id} \"{title}\"")
    }
}

const SESSION: &str = "Session ";
const MOVED_HERE: &str = " moved here";
const MOVED_TO: &str = " moved to ";

/// Whether a history line is the server's own bookkeeping of a task made for a session (its
/// creation, the line saying why it was made, a turn that ended with no plan, a session moving
/// in or out), not a note of anyone's: a task made for a session whose history holds nothing
/// else has nothing of its own.
#[must_use]
pub fn is_bookkeeping(line: &str) -> bool {
    matches!(line, "Created" | "Created by the assistant")
        || line == MADE_FOR_SESSION
        || line == UNPLANNED_TURN_LINE
        || line.starts_with(OPENED_FROM)
        || (line.starts_with(SESSION) && (line.contains(MOVED_TO) || line.contains(MOVED_HERE)))
}

/// [`is_bookkeeping`]'s lines as SQL `LIKE` patterns (`%`: any text), for a store to leave them
/// out of a query.
#[must_use]
pub fn bookkeeping_patterns() -> Vec<String> {
    vec![
        "Created".to_owned(),
        "Created by the assistant".to_owned(),
        MADE_FOR_SESSION.to_owned(),
        UNPLANNED_TURN_LINE.to_owned(),
        format!("{OPENED_FROM}%"),
        format!("{SESSION}%{MOVED_TO}%"),
        format!("{SESSION}%{MOVED_HERE}%"),
    ]
}

/// Every key `text` names, in order, each once: a word of capitals and digits starting with
/// an ASCII uppercase letter (up to 10 chars), a dash, and digits.
fn all_keys(text: &str) -> Vec<String> {
    let mut keys: Vec<String> = Vec::new();
    let chars: Vec<char> = text.chars().collect();
    let mut at = 0;
    while at < chars.len() {
        let starts_word = at == 0 || !chars[at - 1].is_alphanumeric();
        if !(starts_word && chars[at].is_ascii_uppercase()) {
            at += 1;
            continue;
        }
        let mut end = at;
        while end < chars.len() && (chars[end].is_ascii_uppercase() || chars[end].is_ascii_digit())
        {
            end += 1;
        }
        let prefix = end - at;
        if prefix > 10 || chars.get(end) != Some(&'-') {
            at = end.max(at + 1);
            continue;
        }
        let mut digits = end + 1;
        while digits < chars.len() && chars[digits].is_ascii_digit() {
            digits += 1;
        }
        let ends_word = chars.get(digits).is_none_or(|c| !c.is_alphanumeric());
        if digits > end + 1 && ends_word {
            let key: String = chars[at..digits].iter().collect();
            if !keys.contains(&key) {
                keys.push(key);
            }
        }
        at = digits.max(at + 1);
    }
    keys
}

/// The task keys `text` names, in order, each once: keys of this server's prefix only (`T-12`,
/// not `XT-12`), read as [`super::search::key_of`] reads a key.
#[must_use]
pub fn task_keys(text: &str) -> Vec<TaskId> {
    all_keys(text)
        .into_iter()
        .filter(|key| key.starts_with(super::wire::KEY_PREFIX))
        .filter_map(|key| super::search::key_of(&key))
        .collect()
}

/// The other task a session's title or its brief's first line (the line with words that opens
/// it) names, when the session is started for `task` and neither its title nor its brief names
/// `task` (or its `parent`, for a subtask) anywhere: such a session was briefed for that other
/// task, and would show running on the wrong one. A brief that names other tasks for context
/// and its own key too is its task's; so is a subtask's brief that names its parent.
#[must_use]
pub fn brief_names_other(
    task: TaskId,
    parent: Option<TaskId>,
    title: &str,
    brief: &str,
) -> Option<TaskId> {
    let ours = |key: &TaskId| *key == task || Some(*key) == parent;
    let first = brief
        .lines()
        .find(|line| line.chars().any(char::is_alphanumeric))
        .unwrap_or_default();
    let other = task_keys(title)
        .into_iter()
        .chain(task_keys(first))
        .find(|key| !ours(key))?;
    let own = task_keys(title)
        .into_iter()
        .chain(task_keys(brief))
        .any(|key| ours(&key));
    (!own).then_some(other)
}

/// Why a session briefed for `other` isn't started for `task` ([`brief_names_other`]).
#[must_use]
pub fn wrong_task(task: TaskId, other: TaskId) -> String {
    format!(
        "The brief is for {} but task_id is {}: pass the right task_id, or name {} in the brief.",
        other.key(),
        task.get(),
        task.key()
    )
}

/// The title of a task made for a session on `place` whose first message is `message`: the
/// message's [`title_from`], else `Session on the <place>`.
#[must_use]
pub fn session_title(message: &str, place: &str) -> String {
    title_from(message).unwrap_or_else(|| format!("Session on the {place}"))
}

/// A short title made from a message: its first line with words in it, without its markdown
/// (headings, quotes, list markers, emphasis and code marks; a link reads as its text, an image
/// as its alt text, a bare address not at all), its first [`TITLE_WORDS`] words and at most
/// [`TITLE_MAX`] characters (cut between words), its first letter a capital and no trailing
/// comma, colon or full stop. `None` when no line has words.
#[must_use]
pub fn title_from(message: &str) -> Option<String> {
    let mut in_code = false;
    for line in message.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_code = !in_code;
            continue;
        }
        if in_code {
            continue;
        }
        let words = plain_words(&inline_text(strip_block_marks(trimmed)));
        if !words.is_empty() {
            return Some(shorten(&words));
        }
    }
    None
}

/// `line` without the marks markdown puts at a block's start: headings, quotes, list markers
/// and task boxes.
fn strip_block_marks(mut line: &str) -> &str {
    loop {
        let before = line;
        line = line.trim_start();
        line = line.trim_start_matches('#').trim_start_matches('>');
        for marker in ["- ", "* ", "+ "] {
            if let Some(rest) = line.strip_prefix(marker) {
                line = rest;
            }
        }
        for task_box in ["[ ] ", "[x] ", "[X] "] {
            if let Some(rest) = line.strip_prefix(task_box) {
                line = rest;
            }
        }
        let digits = line.bytes().take_while(u8::is_ascii_digit).count();
        if digits > 0
            && let Some(rest) = line[digits..]
                .strip_prefix(". ")
                .or_else(|| line[digits..].strip_prefix(") "))
        {
            line = rest;
        }
        if line == before {
            return line;
        }
    }
}

/// `line` with its links read as their text, its images as their alt text and its autolinks
/// (`<https://…>`) dropped.
fn inline_text(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut rest = line;
    while let Some(at) = rest.find(['[', '<']) {
        let (before, from) = rest.split_at(at);
        let (mark, after) = from.split_at(1);
        if mark == "<" {
            out.push_str(before);
            match after.split_once('>') {
                Some((inside, tail)) if is_address(inside) => rest = tail,
                _ => {
                    out.push('<');
                    rest = after;
                }
            }
            continue;
        }
        // `[text](target)`; an image's `!` before it goes too.
        let parts = after
            .split_once("](")
            .and_then(|(text, target)| Some((text, target.split_once(')')?.1)));
        if let Some((text, tail)) = parts {
            out.push_str(before.strip_suffix('!').unwrap_or(before));
            out.push_str(text);
            rest = tail;
        } else {
            out.push_str(before);
            out.push('[');
            rest = after;
        }
    }
    out.push_str(rest);
    out
}

/// Whether `text` is a web or mail address.
fn is_address(text: &str) -> bool {
    ["http://", "https://", "mailto:", "www."]
        .iter()
        .any(|start| text.starts_with(start))
}

/// The words of `text`, each without the emphasis and code marks around it, bare addresses
/// left out.
fn plain_words(text: &str) -> Vec<String> {
    text.split_whitespace()
        .filter(|word| !is_address(word.trim_start_matches(['(', '*', '_', '`'])))
        .map(|word| {
            word.trim_matches(|c| matches!(c, '*' | '_' | '`' | '~'))
                .replace("**", "")
                .replace('`', "")
        })
        .filter(|word| word.chars().any(char::is_alphanumeric))
        .collect()
}

/// `words` as a title: the first [`TITLE_WORDS`], cut between words to [`TITLE_MAX`]
/// characters (a first word longer than that, to its first [`TITLE_MAX`] characters), its
/// first letter a capital, a trailing comma, colon, semicolon, dash or full stop dropped.
fn shorten(words: &[String]) -> String {
    let mut title = String::new();
    for word in words.iter().take(TITLE_WORDS) {
        let length = title.chars().count() + usize::from(!title.is_empty()) + word.chars().count();
        if length > TITLE_MAX {
            if title.is_empty() {
                title = word.chars().take(TITLE_MAX).collect();
            }
            break;
        }
        if !title.is_empty() {
            title.push(' ');
        }
        title.push_str(word);
    }
    let title = title.trim_end_matches(['.', ',', ':', ';', '-', '–', '—']);
    let mut chars = title.chars();
    chars.next().map_or_else(String::new, |first| {
        first.to_uppercase().chain(chars).collect()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_bookkeeping_patterns_are_the_bookkeeping_lines() {
        for pattern in bookkeeping_patterns() {
            assert!(
                !pattern.contains('_'),
                "no single-character wildcard: {pattern}"
            );
            assert!(is_bookkeeping(&pattern.replace('%', "x")), "{pattern}");
        }
        assert!(is_bookkeeping(&opened_from("Mac")));
    }

    #[test]
    fn a_session_briefed_for_another_task_is_told_apart_from_one_that_mentions_others() {
        let own = TaskId::new(13);
        assert_eq!(
            brief_names_other(
                own,
                None,
                "T-12: the parser",
                "Make the parser read raw strings."
            ),
            Some(TaskId::new(12)),
            "its title names another task"
        );
        assert_eq!(
            brief_names_other(
                own,
                None,
                "The parser",
                "\n## T-12 the parser\nMake it read raw strings."
            ),
            Some(TaskId::new(12)),
            "its brief's first line does"
        );
        assert_eq!(
            brief_names_other(
                own,
                None,
                "T-12 follow-up",
                "For T-13: the lexer, as T-12 left it."
            ),
            None,
            "it names its own key too"
        );
        assert_eq!(
            brief_names_other(
                own,
                None,
                "The lexer",
                "Fix the lexer.\nT-12 changed it last week."
            ),
            None,
            "another task named only past the first line is context"
        );
        assert_eq!(
            brief_names_other(own, None, "XT-12 and ZT-4", "Fix T-13's lexer."),
            None,
            "only this server's keys count"
        );
        assert_eq!(brief_names_other(own, None, "The lexer", "Fix it."), None);
        assert_eq!(
            brief_names_other(own, None, "T-39 releases: the notes", "Write them."),
            Some(TaskId::new(39))
        );
        assert_eq!(
            brief_names_other(
                TaskId::new(39),
                None,
                "T-39 releases: the notes",
                "T-31: after the merge queue (T-35 too), write them."
            ),
            None,
            "its own key in the title"
        );
        assert_eq!(
            brief_names_other(
                TaskId::new(31),
                None,
                "Phone branch",
                "T-31: the phone's session view.\nAfter T-39's release."
            ),
            None,
            "its own key first"
        );
        assert_eq!(
            brief_names_other(
                own,
                Some(TaskId::new(12)),
                "T-12 phone: the session view",
                "T-12: the phone half."
            ),
            None,
            "a subtask briefed with its parent's key"
        );
        assert_eq!(
            brief_names_other(
                own,
                Some(TaskId::new(12)),
                "T-14: the desktop half",
                "Do it."
            ),
            Some(TaskId::new(14)),
            "a sibling's key is another task"
        );
        assert_eq!(
            wrong_task(own, TaskId::new(12)),
            "The brief is for T-12 but task_id is 13: pass the right task_id, or name T-13 in \
             the brief."
        );
        assert_eq!(
            all_keys("A1-2 B-3 C-4 D-5 B-3 COVID-19x ABCDEFGHIJK-1 -12 X-"),
            ["A1-2", "B-3", "C-4", "D-5"]
        );
    }

    #[test]
    fn a_title_is_the_first_line_s_first_words() {
        assert_eq!(
            title_from("fix the lexer so it reads raw strings and byte strings\nthen the parser")
                .as_deref(),
            Some("Fix the lexer so it reads")
        );
        assert_eq!(title_from("\n\n  Ship it.  \n").as_deref(), Some("Ship it"));
        assert_eq!(
            title_from("Why does CI fail?").as_deref(),
            Some("Why does CI fail?")
        );
    }

    #[test]
    fn a_title_has_no_markdown() {
        assert_eq!(
            title_from("## **Port** the `runner` to [Rust](https://example.com/rust)").as_deref(),
            Some("Port the runner to Rust")
        );
        assert_eq!(
            title_from("- [ ] look at <https://example.com/x> and ![the logo](logo.png)")
                .as_deref(),
            Some("Look at and the logo")
        );
        assert_eq!(
            title_from("> 1. _read_ https://example.com/a first").as_deref(),
            Some("Read first")
        );
        assert_eq!(
            title_from("```rust\nfn main() {}\n```\nWhy won't this build?").as_deref(),
            Some("Why won't this build?")
        );
        assert_eq!(
            title_from("Keep snake_case and a < b").as_deref(),
            Some("Keep snake_case and a b")
        );
    }

    #[test]
    fn a_title_is_cut_between_words_to_its_length() {
        let long = "Rename internationalization-configuration-loader module everywhere in it";
        let title = title_from(long).unwrap();
        assert!(title.chars().count() <= TITLE_MAX, "{title}");
        assert_eq!(
            title,
            "Rename internationalization-configuration-loader module"
        );
        let one = "a".repeat(90);
        assert_eq!(title_from(&one).unwrap().chars().count(), TITLE_MAX);
        assert_eq!(
            title_from("Überprüfe die Größe: jetzt, bitte, sofort, gleich").as_deref(),
            Some("Überprüfe die Größe: jetzt, bitte, sofort")
        );
    }

    #[test]
    fn a_message_with_no_words_falls_back_to_its_place() {
        for empty in [
            "",
            "   \n\t",
            "```\ncode only\n```",
            "https://example.com/a",
            "- **",
        ] {
            assert_eq!(title_from(empty), None, "{empty:?}");
        }
        assert_eq!(session_title("", "Mac"), "Session on the Mac");
        assert_eq!(session_title("tidy up", "Mac"), "Tidy up");
    }

    #[test]
    fn the_server_s_own_lines_are_told_from_notes() {
        let from = [TaskId::new(3)];
        let label = session_label("r-1a", "The lexer");
        assert_eq!(label, "r-1a \"The lexer\"");
        assert_eq!(session_label("r-1a", " "), "r-1a");
        assert_eq!(
            moved_here(&label, &from),
            "Session r-1a \"The lexer\" moved here from T-3"
        );
        assert_eq!(moved_here("r-1a", &[]), "Session r-1a moved here");
        assert_eq!(
            moved_to("r-1a", TaskId::new(5)),
            "Session r-1a moved to T-5"
        );
        assert_eq!(merged_into(TaskId::new(5)), "Merged into T-5");
        for line in [
            "Created".to_owned(),
            "Created by the assistant".to_owned(),
            opened_from("Mac"),
            MADE_FOR_SESSION.to_owned(),
            UNPLANNED_TURN_LINE.to_owned(),
            moved_here(&label, &from),
            moved_to(&label, TaskId::new(5)),
        ] {
            assert!(is_bookkeeping(&line), "{line}");
        }
        for line in [
            "Looked at it: the lexer is fine",
            "Plan set: 3 steps",
            "Session notes",
        ] {
            assert!(!is_bookkeeping(line), "{line}");
        }
        assert_eq!(
            not_started("offline"),
            "Its session could not be started: offline"
        );
    }
}
