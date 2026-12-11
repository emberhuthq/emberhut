//! Immediate assistant task kickoff, concurrency queueing, idle diagnostics, and `taskStart`
//! / `taskSet` integration tests.

use std::sync::{Arc, Mutex};

use opensecond_api::paths;
use opensecond_api::settings::SettingsReply;
use opensecond_api::state::State;
use opensecond_api::task_live::{IdleCode, LiveState};
use opensecond_api::tasks::{NewTaskReply, TaskStatus};
use opensecond_core::session::Session;
use opensecond_core::task::TaskId;
use opensecond_server::app::{Dependencies, WorkerSetup};
use opensecond_server::config::AuthMode;
use opensecond_server::services::agent_provider::{Heard, ProviderStore};
use opensecond_server::services::messaging::secrets::Secrets;
use opensecond_server::services::tasks::NoWorkers;
use opensecond_server::services::workers::WorkerRuntime;
use serde_json::{Value, json};

use crate::common::{Answer, Call, Scripted, TestApp};
use crate::fake_cli::{FakeCli, init, is_user};
use crate::worker_common::{until_ended, worker_app, worker_config};

fn holding_cli() -> Arc<FakeCli> {
    FakeCli::new(|_, line| {
        if is_user(line) {
            vec![init("s-hold")]
        } else {
            Vec::new()
        }
    })
}

async fn post_settings(app: &TestApp, session: &Session, body: Value) -> Answer {
    app.call(Call::post(paths::SETTINGS).token(session).json(&body))
        .await
}

#[tokio::test]
async fn task_create_kicks_off_assistant_tasks_immediately_and_diagnoses_missing_brief_and_owner_tasks()
 {
    let cli = holding_cli();
    let app = worker_app(&cli).await;
    let session = app.sign_in().await;

    let reply: SettingsReply = post_settings(
        &app,
        &session,
        json!({
            "taskCreate": "Audit billing logic",
            "owner": "assistant",
            "body": "Check invoice totals and edge cases.",
        }),
    )
    .await
    .read_as();
    let created = reply
        .state
        .issues
        .iter()
        .find(|i| i.title == "Audit billing logic")
        .expect("created assistant task");
    assert_eq!(created.status, TaskStatus::Working);
    let live = created.live.as_ref().expect("live status");
    assert_eq!(live.state, LiveState::Running);
    assert!(live.idle.is_none());
    assert!(
        app.state
            .workers()
            .is_running(TaskId::new(created.id.get()))
    );

    let no_brief_reply: SettingsReply = post_settings(
        &app,
        &session,
        json!({
            "taskCreate": "Draft announcement",
            "owner": "assistant",
        }),
    )
    .await
    .read_as();
    let no_brief = no_brief_reply
        .state
        .issues
        .iter()
        .find(|i| i.title == "Draft announcement")
        .expect("no-brief assistant task");
    assert_eq!(no_brief.status, TaskStatus::Todo);
    let no_brief_live = no_brief.live.as_ref().expect("no-brief live status");
    assert_eq!(no_brief_live.state, LiveState::Todo);
    assert_eq!(
        no_brief_live.idle.as_ref().map(|idle| &idle.code),
        Some(&IdleCode::NoBrief)
    );
    assert!(
        !app.state
            .workers()
            .is_running(TaskId::new(no_brief.id.get()))
    );

    let owner_reply: SettingsReply = post_settings(
        &app,
        &session,
        json!({
            "taskCreate": "Buy coffee filters",
            "owner": "owner",
            "body": "Paper #4 filters.",
        }),
    )
    .await
    .read_as();
    let mine = owner_reply
        .state
        .issues
        .iter()
        .find(|i| i.title == "Buy coffee filters")
        .expect("owner task");
    assert_eq!(mine.status, TaskStatus::Todo);
    assert_eq!(mine.live.as_ref().and_then(|l| l.idle.as_ref()), None);

    let default_reply: SettingsReply =
        post_settings(&app, &session, json!({ "taskCreate": "Call plumber" }))
            .await
            .read_as();
    let default_task = default_reply
        .state
        .issues
        .iter()
        .find(|i| i.title == "Call plumber")
        .expect("default owner task");
    assert_eq!(default_task.owner, "owner");
    assert_eq!(cli.launches().len(), 1);

    let stop = post_settings(&app, &session, json!({ "taskStop": created.id })).await;
    assert_eq!(stop.status, 200, "{}", stop.text);
    until_ended(&app, TaskId::new(created.id.get())).await;
}

#[tokio::test]
async fn task_create_queues_gracefully_behind_max_working_slots_and_task_start_respects_capacity() {
    let cli = holding_cli();
    let spawner = Arc::clone(&cli);
    let app = TestApp::with_dependencies(AuthMode::Enforce, move |deps, _| Dependencies {
        worker_setup: WorkerSetup {
            runtime: Some(WorkerRuntime {
                spawner,
                config: worker_config(),
            }),
            max_working: Some(1),
            ..WorkerSetup::default()
        },
        ..deps
    })
    .await;
    let session = app.sign_in().await;

    let first_reply: SettingsReply = post_settings(
        &app,
        &session,
        json!({ "taskCreate": "First capped job", "owner": "assistant", "body": "Work slot one." }),
    )
    .await
    .read_as();
    let first = first_reply
        .state
        .issues
        .iter()
        .find(|i| i.title == "First capped job")
        .unwrap();
    assert_eq!(first.status, TaskStatus::Working);
    assert_eq!(first.live.as_ref().unwrap().state, LiveState::Running);

    let second_reply: SettingsReply = post_settings(
        &app,
        &session,
        json!({ "taskCreate": "Second capped job", "owner": "assistant", "body": "Wait for a free slot." }),
    )
    .await
    .read_as();
    let second = second_reply
        .state
        .issues
        .iter()
        .find(|i| i.title == "Second capped job")
        .unwrap();
    assert_eq!(second.status, TaskStatus::Todo);
    assert_eq!(second.live.as_ref().unwrap().state, LiveState::Todo);
    assert_eq!(
        second
            .live
            .as_ref()
            .and_then(|l| l.idle.as_ref())
            .map(|i| &i.code),
        Some(&IdleCode::SlotsBusy)
    );

    let refused = post_settings(&app, &session, json!({ "taskStart": second.id })).await;
    assert_eq!(refused.status, 400, "{}", refused.text);
    assert!(
        refused.text.contains("Queued behind 1/1"),
        "{}",
        refused.text
    );

    let stopped = post_settings(&app, &session, json!({ "taskStop": first.id })).await;
    assert_eq!(stopped.status, 200, "{}", stopped.text);
    until_ended(&app, TaskId::new(first.id.get())).await;

    let started: SettingsReply = post_settings(&app, &session, json!({ "taskStart": second.id }))
        .await
        .read_as();
    let running_second = started
        .state
        .issues
        .iter()
        .find(|i| i.id == second.id)
        .unwrap();
    assert_eq!(running_second.status, TaskStatus::Working);
    assert_eq!(
        running_second.live.as_ref().unwrap().state,
        LiveState::Running
    );

    post_settings(&app, &session, json!({ "taskStop": second.id })).await;
    until_ended(&app, TaskId::new(second.id.get())).await;
}

#[tokio::test]
async fn task_create_reports_no_agent_and_provider_not_ready_diagnostics_without_dropping_task() {
    let no_agent_app = TestApp::with_dependencies(AuthMode::Enforce, |deps, _| Dependencies {
        workers: Arc::new(NoWorkers),
        worker_setup: WorkerSetup::default(),
        ..deps
    })
    .await;
    let session = no_agent_app.sign_in().await;
    let no_agent_reply: SettingsReply = post_settings(
        &no_agent_app,
        &session,
        json!({
            "taskCreate": "Run without runtime",
            "owner": "assistant",
            "body": "Analyze diagnostics.",
        }),
    )
    .await
    .read_as();
    let created = no_agent_reply
        .state
        .issues
        .iter()
        .find(|i| i.title == "Run without runtime")
        .unwrap();
    assert_eq!(created.status, TaskStatus::Todo);
    assert_eq!(
        created
            .live
            .as_ref()
            .and_then(|l| l.idle.as_ref())
            .map(|i| &i.code),
        Some(&IdleCode::NoAgent)
    );
    let start_refused =
        post_settings(&no_agent_app, &session, json!({ "taskStart": created.id })).await;
    assert_eq!(start_refused.status, 400);

    let store_slot = Arc::new(Mutex::new(None));
    let store_writer = Arc::clone(&store_slot);
    let store_reader = Arc::clone(&store_slot);
    let cli = holding_cli();
    let spawner = Arc::clone(&cli);
    let signed_out_app = TestApp::with_agent_and(
        move |db, _, dir| {
            let store = ProviderStore::new(Secrets::new(dir.join("secrets")), db.settings());
            *store_writer.lock().unwrap() = Some(store);
            Arc::new(Scripted::default())
        },
        move |deps, _| {
            let store = store_reader
                .lock()
                .unwrap()
                .clone()
                .expect("provider store");
            let mut cfg = worker_config();
            cfg.accounts.clear();
            cfg.provider = Some(store);
            Dependencies {
                worker_setup: WorkerSetup {
                    runtime: Some(WorkerRuntime {
                        spawner,
                        config: cfg,
                    }),
                    ..WorkerSetup::default()
                },
                ..deps
            }
        },
    )
    .await;
    let provider_store = store_slot.lock().unwrap().clone().unwrap();
    provider_store.hear(Heard::SignedOut).await.unwrap();

    let session = signed_out_app.sign_in().await;
    let signed_out_reply: SettingsReply = post_settings(
        &signed_out_app,
        &session,
        json!({
            "taskCreate": "Run while signed out",
            "owner": "assistant",
            "body": "Draft summary.",
        }),
    )
    .await
    .read_as();
    let task = signed_out_reply
        .state
        .issues
        .iter()
        .find(|i| i.title == "Run while signed out")
        .unwrap();
    assert_eq!(task.status, TaskStatus::Todo);
    assert_eq!(
        task.live
            .as_ref()
            .and_then(|l| l.idle.as_ref())
            .map(|i| &i.code),
        Some(&IdleCode::ProviderNotReady)
    );
    assert_eq!(cli.launches(), []);
}

#[tokio::test]
async fn task_set_adding_brief_or_switching_to_assistant_kicks_off_worker_and_task_start_validates()
{
    let cli = holding_cli();
    let app = worker_app(&cli).await;
    let session = app.sign_in().await;

    let blank_reply: SettingsReply = post_settings(
        &app,
        &session,
        json!({
            "taskCreate": "Needs brief first",
            "owner": "assistant",
        }),
    )
    .await
    .read_as();
    let blank = blank_reply
        .state
        .issues
        .iter()
        .find(|i| i.title == "Needs brief first")
        .unwrap();
    let refused_blank = post_settings(&app, &session, json!({ "taskStart": blank.id })).await;
    assert_eq!(refused_blank.status, 400);

    let added_brief: SettingsReply = post_settings(
        &app,
        &session,
        json!({ "taskSet": { "id": blank.id, "body": "Start writing tests." } }),
    )
    .await
    .read_as();
    let started_from_brief = added_brief
        .state
        .issues
        .iter()
        .find(|i| i.id == blank.id)
        .unwrap();
    assert_eq!(started_from_brief.status, TaskStatus::Working);
    assert!(app.state.workers().is_running(TaskId::new(blank.id.get())));
    post_settings(&app, &session, json!({ "taskStop": blank.id })).await;
    until_ended(&app, TaskId::new(blank.id.get())).await;

    let mine_reply: SettingsReply = post_settings(
        &app,
        &session,
        json!({
            "taskCreate": "Switch owner to assistant",
            "owner": "owner",
            "body": "Run cleanup job.",
        }),
    )
    .await
    .read_as();
    let mine = mine_reply
        .state
        .issues
        .iter()
        .find(|i| i.title == "Switch owner to assistant")
        .unwrap();
    let refused_owner = post_settings(&app, &session, json!({ "taskStart": mine.id })).await;
    assert_eq!(refused_owner.status, 400);

    let handed_off: SettingsReply = post_settings(
        &app,
        &session,
        json!({ "taskSet": { "id": mine.id, "owner": "assistant" } }),
    )
    .await
    .read_as();
    let started_from_owner = handed_off
        .state
        .issues
        .iter()
        .find(|i| i.id == mine.id)
        .unwrap();
    assert_eq!(started_from_owner.status, TaskStatus::Working);
    assert!(app.state.workers().is_running(TaskId::new(mine.id.get())));
    post_settings(&app, &session, json!({ "taskStop": mine.id })).await;
    until_ended(&app, TaskId::new(mine.id.get())).await;
}

#[tokio::test]
async fn program_post_tasks_kicks_off_worker_immediately_when_runtime_ready_and_diagnoses_when_absent()
 {
    let cli = holding_cli();
    let spawner = Arc::clone(&cli);
    let app = TestApp::with_dependencies(AuthMode::Enforce, move |deps, _| Dependencies {
        program_key: Some("program-key-for-tests".to_owned()),
        worker_setup: WorkerSetup {
            runtime: Some(WorkerRuntime {
                spawner,
                config: worker_config(),
            }),
            ..WorkerSetup::default()
        },
        ..deps
    })
    .await;
    let reply: NewTaskReply = app
        .call(
            Call::post("/api/tasks")
                .header("authorization", "Bearer program-key-for-tests")
                .json(&json!({ "title": "Program job", "body": "Process webhook batch" })),
        )
        .await
        .read_as();
    assert!(reply.ok);
    let task_id = TaskId::new(reply.id.get());
    assert!(app.state.workers().is_running(task_id));

    let session = app.sign_in().await;
    let state: State = app
        .call(Call::get("/api/state").token(&session))
        .await
        .read_as();
    let issue = state.issues.iter().find(|i| i.id == reply.id).unwrap();
    assert_eq!(issue.status, TaskStatus::Working);
    assert_eq!(issue.live.as_ref().unwrap().state, LiveState::Running);

    post_settings(&app, &session, json!({ "taskStop": reply.id })).await;
    until_ended(&app, task_id).await;

    let idle_app = TestApp::with_dependencies(AuthMode::Enforce, |deps, _| Dependencies {
        program_key: Some("program-key-for-tests".to_owned()),
        workers: Arc::new(NoWorkers),
        worker_setup: WorkerSetup::default(),
        ..deps
    })
    .await;
    let idle_reply: NewTaskReply = idle_app
        .call(
            Call::post("/api/tasks")
                .header("authorization", "Bearer program-key-for-tests")
                .json(&json!({ "title": "Program job queued", "body": "Process later" })),
        )
        .await
        .read_as();
    assert!(idle_reply.ok);
    let idle_session = idle_app.sign_in().await;
    let idle_state: State = idle_app
        .call(Call::get("/api/state").token(&idle_session))
        .await
        .read_as();
    let idle_issue = idle_state
        .issues
        .iter()
        .find(|i| i.id == idle_reply.id)
        .unwrap();
    assert_eq!(idle_issue.status, TaskStatus::Todo);
    assert_eq!(
        idle_issue
            .live
            .as_ref()
            .and_then(|l| l.idle.as_ref())
            .map(|i| &i.code),
        Some(&IdleCode::NoAgent)
    );
}
