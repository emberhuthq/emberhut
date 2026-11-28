use serde_json::{Value, json};

use super::*;
use crate::fixtures::{issue, task_page};

fn now() -> ZonedDateTime {
    "2026-11-28T12:00:00+02:00[+02:00]".parse().unwrap()
}

fn run(value: Value) -> Value {
    let mut base = json!({"id": 1, "kind": "worker", "machine": "worker", "thread": "worker-1-1",
        "title": null, "asked": null, "answer": null, "status": null, "requested": null,
        "started": null, "ended": null, "outcome": null});
    if let (Some(base), Value::Object(extra)) = (base.as_object_mut(), value) {
        base.extend(extra);
    }
    base
}

fn stalled() -> Issue {
    issue(
        1,
        "working",
        json!({"owner": "assistant", "live": {"state": "stalled", "alarm": false}}),
    )
}

/// The case the list is for: a task whose work was a worker's, one finished and one imported
/// run the server closed, with nothing behind it now.
fn imported_page() -> TaskPage {
    task_page(
        1,
        json!({"status": "working", "runs": [
            run(json!({"id": 31, "asked": "Name the report", "answer": "Named it.",
                "started": "2026-11-27T09:00:00Z", "ended": "2026-11-27T09:20:00Z",
                "outcome": "completed", "account": "Example account", "live": false,
                "session": "w-1", "imported": false})),
            run(json!({"id": 30, "asked": "Make episode 1", "answer": "My advice: post it.",
                "started": "2026-11-26T08:00:00Z", "ended": "2026-11-26T10:00:00Z",
                "outcome": "lost", "account": null, "live": false, "session": null,
                "imported": true})),
        ]}),
    )
}

#[test]
fn every_past_run_is_listed_with_its_state_account_and_times() {
    let rows = rows(&stalled(), Some(&imported_page()), &now());
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].phase, Phase::Finished);
    assert_eq!(rows[0].who, format!("{APP_NAME}'s worker"));
    assert_eq!(
        rows[0].line,
        "Finished · Example account · Fri 11:00 AM → 11:20 AM · 20m"
    );
    assert_eq!(rows[0].opens, Opens::Session(SessionId::new("w-1")));
    assert!(!rows[0].movable, "a worker's session stays on its task");
    assert_eq!(rows[1].phase, Phase::Lost);
    assert_eq!(
        rows[1].opens,
        Opens::Sheet,
        "no transcript of an import here"
    );
    assert!(rows[1].line.ends_with("· imported"));
    assert_eq!(
        heading_note(&rows, imported_page().runs.as_deref().unwrap(), &now()).as_deref(),
        Some("2 · last finished yesterday")
    );
}

#[test]
fn a_run_says_how_it_ended() {
    let task = stalled();
    let phase_of = |value: Value| phase(&serde_json::from_value(run(value)).unwrap(), &task);
    assert_eq!(phase_of(json!({"live": true})), Phase::Running);
    assert_eq!(
        phase_of(json!({"ended": "2026-11-27T09:00:00Z", "outcome": "stopped"})),
        Phase::Stopped
    );
    assert_eq!(
        phase_of(json!({"ended": "2026-11-27T09:00:00Z", "outcome": "failed"})),
        Phase::Failed
    );
    assert_eq!(
        phase_of(json!({"ended": "2026-11-27T09:00:00Z"})),
        Phase::Finished
    );
    assert_eq!(
        phase_of(json!({"started": "2026-11-26T08:00:00Z"})),
        Phase::Lost,
        "over, its end never heard"
    );
    let open: Run =
        serde_json::from_value(run(json!({"started": "2026-11-26T08:00:00Z"}))).unwrap();
    assert_eq!(
        times(&open, Phase::Lost, &now()),
        "Started Thu 10:00 AM · no end heard",
        "no `so far` for a run that isn't running"
    );
}

#[test]
fn an_older_servers_open_run_still_reads_as_running() {
    let task = issue(
        1,
        "working",
        json!({"live": {"state": "running", "alarm": false, "run": {"machine": "runner",
            "thread": "r-1", "title": null, "worker": false, "requested": null,
            "started": "2026-11-28T09:00:00Z"}}}),
    );
    let open: Run = serde_json::from_value(run(json!({"kind": "thread", "thread": "r-1",
        "started": "2026-11-28T09:00:00Z"})))
    .unwrap();
    assert_eq!(phase(&open, &task), Phase::Running);
}

#[test]
fn a_run_with_no_transcript_opens_its_sheet() {
    let page = imported_page();
    let runs = page.runs.as_deref().unwrap();
    let (title, text) = sheet(&runs[1], &stalled(), &page, &now());
    assert_eq!(title, format!("{APP_NAME}'s worker · Lost"));
    assert!(
        text.starts_with("**Lost** · Thu 10:00 AM → 12:00 PM · 2h"),
        "{text}"
    );
    assert!(text.contains("How it ended: lost"));
    assert!(text.contains("**Asked**\n\nMake episode 1"));
    assert!(text.contains("**Answer**\n\nMy advice: post it."));
    assert!(text.contains("from an import"));
}

#[test]
fn a_live_worker_run_is_the_session_at_work() {
    let task = issue(
        1,
        "working",
        json!({"live": {"state": "running", "alarm": false, "run": {"machine": "worker",
            "thread": "worker-1-2", "title": null, "worker": true, "requested": null,
            "started": "2026-11-28T09:55:00Z", "session": "w-1"}}}),
    );
    let (session, started) = worker_at_work(&task, None).unwrap();
    assert_eq!(session.as_str(), "w-1");
    assert!(started.is_some());
    let page = task_page(
        1,
        json!({"runs": [run(json!({"live": true, "session": "w-1",
            "started": "2026-11-28T09:55:00Z"}))]}),
    );
    assert_eq!(
        worker_at_work(&stalled(), Some(&page)).map(|(s, _)| s.as_str().to_owned()),
        Some("w-1".to_owned())
    );
    assert_eq!(worker_at_work(&stalled(), Some(&imported_page())), None);
}

#[test]
fn an_open_task_with_nothing_behind_it_has_no_one_on_it() {
    assert!(no_one_on_it(&stalled()));
    let done = issue(
        1,
        "done",
        json!({"live": {"state": "stalled", "alarm": false}}),
    );
    assert!(!no_one_on_it(&done));
    let running = issue(
        1,
        "working",
        json!({"live": {"state": "running", "alarm": false}}),
    );
    assert!(!no_one_on_it(&running));
}
