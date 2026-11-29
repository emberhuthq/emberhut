use emberhut_api::ids::{RunId, SessionId};

use super::*;

fn now() -> ZonedDateTime {
    "2026-11-28T09:00:00+00:00[UTC]".parse().unwrap()
}

fn at(minute: i64) -> Timestamp {
    Timestamp::from_second(1_795_852_800 + minute * 60).unwrap()
}

/// Turn `run` at `minute` (past 8:00 AM) by session `by` (else no one), still going when
/// `live`.
fn turn(run: i64, by: Option<&str>, minute: i64, live: bool) -> Item {
    Item::Turn(Turn {
        run: RunId::new(run),
        at: Some(at(minute)),
        when: String::new(),
        asked: None,
        said: None,
        state: None,
        live,
        session: by.map(|by| (SessionId::new(by), format!("{by} on PC"))),
        by: by.map(|by| (by.to_owned(), format!("{by} on PC"))),
        receipts: Vec::new(),
    })
}

fn event(kind: EventKind, minute: i64) -> Item {
    Item::Event(Event {
        at: at(minute),
        kind,
        text: format!("{kind:?} at {minute}"),
    })
}

fn shape(entries: &[Entry]) -> Vec<String> {
    entries
        .iter()
        .map(|entry| match entry {
            Entry::Group(group) => format!(
                "{} [{}]{}",
                group.label,
                group
                    .turns
                    .iter()
                    .map(|turn| turn.run.to_string())
                    .collect::<Vec<_>>()
                    .join(" "),
                if group.live() { " running" } else { "" }
            ),
            Entry::Turn(turn) => format!("turn {}", turn.run),
            Entry::Updates(updates) => format!("{} updates", updates.events.len()),
            Entry::Event(event) => event.text.clone(),
        })
        .collect()
}

/// The feed newest first: session b runs now (a turn that started at 8:05), a's turns between
/// updates, a file, a turn no session knows.
fn items() -> Vec<Item> {
    vec![
        event(EventKind::Note, 50),
        event(EventKind::Planned, 48),
        event(EventKind::Ticked, 47),
        turn(5, Some("a"), 40, false),
        event(EventKind::Note, 35),
        turn(4, Some("a"), 30, false),
        event(EventKind::File, 25),
        event(EventKind::Planned, 20),
        turn(3, None, 15, false),
        turn(2, Some("a"), 10, false),
        turn(1, Some("b"), 5, true),
    ]
}

#[test]
fn turns_group_by_session_where_its_newest_turn_is_and_the_running_one_comes_first() {
    let entries = entries(items(), Filter::All, |_| None);
    assert_eq!(
        shape(&entries),
        [
            "b on PC [1] running",
            "3 updates",
            "a on PC [5 4 2]",
            "Note at 35",
            "File at 25",
            "Planned at 20",
            "turn 3",
        ],
        "a lone update and a file stand alone; three in a row fold"
    );
    let Some(Entry::Group(a)) = entries.get(2) else {
        panic!("a's group")
    };
    assert_eq!(a.session, Some(SessionId::new("a")));
    assert_eq!(a.line(&now()), "3 turns · last 8:40 AM");
    let Some(Entry::Group(b)) = entries.first() else {
        panic!("b's group")
    };
    assert_eq!(b.line(&now()), "running · 1 turn · last 8:05 AM");
}

#[test]
fn the_app_may_name_a_session_better_than_the_page() {
    let entries = entries(items(), Filter::Turns, |key| {
        (key == "a").then(|| "Fix the build on Mac".to_owned())
    });
    assert_eq!(
        shape(&entries),
        [
            "b on PC [1] running",
            "Fix the build on Mac [5 4 2]",
            "turn 3"
        ],
        "Turns: the groups and nothing else"
    );
}

#[test]
fn plan_and_files_list_their_lines_unfolded() {
    let plan: Vec<Item> = items()
        .into_iter()
        .filter(|item| matches!(item, Item::Event(event) if event.kind.of_plan()))
        .collect();
    assert_eq!(
        shape(&entries(plan, Filter::Plan, |_| None)),
        ["Planned at 48", "Ticked at 47", "Planned at 20"]
    );
}

#[test]
fn folded_updates_say_how_many_and_when() {
    let entries = entries(items(), Filter::All, |_| None);
    let Some(Entry::Updates(updates)) = entries.get(1) else {
        panic!("the updates")
    };
    assert_eq!(updates.line(&now()), "3 updates · 8:47–8:50 AM");
    assert_eq!(
        updates.key(),
        format!("activity-updates-{}", at(47).as_millisecond()),
        "known by its oldest, so a new update keeps it open"
    );
    let across = Updates {
        events: vec![
            Event {
                at: "2026-11-28T13:05:00Z".parse().unwrap(),
                kind: EventKind::Note,
                text: String::new(),
            },
            Event {
                at: "2026-11-28T11:55:00Z".parse().unwrap(),
                kind: EventKind::Note,
                text: String::new(),
            },
        ],
    };
    assert_eq!(across.line(&now()), "2 updates · 11:55 AM–1:05 PM");
}

#[test]
fn a_long_activity_pages_in_its_own_structure() {
    // A long history: 600 turns over 12 sessions, between runs of updates.
    let mut items = Vec::new();
    for n in (0..600_i64).rev() {
        items.push(event(EventKind::Note, n * 3 + 2));
        items.push(event(EventKind::Planned, n * 3 + 1));
        items.push(turn(n, Some(&format!("s{}", n % 12)), n * 3, false));
    }
    items.extend((0..300).map(|_| event(EventKind::Note, 0)));
    let entries = entries(items, Filter::All, |_| None);
    let groups = entries
        .iter()
        .filter(|entry| matches!(entry, Entry::Group(_)))
        .count();
    assert_eq!(groups, 12, "one row a session");
    assert!(
        entries.len() < 30,
        "a screen or two of rows, not one a line: {}",
        entries.len()
    );
    assert_eq!(ROWS.shown(entries.len(), 0), 8);
    assert_eq!(ROWS.shown(entries.len(), 1), entries.len().min(28));
    let Some(Entry::Updates(last)) = entries.last() else {
        panic!("the oldest updates fold")
    };
    assert_eq!(UPDATES.shown(last.events.len(), 0), 10);
    assert_eq!(UPDATES.shown(last.events.len(), 100), last.events.len());
}

#[test]
fn show_more_says_how_many_come_next_and_how_many_are_left() {
    assert_eq!(
        ROWS.more_words(1000, 8).as_deref(),
        Some("Show 20 more · 992 left")
    );
    assert_eq!(TURNS.more_words(12, 3).as_deref(), Some("Show 9 more"));
    assert_eq!(TURNS.more_words(3, 3), None);
    assert_eq!(TURNS.more_words(3, TURNS.shown(3, 0)), None);
}
