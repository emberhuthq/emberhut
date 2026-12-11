//! A final step's Go ahead card on the server's own tasks, as the browser reaches them (no
//! desk given: the tasks and the guard rails): the browser finds any task by its id, the card
//! stays in front of the owner whatever else changes on the task, their go in the chat answers
//! it, and a stuck one is asked again or cleared.
#![expect(
    clippy::unwrap_used,
    reason = "test helpers: a failure here fails the test that called them"
)]

use opensecond_core::RoomId;
use opensecond_core::task::board::ProjectChange;
use opensecond_core::task::{Owner, TaskId, Who};
use opensecond_db::NewTask;
use opensecond_server::app::Dependencies;
use opensecond_server::config::AuthMode;
use opensecond_server::services::guard::go_ahead::{GateCard, GateResult};
use serde_json::json;

use crate::common::{TestApp, text};
use crate::guard_common::{db, say};

/// An app whose browser works on its own tasks: no desk given.
async fn app() -> TestApp {
    TestApp::with_dependencies(AuthMode::Enforce, |deps, _| Dependencies {
        desk: None,
        ..deps
    })
    .await
}

/// An assistant's task, made by the owner's own hand (no request: its final steps ask).
async fn task(app: &TestApp, title: &str, shape: NewTask) -> TaskId {
    let new = NewTask {
        title: title.to_owned(),
        owner: Some(Owner::Assistant),
        ..shape
    };
    app.state
        .tasks()
        .create(new, Who::Assistant)
        .await
        .unwrap()
        .id
}

fn card(question: &str) -> GateCard {
    GateCard {
        question: question.to_owned(),
        action: format!("OK: {question}"),
        brief: vec!["On the store's console".to_owned()],
    }
}

/// The final step `what` on task `id`, at the gate.
async fn step(app: &TestApp, id: TaskId, what: &str) -> GateResult {
    app.state
        .guard()
        .step_gate(
            id,
            what,
            "Console https://example.com/console",
            &card(&format!("Click \"{what}\"?")),
            &[],
        )
        .await
        .unwrap()
}

fn held(result: &GateResult, starts: &str) -> bool {
    matches!(result, GateResult::Text(t) if t.starts_with(starts))
}

/// The question of the card open on the task, if one is.
async fn open_card(app: &TestApp, id: TaskId) -> Option<String> {
    let page = app.state.tasks().detail(id).await.unwrap().unwrap();
    page.task.decision.map(|d| d.question)
}

async fn action_of(app: &TestApp, id: TaskId) -> Option<String> {
    let page = app.state.tasks().detail(id).await.unwrap().unwrap();
    page.task.action
}

#[tokio::test]
async fn browser_plan_finds_a_subtask_in_another_project_by_its_id() {
    let app = app().await;
    let project = db(&app)
        .await
        .projects()
        .set(
            None,
            ProjectChange {
                name: Some("Store".to_owned()),
                ..Default::default()
            },
            app.clock_now(),
        )
        .await
        .unwrap();
    let parent = task(&app, "the release", NewTask::default()).await;
    let sub = task(
        &app,
        "the internal track",
        NewTask {
            parent: Some(parent),
            pid: Some(project),
            ..NewTask::default()
        },
    )
    .await;
    let planned = app
        .call_tool(
            "browser_plan",
            json!({
                "job": "Roll out the build to internal testers",
                "steps": ["Create new release", "Save", "Start rollout"],
                "task_id": sub.get(),
            }),
        )
        .await;
    let said = text(&planned);
    assert!(
        said.contains("Asked the owner once for the whole job"),
        "{said}"
    );
    let question = open_card(&app, sub).await.unwrap_or_default();
    assert!(question.contains("OK the whole job?"), "{question}");

    let missing = app
        .call_tool(
            "browser_plan",
            json!({ "job": "Nothing here", "steps": ["Save"], "task_id": 999_999 }),
        )
        .await;
    assert!(
        text(&missing).starts_with("Not planned: no task 999999"),
        "{}",
        text(&missing)
    );
}

#[tokio::test]
async fn a_go_ahead_card_stays_on_top_of_a_hand_set_action_and_comes_back_when_taken_down() {
    let app = app().await;
    let id = task(&app, "the release", NewTask::default()).await;
    assert!(held(&step(&app, id, "Create new release").await, "Paused"));
    let question = "Click \"Create new release\"?".to_owned();
    assert_eq!(
        open_card(&app, id).await.as_deref(),
        Some(question.as_str())
    );

    // A "Needs you" line set by hand: the card stays, its own line on top.
    let set = app
        .call_tool(
            "task_update",
            json!({ "id": id.get(), "action": "Add the tester in the console" }),
        )
        .await;
    assert!(
        text(&set).contains("its card stays on top"),
        "{}",
        text(&set)
    );
    assert_eq!(
        open_card(&app, id).await.as_deref(),
        Some(question.as_str())
    );
    assert_eq!(
        action_of(&app, id).await.as_deref(),
        Some("OK: Click \"Create new release\"?")
    );
    let history = app.state.tasks().history_of(id).await.unwrap();
    assert!(
        history
            .iter()
            .any(|h| h.text == "Also for the owner: Add the tester in the console"),
        "the hand-set line goes under the card"
    );

    // A change that takes the card down: it's asked again.
    let moved = app
        .call_tool(
            "task_update",
            json!({ "id": id.get(), "status": "working" }),
        )
        .await;
    assert!(
        text(&moved).contains("its card was asked again"),
        "{}",
        text(&moved)
    );
    assert_eq!(
        open_card(&app, id).await.as_deref(),
        Some(question.as_str())
    );
    let still = step(&app, id, "Create new release").await;
    assert!(held(&still, "Still waiting"), "{still:?}");
    assert!(
        matches!(&still, GateResult::Text(t) if t.contains("under Needs you on")),
        "{still:?}"
    );

    // Once the owner taps Go ahead, the step goes through.
    app.advance_minutes(1);
    app.state.tasks().decide(id, "Go ahead").await.unwrap();
    assert_eq!(
        step(&app, id, "Create new release").await,
        GateResult::By("their Go ahead".to_owned())
    );
}

#[tokio::test]
async fn the_owner_s_go_in_main_answers_the_cards_of_the_job_talked_about() {
    let app = app().await;
    let release = task(&app, "the release", NewTask::default()).await;
    let testers = task(&app, "the testers", NewTask::default()).await;
    let other = task(&app, "something else", NewTask::default()).await;
    assert!(held(
        &step(&app, release, "Create new release").await,
        "Paused"
    ));
    assert!(held(&step(&app, testers, "Enter").await, "Paused"));
    assert!(held(&step(&app, other, "Delete").await, "Paused"));
    app.advance_minutes(5);
    say(
        &app,
        RoomId::MAIN,
        false,
        &format!(
            "{} and {} wait on your Go ahead in the store's console.",
            release.key(),
            testers.key()
        ),
    )
    .await;
    app.advance_minutes(1);
    // Said in the chat, as the app sends it: heard before the assistant's turn.
    app.state
        .talk()
        .talk(RoomId::MAIN, "go ahead".to_owned(), None)
        .await
        .unwrap();
    assert_eq!(
        step(&app, release, "Create new release").await,
        GateResult::By("their Go ahead".to_owned())
    );
    assert_eq!(
        step(&app, testers, "Enter").await,
        GateResult::By("their Go ahead".to_owned())
    );
    let untouched = step(&app, other, "Delete").await;
    assert!(held(&untouched, "Still waiting"), "{untouched:?}");
}

#[tokio::test]
async fn a_clear_go_in_the_task_s_project_room_answers_its_card_and_another_room_s_does_not() {
    let app = app().await;
    let store = db(&app).await;
    let room = store
        .rooms()
        .create("Release", app.clock_now())
        .await
        .unwrap()
        .id;
    let elsewhere = store
        .rooms()
        .create("Elsewhere", app.clock_now())
        .await
        .unwrap()
        .id;
    let project = store
        .projects()
        .set(
            None,
            ProjectChange {
                name: Some("Store".to_owned()),
                ..Default::default()
            },
            app.clock_now(),
        )
        .await
        .unwrap();
    assert!(
        store
            .rooms()
            .set_project(room, Some(project))
            .await
            .unwrap()
    );
    let id = task(
        &app,
        "the release",
        NewTask {
            pid: Some(project),
            ..NewTask::default()
        },
    )
    .await;
    say(&app, room, true, "start on the release").await;
    app.advance_minutes(1);
    let asked = step(&app, id, "Start rollout").await;
    assert!(held(&asked, "Paused"), "{asked:?}");
    app.advance_minutes(1);
    say(&app, elsewhere, true, "go ahead").await;
    let guard = app.state.guard();
    assert_eq!(
        guard.answer_heard(elsewhere).await.unwrap(),
        Vec::<TaskId>::new()
    );
    app.advance_minutes(1);
    say(&app, room, true, "go ahead").await;
    assert_eq!(guard.answer_heard(room).await.unwrap(), vec![id]);
    assert_eq!(
        step(&app, id, "Start rollout").await,
        GateResult::By("their Go ahead".to_owned())
    );
}

#[tokio::test]
async fn a_stuck_go_ahead_is_asked_again_or_cleared() {
    let app = app().await;
    let id = task(&app, "the release", NewTask::default()).await;
    let none = app
        .call_tool(
            "browser_gate",
            json!({ "task_id": id.get(), "do": "reraise" }),
        )
        .await;
    assert!(
        text(&none).starts_with("No Go ahead is pending"),
        "{}",
        text(&none)
    );

    assert!(held(&step(&app, id, "Save").await, "Paused"));
    // Its card taken down some other way: the next try asks afresh.
    app.state.tasks().withdraw_ask(id, None).await.unwrap();
    assert_eq!(open_card(&app, id).await, None);
    assert!(held(&step(&app, id, "Save").await, "Paused"));
    assert!(open_card(&app, id).await.is_some());

    // Asked again by hand.
    app.state.tasks().withdraw_ask(id, None).await.unwrap();
    let raised = app
        .call_tool(
            "browser_gate",
            json!({ "task_id": id.get(), "do": "reraise" }),
        )
        .await;
    assert!(
        text(&raised).starts_with("Asked the owner again for \"Save\""),
        "{}",
        text(&raised)
    );
    assert_eq!(
        open_card(&app, id).await.as_deref(),
        Some("Click \"Save\"?")
    );
    assert!(held(&step(&app, id, "Save").await, "Still waiting"));

    // Cleared: the card leaves Needs you, and the next final step asks afresh.
    let cleared = app
        .call_tool(
            "browser_gate",
            json!({ "task_id": id.get(), "do": "clear" }),
        )
        .await;
    assert!(
        text(&cleared).starts_with("Cleared the pending Go ahead on \"Save\""),
        "{}",
        text(&cleared)
    );
    assert_eq!(open_card(&app, id).await, None);
    assert!(app.state.guard().gate_wait(id).await.unwrap().is_none());
    assert!(held(&step(&app, id, "Save").await, "Paused"));
}
