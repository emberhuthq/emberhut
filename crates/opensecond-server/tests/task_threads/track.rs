use opensecond_api::ids::SessionId;
use opensecond_api::paths::{self, SessionRoute};
use opensecond_api::runner::transcript::Transcript;
use opensecond_api::state::State;
use opensecond_api::task_message::MessageTo;
use opensecond_api::task_thread::{ThreadSteerReply, TrackSessionReply};
use opensecond_api::trace::MessageTrace;
use opensecond_server::services::runner_api::by;
use serde_json::{Value, json};

use crate::common::Call;
use crate::support::{api_room_id, create_room, seed_direct_session, setup_box, thread_app};

const RUNNER_EVENTS: &str = "/api/runner/events";

fn session_event(machine: &str, id: &str, kind: &str, extra: Value) -> Value {
    let mut base = json!({
        "machine": machine,
        "kind": kind,
        "at": "2026-11-30T06:05:00Z",
        "session": {
            "id": id,
            "title": "Refactor auth lock",
            "project": "opensecond",
            "status": "running",
            "cwd": "/work/opensecond",
            "meta": { "direct": true }
        }
    });
    if let (Value::Object(map), Value::Object(extra_map)) = (&mut base, extra) {
        for (k, v) in extra_map {
            map.insert(k, v);
        }
    }
    base
}

#[tokio::test]
#[expect(clippy::too_many_lines, reason = "end-to-end integration test")]
async fn track_promotes_direct_session_without_restart_mirrors_events_and_steers() {
    let app = thread_app(None, false).await;
    setup_box(&app, true).await;
    let session = app.sign_in().await;
    let dev_room = create_room(&app, "Dev").await;
    seed_direct_session(
        &app,
        "box",
        "r-d101",
        "Refactor auth lock",
        "/work/opensecond",
    )
    .await;

    let sess_id = SessionId::from("r-d101");
    let dead_id = SessionId::from("r-9999");

    // Auth & missing checks.
    assert_eq!(
        app.call(
            Call::post(&paths::session(&sess_id, SessionRoute::Track))
                .json(&json!({ "room": dev_room.id.get() })),
        )
        .await
        .status,
        401
    );
    assert_eq!(
        app.call(
            Call::post(&paths::session(&dead_id, SessionRoute::Track))
                .token(&session)
                .json(&json!({ "room": dev_room.id.get() })),
        )
        .await
        .status,
        404
    );

    let tracked: TrackSessionReply = app
        .call(
            Call::post(&paths::session(&sess_id, SessionRoute::Track))
                .token(&session)
                .json(&json!({ "room": dev_room.id.get() })),
        )
        .await
        .read_as();
    assert!(tracked.ok);
    assert_eq!(tracked.parent, api_room_id(dev_room.id));
    assert_eq!(tracked.session.as_str(), "r-d101");
    assert_eq!(tracked.thread.title, "Refactor auth lock");
    assert!(
        app.runners.requests_to("/sessions").is_empty(),
        "tracking must never restart the direct session"
    );

    // Refuses double-track with 400.
    assert_eq!(
        app.call(
            Call::post(&paths::session(&sess_id, SessionRoute::Track))
                .token(&session)
                .json(&json!({ "room": dev_room.id.get() })),
        )
        .await
        .status,
        400
    );

    // Anchor event line in chosen room + RunnerSession.threadRoom + State.taskThreads populated.
    let dev_state: State = app
        .call(
            Call::get(paths::STATE)
                .query(&format!("room={}", dev_room.id.get()))
                .token(&session),
        )
        .await
        .read_as();
    let anchor_msg = dev_state
        .chat
        .iter()
        .find(|m| m.id == tracked.anchor)
        .expect("anchor message in dev room");
    assert!(
        anchor_msg.text.contains("Started from a session on"),
        "{}",
        anchor_msg.text
    );
    assert_eq!(anchor_msg.threads.len(), 1);
    assert!(
        dev_state
            .sessions
            .iter()
            .any(|s| s.id.as_str() == "r-d101" && s.thread_room == Some(tracked.room))
    );
    assert!(
        dev_state
            .task_threads
            .iter()
            .any(|t| t.room == tracked.room && t.task == tracked.task)
    );

    let secret = format!("ghp_{}", "b".repeat(36));
    app.runners.answer(
        "box",
        "/sessions/r-d101/transcript",
        json!({
            "session": {
                "id": "r-d101",
                "title": "Refactor auth lock",
                "status": "idle",
                "cwd": "/work/opensecond",
                "meta": { "direct": true }
            },
            "events": [
                {
                    "seq": 1,
                    "turn": "r-d101:1",
                    "kind": "tool",
                    "id": "t1",
                    "name": "Bash",
                    "input": serde_json::to_string(&json!({ "command": format!("GITHUB_TOKEN={secret} cargo test") })).unwrap()
                },
                {
                    "seq": 2,
                    "turn": "r-d101:1",
                    "kind": "result",
                    "id": "t1",
                    "error": false,
                    "text": format!("Done; key={secret}")
                }
            ]
        }),
    );

    let transcript: Transcript = app
        .call(Call::get(&paths::session(&sess_id, SessionRoute::Transcript)).token(&session))
        .await
        .read_as();
    assert_eq!(transcript.session.thread_room, Some(tracked.room));

    // Mirror runner turn_started + activity -> live, then turn_finished with masked trace (no duplicate on replay).
    let queued_ev = session_event(
        "box",
        "r-d101",
        "turn_started",
        json!({ "turn": { "id": "r-d101:1", "by": by::PERSON, "prompt": "Audit lock order" } }),
    );
    assert_eq!(
        app.call(
            Call::post(RUNNER_EVENTS)
                .header("authorization", "Bearer tok-box")
                .json(&queued_ev),
        )
        .await
        .status,
        200
    );
    let act_ev = session_event(
        "box",
        "r-d101",
        "activity",
        json!({ "doing": "Reading auth/lock.rs" }),
    );
    assert_eq!(
        app.call(
            Call::post(RUNNER_EVENTS)
                .header("authorization", "Bearer tok-box")
                .json(&act_ev),
        )
        .await
        .status,
        200
    );

    let during_state: State = app
        .call(
            Call::get(paths::STATE)
                .query(&format!("room={}", tracked.room.get()))
                .token(&session),
        )
        .await
        .read_as();
    assert!(during_state.live.is_some());
    assert!(during_state.thread.as_ref().is_some_and(|t| t.running));

    let mut finished_ev = session_event(
        "box",
        "r-d101",
        "turn_finished",
        json!({ "turn": { "id": "r-d101:1", "outcome": "completed", "last": format!("Lock audit done; token={secret}") } }),
    );
    finished_ev["session"]["status"] = json!("idle");
    for _ in 0..2 {
        assert_eq!(
            app.call(
                Call::post(RUNNER_EVENTS)
                    .header("authorization", "Bearer tok-box")
                    .json(&finished_ev),
            )
            .await
            .status,
            200
        );
    }

    let thread_state: State = app
        .call(
            Call::get(paths::STATE)
                .query(&format!("room={}", tracked.room.get()))
                .token(&session),
        )
        .await
        .read_as();
    let answers: Vec<_> = thread_state
        .chat
        .iter()
        .filter(|m| !m.mine && !m.event)
        .collect();
    assert_eq!(answers.len(), 1, "replayed turn_finished must deduplicate");
    assert!(answers[0].text.contains("Lock audit done"));
    assert!(!answers[0].text.contains(&secret));

    let trace: MessageTrace = app
        .call(Call::get(&paths::message_trace(answers[0].id)).token(&session))
        .await
        .read_as();
    let rendered = serde_json::to_string(&trace).unwrap();
    assert!(!rendered.contains(&secret));
    assert!(rendered.contains("[secret: ghp_"));

    // Thread composer steers straight to the linked runner session.
    app.runners.answer(
        "box",
        "/sessions/r-d101/send",
        json!({ "turnId": "r-d101:2" }),
    );
    let steer: ThreadSteerReply = app
        .call(
            Call::post(&paths::room_steer(tracked.room))
                .token(&session)
                .json(&json!({ "text": "Run cargo test now" })),
        )
        .await
        .read_as();
    assert_eq!(steer.to, MessageTo::Session);
    assert_eq!(
        steer.session.as_ref().map(SessionId::as_str),
        Some("r-d101")
    );
    assert!(
        app.runners
            .requests_to("/sessions/r-d101/send")
            .iter()
            .any(|req| req
                .body
                .as_ref()
                .and_then(|b| b.get("prompt").and_then(Value::as_str))
                .is_some_and(|p| p.contains("Run cargo test now")))
    );
}
