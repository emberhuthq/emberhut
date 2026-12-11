//! Integration test verifying `event: task_live` frames over `GET /api/live` across worker start,
//! live activity step, plan update, and worker stop.
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::expect_used,
    reason = "SSE stream test helpers unwrap frames and panic immediately on timeout or missing event"
)]

use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use http_body_util::BodyExt as _;
use opensecond_api::settings::SettingsReply;
use opensecond_api::task_live::{LiveState, TASK_LIVE_EVENT, TaskLiveEvent};
use opensecond_api::tasks::TaskStatus;
use opensecond_core::task::plan::{NewStep, StepState};
use opensecond_core::task::{TaskId, Who};
use opensecond_server::app::{Dependencies, WorkerSetup};
use opensecond_server::config::AuthMode;
use opensecond_server::services::workers::WorkerRuntime;
use serde_json::json;

use crate::common::{Call, TestApp};
use crate::fake_cli::{FakeCli, init, is_user, step};
use crate::worker_common::{until_ended, worker_config};

struct Events {
    body: Body,
    buffer: String,
}

impl Events {
    async fn next_named(&mut self) -> (Option<String>, String) {
        loop {
            if let Some(end) = self.buffer.find("\n\n") {
                let block: String = self.buffer.drain(..end + 2).collect();
                let mut event_name = None;
                let mut data = Vec::new();
                for line in block.lines() {
                    if let Some(name) = line.strip_prefix("event: ") {
                        event_name = Some(name.to_owned());
                    } else if let Some(d) = line.strip_prefix("data: ") {
                        data.push(d);
                    }
                }
                if data.is_empty() {
                    continue;
                }
                return (event_name, data.join("\n"));
            }
            let frame = tokio::time::timeout(Duration::from_secs(5), self.body.frame())
                .await
                .expect("an event within 5 s")
                .expect("the stream is open")
                .expect("a frame");
            if let Ok(chunk) = frame.into_data() {
                self.buffer.push_str(std::str::from_utf8(&chunk).unwrap());
            }
        }
    }
}

async fn open(app: &TestApp, call: Call) -> Events {
    let response = app.send(call.request()).await;
    assert_eq!(response.status(), 200);
    Events {
        body: response.into_body(),
        buffer: String::new(),
    }
}

async fn next_task_live(events: &mut Events, task_id: i64) -> TaskLiveEvent {
    for _ in 0..32 {
        let (name, data) = events.next_named().await;
        if name.as_deref() != Some(TASK_LIVE_EVENT) {
            continue;
        }
        let parsed: TaskLiveEvent = serde_json::from_str(&data).expect("valid TaskLiveEvent json");
        if parsed.task_id.get() == task_id {
            return parsed;
        }
    }
    panic!("did not receive {TASK_LIVE_EVENT} event for task {task_id}");
}

async fn wait_task_live(
    events: &mut Events,
    task_id: i64,
    label: &str,
    pred: impl Fn(&TaskLiveEvent) -> bool,
) -> TaskLiveEvent {
    for _ in 0..8 {
        let ev = next_task_live(events, task_id).await;
        if pred(&ev) {
            return ev;
        }
    }
    panic!("did not observe {label} event for task {task_id}");
}

#[tokio::test]
async fn live_stream_emits_task_live_events_for_worker_start_activity_plan_and_stop() {
    let cli = FakeCli::new(|_, line| {
        if is_user(line) {
            vec![init("s-live"), step("Inspecting files", "Bash")]
        } else {
            Vec::new()
        }
    });
    let spawner = Arc::clone(&cli);
    let app = TestApp::with_dependencies(AuthMode::Enforce, move |deps, _| Dependencies {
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
    .await;
    let session = app.sign_in().await;
    let mut events = open(&app, Call::get("/api/live").token(&session)).await;
    let _ = events.next_named().await;

    let reply: SettingsReply = app
        .call(Call::post("/api/settings").token(&session).json(&json!({
            "taskCreate": "Stream live task",
            "owner": "assistant",
            "body": "Inspect repository state.",
        })))
        .await
        .read_as();
    let created = reply
        .state
        .issues
        .iter()
        .find(|i| i.title == "Stream live task")
        .unwrap();

    wait_task_live(&mut events, created.id.get(), "running with doing", |ev| {
        ev.state == LiveState::Running
            && ev.status == TaskStatus::Working
            && ev.doing.as_deref().is_some_and(|d| !d.is_empty())
    })
    .await;

    let task_id = TaskId::new(created.id.get());
    app.state
        .tasks()
        .set_plan(
            task_id,
            vec![NewStep {
                title: "Verify live stream".to_owned(),
                state: Some(StepState::Doing),
                ..NewStep::default()
            }],
            None,
            Who::Worker,
        )
        .await
        .unwrap();

    wait_task_live(&mut events, created.id.get(), "active plan_step", |ev| {
        ev.plan_step.as_deref() == Some("Verify live stream")
    })
    .await;

    let stopped = app
        .call(
            Call::post("/api/settings")
                .token(&session)
                .json(&json!({ "taskStop": created.id })),
        )
        .await;
    assert_eq!(stopped.status, 200, "{}", stopped.text);
    until_ended(&app, task_id).await;

    wait_task_live(&mut events, created.id.get(), "stopped non-running", |ev| {
        ev.state != LiveState::Running && ev.status == TaskStatus::Todo
    })
    .await;
}
