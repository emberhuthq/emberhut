//! The activity of a task with a long history, grouped so it reads in a screen: one row a
//! session (`Fix the build on PC · 12 turns · last 6:37 AM`) that opens to its turns, the
//! running one first; what belongs to no session (the plan's lines, the history's notes, the
//! files) stays in time order between and after them, and a run of one-line updates folds into
//! one row (`12 updates · 6:28–6:34 AM`) that opens to them. The Plan and Files filters list
//! their lines unfolded. Each list shows a page at a time, with Show more for the next.

use emberhut_api::ids::SessionId;
use jiff::{Timestamp, ZonedDateTime};

use super::activity::{Event, EventKind, Filter, Item, Turn, time_label};

/// A session's turns (else an older thread's), as one row.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Group {
    /// What it is known by: its session's id, else its thread's.
    pub(crate) key: String,
    /// Its session, whose transcript Open shows; none for a thread the server keeps none of.
    pub(crate) session: Option<SessionId>,
    /// Its name: `<title> on <machine>`.
    pub(crate) label: String,
    /// Its turns, newest first.
    pub(crate) turns: Vec<Turn>,
}

impl Group {
    /// Whether one of its turns runs now.
    #[must_use]
    pub(crate) fn live(&self) -> bool {
        self.turns.iter().any(|turn| turn.live)
    }

    /// When its newest turn started.
    #[must_use]
    pub(crate) fn last(&self) -> Option<Timestamp> {
        self.turns.iter().filter_map(|turn| turn.at).max()
    }

    /// Its line beside its name: `running · 12 turns · last 6:37 AM`.
    #[must_use]
    pub(crate) fn line(&self, now: &ZonedDateTime) -> String {
        let turns = match self.turns.len() {
            1 => "1 turn".to_owned(),
            n => format!("{n} turns"),
        };
        let mut parts = Vec::new();
        if self.live() {
            parts.push("running".to_owned());
        }
        parts.push(turns);
        if let Some(last) = self.last() {
            parts.push(format!("last {}", time_label(last, now)));
        }
        parts.join(" · ")
    }
}

/// One-line updates in a row, folded into one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Updates {
    /// The updates, newest first.
    pub(crate) events: Vec<Event>,
}

impl Updates {
    /// What it is known by while the activity grows: its oldest update's time.
    #[must_use]
    pub(crate) fn key(&self) -> String {
        let oldest = self
            .events
            .last()
            .map_or(0, |event| event.at.as_millisecond());
        format!("activity-updates-{oldest}")
    }

    /// Its line: `12 updates · 6:28–6:34 AM`, the times as the feed writes them.
    #[must_use]
    pub(crate) fn line(&self, now: &ZonedDateTime) -> String {
        let count = format!("{} updates", self.events.len());
        let (Some(newest), Some(oldest)) = (self.events.first(), self.events.last()) else {
            return count;
        };
        let (from, to) = (time_label(oldest.at, now), time_label(newest.at, now));
        let span = if from == to {
            from
        } else {
            // `6:28–6:34 AM`: the half of the day once when both share it.
            let shared = [" AM", " PM"]
                .into_iter()
                .find(|half| from.ends_with(half) && to.ends_with(half));
            let from = shared.map_or(from.as_str(), |half| &from[..from.len() - half.len()]);
            format!("{from}–{to}")
        };
        format!("{count} · {span}")
    }
}

/// A row of the grouped activity.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Entry {
    /// A session's turns.
    Group(Group),
    /// A turn known by no session or thread (one an older server left in the history).
    Turn(Turn),
    /// One-line updates in a row.
    Updates(Updates),
    /// Something that happened on its own: a file made, a lone update.
    Event(Event),
}

/// The feed's `items` (newest first) as the page lists them under `filter`. Under All and Turns
/// each session's turns are one group where its newest turn is, the running ones first, and
/// two or more one-line updates in a row fold; `name` names a session or thread by its key when
/// the app knows it better than the page does. Under Plan and Files each line stands alone.
#[must_use]
pub(crate) fn entries(
    items: Vec<Item>,
    filter: Filter,
    name: impl Fn(&str) -> Option<String>,
) -> Vec<Entry> {
    if !matches!(filter, Filter::All | Filter::Turns) {
        return items
            .into_iter()
            .map(|item| match item {
                Item::Turn(turn) => Entry::Turn(turn),
                Item::Event(event) => Entry::Event(event),
            })
            .collect();
    }
    let mut rows: Vec<Entry> = Vec::new();
    let mut at: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    for item in items {
        let turn = match item {
            Item::Turn(turn) => turn,
            Item::Event(event) => {
                // Turns lists the turns alone.
                if filter == Filter::All {
                    rows.push(Entry::Event(event));
                }
                continue;
            }
        };
        let Some((key, label)) = turn.by.clone() else {
            rows.push(Entry::Turn(turn));
            continue;
        };
        if let Some(Entry::Group(group)) = at.get(&key).copied().and_then(|i| rows.get_mut(i)) {
            group.turns.push(turn);
            continue;
        }
        at.insert(key.clone(), rows.len());
        rows.push(Entry::Group(Group {
            label: name(&key).unwrap_or(label),
            session: turn.session.as_ref().map(|(id, _)| id.clone()),
            key,
            turns: vec![turn],
        }));
    }
    // The running ones first, each keeping its place among them.
    let (running, rest): (Vec<Entry>, Vec<Entry>) = rows
        .into_iter()
        .partition(|row| matches!(row, Entry::Group(group) if group.live()));
    fold(running.into_iter().chain(rest))
}

/// Folds two or more one-line updates in a row into one; a file made stays on its own.
fn fold(rows: impl Iterator<Item = Entry>) -> Vec<Entry> {
    let mut folded = Vec::new();
    let mut run: Vec<Event> = Vec::new();
    let flush = |run: &mut Vec<Event>, folded: &mut Vec<Entry>| match run.len() {
        0 => {}
        1 => folded.extend(run.drain(..).map(Entry::Event)),
        _ => folded.push(Entry::Updates(Updates {
            events: std::mem::take(run),
        })),
    };
    for row in rows {
        match row {
            Entry::Event(event) if event.kind != EventKind::File => run.push(event),
            other => {
                flush(&mut run, &mut folded);
                folded.push(other);
            }
        }
    }
    flush(&mut run, &mut folded);
    folded
}

/// How a list pages: how many show at first, and how many more each Show more adds.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Paging {
    /// Shown at first.
    pub(crate) first: usize,
    /// Added by each Show more.
    pub(crate) step: usize,
}

/// The activity's rows.
pub(crate) const ROWS: Paging = Paging { first: 8, step: 20 };

/// A session's turns, opened.
pub(crate) const TURNS: Paging = Paging { first: 5, step: 20 };

/// Folded updates, opened.
pub(crate) const UPDATES: Paging = Paging {
    first: 10,
    step: 40,
};

impl Paging {
    /// How many of `total` show after `more` presses of Show more.
    #[must_use]
    pub(crate) fn shown(self, total: usize, more: usize) -> usize {
        self.first
            .saturating_add(self.step.saturating_mul(more))
            .min(total)
    }

    /// Show more's words, while some of `total` are hidden after `shown`: `Show 20 more · 143
    /// left`, `Show 7 more` for the last of them; none when all show.
    #[must_use]
    pub(crate) fn more_words(self, total: usize, shown: usize) -> Option<String> {
        let left = total.checked_sub(shown).filter(|left| *left > 0)?;
        let next = left.min(self.step);
        Some(if next < left {
            format!("Show {next} more · {left} left")
        } else {
            format!("Show {next} more")
        })
    }
}

#[cfg(test)]
#[path = "activity_groups_tests.rs"]
mod tests;
