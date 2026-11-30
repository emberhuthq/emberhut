use std::sync::Arc;

use emberhut_api::chat::ChatPage;
use emberhut_api::node::{LinkKind, RollupTrigger};
use emberhut_api::paths;
use emberhut_core::RoomId;
use emberhut_core::task::{Status, TaskChange, TaskId, Who};
use emberhut_db::Database;
use emberhut_server::app::{Dependencies, WorkerSetup};
use emberhut_server::config::AuthMode;
use emberhut_server::services::workers::WorkerRuntime;
use serde_json::json;

use crate::common::{Call, TestApp};
use crate::fake_cli::FakeCli;
use crate::support::{api_state, branch_thread, create_room};
use crate::worker_common::{until_ended, worker_config, worker_tool};

async fn worker_plans_app(cli: &Arc<FakeCli>) -> TestApp {
    let spawner = Arc::clone(cli);
    TestApp::with_dependencies(AuthMode::Enforce, move |deps, _| Dependencies {
        task_plans: true,
        worker_setup: WorkerSetup {
            runtime: Some(WorkerRuntime {
                spawner,
                config: worker_config(),
            }),
            ..WorkerSetup::default()
        },
        ..deps
    })
    .await
}

#[tokio::test]
#[expect(
    clippy::too_many_lines,
    reason = "verifies ask, blocked, plan_step, and done roll-ups with links"
)]
async fn task_lifecycle_rollups_post_parent_and_informs_messages_write_fallback_cards_and_wake_links()
 {
    let held_cli = FakeCli::new(|_, line| {
        if crate::fake_cli::is_user(line) {
            vec![crate::fake_cli::init("s-rollup")]
        } else {
            Vec::new()
        }
    });
    let app = worker_plans_app(&held_cli).await;
    let session = app.sign_in().await;
    let db = Database::connect(&app.url).await.unwrap();

    let parent_room = create_room(&app, "Parent").await;
    let waiter_room = create_room(&app, "Waiter").await;
    let informed_room = create_room(&app, "Informed").await;
    let quiet_room = create_room(&app, "Quiet").await;

    let branched = branch_thread(
        &app,
        &session,
        parent_room.id,
        "Run backend refactor",
        "Refactor storage layer",
        true,
    )
    .await;
    let task_id = TaskId::new(branched.task.get());
    let thread_id = RoomId::new(branched.room.get());
    crate::fake_cli::until(|| app.state.workers().is_running(task_id)).await;

    // Connect all 3 sideways link kinds around `thread_id`:
    // - Waiter depends_on Thread -> "link" wake event only
    // - Thread informs Informed -> visible roll-up event + thread chip AND "link" wake event
    // - Thread relates_to Quiet -> silent on roll-ups
    let nodes = app.state.nodes();
    nodes
        .set_link(
            waiter_room.id,
            thread_id,
            LinkKind::DependsOn,
            Some("Needs storage interface"),
            "person",
        )
        .await
        .unwrap();
    nodes
        .set_link(
            thread_id,
            informed_room.id,
            LinkKind::Informs,
            Some("Downstream consumers"),
            "person",
        )
        .await
        .unwrap();
    nodes
        .set_link(
            thread_id,
            quiet_room.id,
            LinkKind::RelatesTo,
            None,
            "person",
        )
        .await
        .unwrap();

    // 1. Plan step change -> plan_step roll-up.
    let plan_set = worker_tool(
        &app,
        task_id,
        "plan_set",
        json!({ "steps": [{ "title": "Migrate schema", "state": "doing" }] }),
    )
    .await;
    assert_ne!(plan_set.is_error, Some(true), "{plan_set:?}");

    // 2. Plan step blocked -> blocked roll-up + fallback card if none written yet.
    let plan_blocked = worker_tool(
        &app,
        task_id,
        "plan_step",
        json!({ "step": "1", "state": "blocked", "note": "Waiting on index lock" }),
    )
    .await;
    assert_ne!(plan_blocked.is_error, Some(true), "{plan_blocked:?}");

    let fallback_card = nodes.card(thread_id).await.unwrap().card;
    assert!(fallback_card.is_some(), "blocked triggers fallback card");

    // 3. Task ask -> ask roll-up.
    let asked = worker_tool(
        &app,
        task_id,
        "task_ask",
        json!({
            "action": "Approve index migration window",
            "question": "Can we take a 2s write lock tonight?",
            "options": ["Yes tonight", "Defer until weekend"]
        }),
    )
    .await;
    assert_ne!(asked.is_error, Some(true), "{asked:?}");

    // 4. Write explicit node card, then complete task -> done roll-up uses card summary.
    let ok_card = worker_tool(
        &app,
        task_id,
        "card_set",
        json!({ "summary": "Storage refactor shipped on main; new index live." }),
    )
    .await;
    assert_ne!(ok_card.is_error, Some(true), "{ok_card:?}");

    app.state
        .tasks()
        .update(
            task_id,
            TaskChange {
                status: Some(Status::Done),
                ..TaskChange::default()
            },
            Who::Assistant,
            None,
        )
        .await
        .unwrap();

    // Stop worker cleanly.
    let _ = app
        .call(
            Call::post(paths::SETTINGS)
                .token(&session)
                .json(&json!({ "interrupt": true, "room": thread_id.get() })),
        )
        .await;
    app.state.tasks().stop_worker(task_id).await.unwrap();
    until_ended(&app, task_id).await;

    // Parent room `/api/state` and `/api/history` hydrate roll-up messages with `thread` chip + `rollup`.
    let parent_state = api_state(&app, &session, parent_room.id).await;
    let rollups_in_state: Vec<_> = parent_state
        .chat
        .iter()
        .filter(|m| m.rollup.is_some())
        .collect();
    assert_eq!(rollups_in_state.len(), 4, "{:#?}", parent_state.chat);
    assert_eq!(
        rollups_in_state[0].rollup.as_ref().unwrap().trigger,
        RollupTrigger::PlanStep
    );
    assert_eq!(
        rollups_in_state[1].rollup.as_ref().unwrap().trigger,
        RollupTrigger::Blocked
    );
    assert_eq!(
        rollups_in_state[2].rollup.as_ref().unwrap().trigger,
        RollupTrigger::Ask
    );
    assert_eq!(
        rollups_in_state[3].rollup.as_ref().unwrap().trigger,
        RollupTrigger::Done
    );
    assert!(
        rollups_in_state[3]
            .text
            .contains("Storage refactor shipped on main")
    );
    assert_eq!(rollups_in_state[3].refs[0].room, Some(branched.room));

    let history_page: ChatPage = app
        .call(
            Call::get(paths::HISTORY)
                .query(&format!("room={}&limit=20", parent_room.id.get()))
                .token(&session),
        )
        .await
        .read_as();
    assert!(history_page.chat.iter().any(|m| {
        m.rollup
            .as_ref()
            .is_some_and(|r| r.trigger == RollupTrigger::Done)
    }));

    // Informed room received BOTH visible roll-up event messages AND `"link"` wake events.
    let informed_state = api_state(&app, &session, informed_room.id).await;
    assert!(informed_state.chat.iter().any(|m| m.event
        && m.rollup.is_some()
        && m.text.contains("Storage refactor shipped on main")));

    let parent_events = db.events().waiting(parent_room.id, 50).await.unwrap();
    assert!(parent_events.iter().any(|e| e.kind == "rollup"));

    let waiter_events = db.events().waiting(waiter_room.id, 50).await.unwrap();
    assert!(waiter_events.iter().any(|e| e.kind == "link"));
    // Waiter (`depends_on`) gets wake event ONLY, not a visible message in Waiter chat.
    let waiter_state = api_state(&app, &session, waiter_room.id).await;
    assert!(!waiter_state.chat.iter().any(|m| m.rollup.is_some()));

    let informed_events = db.events().waiting(informed_room.id, 50).await.unwrap();
    assert!(informed_events.iter().any(|e| e.kind == "link"));

    // Quiet (`relates_to`) gets neither visible roll-up nor `"link"` wake event.
    let quiet_events = db.events().waiting(quiet_room.id, 50).await.unwrap();
    assert!(
        !quiet_events
            .iter()
            .any(|e| e.kind == "link" || e.kind == "rollup")
    );
    let quiet_state = api_state(&app, &session, quiet_room.id).await;
    assert!(!quiet_state.chat.iter().any(|m| m.rollup.is_some()));
}
