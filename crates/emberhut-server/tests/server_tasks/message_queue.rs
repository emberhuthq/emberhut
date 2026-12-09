//! Message queueing and configurable queue-vs-interrupt behavior across `/api/talk`,
//! `/api/state`, `/api/live`, and `/api/settings`.
#![expect(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "integration tests assert loudly on unexpected state"
)]

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Body;
use emberhut_api::live::{LiveTurnEnd, TurnEndReason};
use emberhut_api::paths;
use emberhut_api::settings::SettingsReply;
use emberhut_api::state::State;
use emberhut_api::talk::BusySendMode;
use emberhut_core::session::Session;
use emberhut_core::{MessageId, RoomId};
use emberhut_server::services::talk::{Assistant, AssistantError, LiveSink, Turn};
use futures_util::future::BoxFuture;
use http_body_util::BodyExt as _;
use serde_json::json;
use tokio::sync::Notify;

use crate::common::{Call, TestApp};

#[derive(Debug, thiserror::Error)]
#[error("scripted interrupt error")]
struct InterruptedFailure;

#[derive(Clone, Copy, Debug)]
enum OnInterrupt {
    ReturnNone,
    ReturnError,
}

#[derive(Debug)]
struct ScriptedTurn {
    hold: bool,
    fail_on_interrupt: bool,
    reply: Option<String>,
}

#[derive(Debug, Default)]
struct QueueAgentState {
    started: Vec<(MessageId, String)>,
    holds: VecDeque<Arc<Notify>>,
    fail_next_interrupt: bool,
    interrupt_behavior: HashMap<MessageId, OnInterrupt>,
    gates: HashMap<MessageId, Arc<Notify>>,
    replies: HashMap<String, Option<String>>,
    hold_all: bool,
}

#[derive(Debug, Default)]
struct QueueAssistant {
    state: Mutex<QueueAgentState>,
    turn_started: Notify,
}

impl QueueAssistant {
    fn hold_all(&self, hold: bool) {
        self.state.lock().unwrap().hold_all = hold;
    }

    fn set_reply(&self, user_text: &str, reply: Option<&str>) {
        self.state
            .lock()
            .unwrap()
            .replies
            .insert(user_text.to_owned(), reply.map(str::to_owned));
    }

    fn fail_next_interrupt(&self) {
        self.state.lock().unwrap().fail_next_interrupt = true;
    }

    async fn wait_started_count(&self, count: usize) -> Vec<(MessageId, String)> {
        loop {
            let notified = self.turn_started.notified();
            {
                let guard = self.state.lock().unwrap();
                if guard.started.len() >= count {
                    return guard.started.clone();
                }
            }
            tokio::time::timeout(Duration::from_secs(5), notified)
                .await
                .expect("expected assistant turn to start within 5s");
        }
    }

    fn release_next(&self) {
        let notify = self.state.lock().unwrap().holds.pop_front();
        if let Some(gate) = notify {
            gate.notify_waiters();
        }
    }

    fn release_all(&self) {
        let mut guard = self.state.lock().unwrap();
        guard.hold_all = false;
        while let Some(gate) = guard.holds.pop_front() {
            gate.notify_waiters();
        }
    }
}

impl Assistant for QueueAssistant {
    fn respond(
        &self,
        turn: Turn,
        live: LiveSink,
    ) -> BoxFuture<'_, Result<Option<String>, AssistantError>> {
        Box::pin(async move {
            let (gate, behavior, reply) = {
                let mut guard = self.state.lock().unwrap();
                guard.started.push((turn.said.id, turn.said.text.clone()));
                let fail = if guard.fail_next_interrupt {
                    guard.fail_next_interrupt = false;
                    OnInterrupt::ReturnError
                } else {
                    OnInterrupt::ReturnNone
                };
                let cfg = ScriptedTurn {
                    hold: guard.hold_all,
                    fail_on_interrupt: matches!(fail, OnInterrupt::ReturnError),
                    reply: guard
                        .replies
                        .get(&turn.said.text)
                        .cloned()
                        .unwrap_or_else(|| Some(format!("Reply: {}", turn.said.text))),
                };
                let gate = if cfg.hold {
                    let g = Arc::new(Notify::new());
                    guard.holds.push_back(Arc::clone(&g));
                    guard.gates.insert(turn.said.id, Arc::clone(&g));
                    Some(g)
                } else {
                    None
                };
                if cfg.fail_on_interrupt {
                    guard
                        .interrupt_behavior
                        .insert(turn.said.id, OnInterrupt::ReturnError);
                }
                (gate, fail, cfg.reply)
            };
            self.turn_started.notify_waiters();
            live.doing("Working");
            if let Some(gate) = gate {
                tokio::select! {
                    biased;
                    () = turn.interrupt.cancelled() => {
                        return match behavior {
                            OnInterrupt::ReturnNone => Ok(None),
                            OnInterrupt::ReturnError => Err(AssistantError::new(InterruptedFailure)),
                        };
                    }
                    () = gate.notified() => {}
                }
            }
            if turn.interrupt.is_cancelled() {
                return match behavior {
                    OnInterrupt::ReturnNone => Ok(None),
                    OnInterrupt::ReturnError => Err(AssistantError::new(InterruptedFailure)),
                };
            }
            Ok(reply)
        })
    }
}

struct LiveReader {
    body: Body,
    buffer: String,
}

impl LiveReader {
    async fn open(app: &TestApp, session: &Session) -> Self {
        let response = app
            .send(Call::get("/api/live?room=1&v=3").token(session).request())
            .await;
        assert_eq!(response.status(), 200);
        Self {
            body: response.into_body(),
            buffer: String::new(),
        }
    }

    async fn next_turn_end(&mut self) -> Option<LiveTurnEnd> {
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
                if event_name.as_deref() == Some("turn_end") {
                    let json = data.join("\n");
                    return Some(
                        serde_json::from_str(&json)
                            .unwrap_or_else(|e| panic!("invalid LiveTurnEnd ({e}): {json}")),
                    );
                }
                return None;
            }
            let frame = tokio::time::timeout(Duration::from_secs(5), self.body.frame())
                .await
                .expect("live event within 5s")
                .expect("live stream open")
                .expect("live frame");
            if let Ok(chunk) = frame.into_data() {
                self.buffer.push_str(std::str::from_utf8(&chunk).unwrap());
            }
        }
    }
}

async fn post_talk(app: &TestApp, session: &Session, text: &str, mode: Option<BusySendMode>) {
    let mut body = json!({ "text": text, "room": 1 });
    if let Some(mode) = mode {
        body["mode"] = serde_json::to_value(mode).unwrap();
    }
    let ans = app
        .call(Call::post(paths::TALK).token(session).json(&body))
        .await;
    assert_eq!(ans.status, 200, "{}", ans.text);
}

async fn get_state_with_etag(app: &TestApp, session: &Session) -> (State, String) {
    let response = app
        .send(Call::get("/api/state?room=1").token(session).request())
        .await;
    assert_eq!(response.status(), 200);
    let etag = response.headers()["etag"].to_str().unwrap().to_owned();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    let state: State = serde_json::from_slice(&bytes).unwrap();
    (state, etag)
}

#[tokio::test]
async fn queue_mode_preserves_fifo_updates_state_and_etag_and_clears_on_start() {
    let agent = Arc::new(QueueAssistant::default());
    agent.hold_all(true);
    let app = TestApp::with_agent({
        let agent = Arc::clone(&agent);
        move |_, _| agent
    })
    .await;
    let session = app.sign_in().await;

    post_talk(&app, &session, "First", None).await;
    let started = agent.wait_started_count(1).await;
    assert_eq!(started.len(), 1);

    let (s1, etag1) = get_state_with_etag(&app, &session).await;
    assert!(s1.busy);
    assert_eq!(s1.busy_send_mode, Some(BusySendMode::Queue));
    assert_eq!(s1.queued, Vec::new());

    post_talk(&app, &session, "Second\nwith line", None).await;
    let if_none_match = app
        .send(
            Call::get("/api/state?room=1")
                .token(&session)
                .header("if-none-match", &etag1)
                .request(),
        )
        .await;
    assert_eq!(
        if_none_match.status(),
        200,
        "queueing a message must invalidate /api/state ETag"
    );
    let (s2, etag2) = get_state_with_etag(&app, &session).await;
    assert_ne!(etag1, etag2);
    assert_eq!(s2.queued.len(), 1);
    assert_eq!(s2.queued[0].text, "Second with line");

    post_talk(&app, &session, "Third", None).await;
    let (s3, etag3) = get_state_with_etag(&app, &session).await;
    assert_ne!(etag2, etag3);
    assert_eq!(s3.queued.len(), 2);
    assert_eq!(
        s3.queued
            .iter()
            .map(|q| q.text.as_str())
            .collect::<Vec<_>>(),
        ["Second with line", "Third"]
    );

    // Releasing Turn 1 starts Turn 2 and immediately drops Second from `state.queued`.
    agent.release_next();
    agent.wait_started_count(2).await;
    let (s4, etag4) = get_state_with_etag(&app, &session).await;
    assert_ne!(etag3, etag4);
    assert_eq!(
        s4.queued
            .iter()
            .map(|q| q.text.as_str())
            .collect::<Vec<_>>(),
        ["Third"]
    );

    agent.release_all();
    app.settle().await;

    let (s5, _) = get_state_with_etag(&app, &session).await;
    assert!(!s5.busy);
    assert_eq!(s5.queued, Vec::new());

    let executed: Vec<String> = agent
        .state
        .lock()
        .unwrap()
        .started
        .iter()
        .map(|(_, text)| text.clone())
        .collect();
    assert_eq!(executed, ["First", "Second\nwith line", "Third"]);
}

#[tokio::test]
async fn a_queued_message_of_quote_comments_alone_shows_them_in_the_tray_and_its_bubble() {
    let agent = Arc::new(QueueAssistant::default());
    agent.hold_all(true);
    let app = TestApp::with_agent({
        let agent = Arc::clone(&agent);
        move |_, _| agent
    })
    .await;
    let session = app.sign_in().await;

    post_talk(&app, &session, "Ship on Friday, then write the docs", None).await;
    agent.wait_started_count(1).await;
    let (busy, _) = get_state_with_etag(&app, &session).await;
    let first = busy.chat.iter().rev().find(|line| line.mine).unwrap().id;

    let body = json!({
        "text": "",
        "room": 1,
        "quotes": [
            { "messageId": first, "excerpt": "Ship on Friday", "comment": "  why not\nThursday?  " },
            { "messageId": first, "excerpt": "write the docs" },
            { "messageId": first, "comment": "and who reviews?" },
        ],
    });
    let ans = app
        .call(Call::post(paths::TALK).token(&session).json(&body))
        .await;
    assert_eq!(ans.status, 200, "{}", ans.text);

    let (queued, _) = get_state_with_etag(&app, &session).await;
    assert_eq!(
        queued
            .queued
            .iter()
            .map(|q| q.text.as_str())
            .collect::<Vec<_>>(),
        ["why not Thursday? \u{b7} and who reviews?"]
    );
    let sent = queued.chat.iter().rev().find(|line| line.mine).unwrap();
    assert_eq!(sent.text, "");
    assert_eq!(
        sent.quotes
            .iter()
            .map(|q| (q.text.as_str(), q.comment.as_deref()))
            .collect::<Vec<_>>(),
        [
            ("Ship on Friday", Some("why not\nThursday?")),
            ("write the docs", None),
            (
                "Ship on Friday, then write the docs",
                Some("and who reviews?")
            ),
        ]
    );

    agent.release_all();
    app.settle().await;
}

#[tokio::test]
async fn interrupt_mode_persists_cancels_cleanly_without_stopped_noise_and_supports_override() {
    let agent = Arc::new(QueueAssistant::default());
    agent.hold_all(true);
    let app = TestApp::with_agent({
        let agent = Arc::clone(&agent);
        move |_, _| agent
    })
    .await;
    let session = app.sign_in().await;

    let updated: SettingsReply = app
        .call(
            Call::post(paths::SETTINGS)
                .token(&session)
                .json(&json!({ "busySendMode": "interrupt" })),
        )
        .await
        .read_as();
    assert_eq!(updated.state.busy_send_mode, Some(BusySendMode::Interrupt));

    // Restart server over the same DB and confirm `busySendMode` persists without migrations.
    let agent = Arc::new(QueueAssistant::default());
    agent.hold_all(true);
    let app = app
        .restart_with_agent({
            let agent = Arc::clone(&agent);
            move |_, _| agent
        })
        .await;
    let (restarted_state, _) = get_state_with_etag(&app, &session).await;
    assert_eq!(
        restarted_state.busy_send_mode,
        Some(BusySendMode::Interrupt)
    );

    let mut live = LiveReader::open(&app, &session).await;
    post_talk(&app, &session, "Slow 1", None).await;
    agent.wait_started_count(1).await;

    // Interrupt while Slow 1 returns Ok(None).
    agent.hold_all(false);
    agent.set_reply("Urgent 2", Some("Done urgently"));
    post_talk(&app, &session, "Urgent 2", None).await;
    app.settle().await;

    let mut saw_stopped = false;
    for _ in 0..25 {
        if let Some(end) = live.next_turn_end().await
            && end.reason == TurnEndReason::Stopped
        {
            saw_stopped = true;
            break;
        }
    }
    assert!(saw_stopped, "interrupted turn should end with Stopped");

    // Also test when the interrupted assistant returns Err(AssistantError).
    agent.hold_all(true);
    agent.fail_next_interrupt();
    post_talk(&app, &session, "Slow 3", None).await;
    agent.wait_started_count(3).await;
    agent.hold_all(false);
    post_talk(&app, &session, "Urgent 4", None).await;
    app.settle().await;

    let (state_after_interrupt, _) = get_state_with_etag(&app, &session).await;
    assert!(
        state_after_interrupt
            .chat
            .iter()
            .all(|m| !m.event && m.text != "Stopped." && !m.text.contains("Something went wrong")),
        "clean interrupt must not append Stopped. or failure event lines: {:?}",
        state_after_interrupt.chat
    );
    assert!(
        state_after_interrupt
            .chat
            .iter()
            .any(|m| !m.mine && m.text == "Done urgently")
    );

    // Switch back to queue mode and verify per-request `mode: "interrupt"` override still interrupts.
    let reset: SettingsReply = app
        .call(
            Call::post(paths::SETTINGS)
                .token(&session)
                .json(&json!({ "busySendMode": "queue" })),
        )
        .await
        .read_as();
    assert_eq!(reset.state.busy_send_mode, Some(BusySendMode::Queue));

    agent.hold_all(true);
    post_talk(&app, &session, "Slow 5", None).await;
    agent.wait_started_count(5).await;
    agent.hold_all(false);
    agent.set_reply("Override 6", Some("Override reply"));
    post_talk(&app, &session, "Override 6", Some(BusySendMode::Interrupt)).await;
    app.settle().await;

    let (final_state, _) = get_state_with_etag(&app, &session).await;
    assert_eq!(final_state.busy_send_mode, Some(BusySendMode::Queue));
    assert!(
        final_state
            .chat
            .iter()
            .any(|m| !m.mine && m.text == "Override reply")
    );
    assert!(final_state.chat.iter().all(|m| m.text != "Stopped."));
}

#[tokio::test]
async fn queue_cancel_removes_message_clears_waiting_mark_and_never_runs_or_replays() {
    let agent = Arc::new(QueueAssistant::default());
    agent.hold_all(true);
    let app = TestApp::with_agent({
        let agent = Arc::clone(&agent);
        move |_, _| agent
    })
    .await;
    let session = app.sign_in().await;

    post_talk(&app, &session, "Turn 1", None).await;
    agent.wait_started_count(1).await;

    post_talk(&app, &session, "Drop me", None).await;
    post_talk(&app, &session, "Keep me", None).await;
    let (queued_state, _) = get_state_with_etag(&app, &session).await;
    assert_eq!(queued_state.queued.len(), 2);
    let drop_id = queued_state.queued[0].id;
    let keep_id = queued_state.queued[1].id;

    let cancel_reply: SettingsReply = app
        .call(
            Call::post(paths::SETTINGS)
                .token(&session)
                .json(&json!({ "queueCancel": { "room": 1, "message": drop_id.get() } })),
        )
        .await
        .read_as();
    assert_eq!(cancel_reply.state.queued.len(), 1);
    assert_eq!(cancel_reply.state.queued[0].id, keep_id);

    // Waiting mark must be cleared immediately so a restart does not replay the cancelled message.
    let marks = app
        .state
        .messages()
        .turn_marks(&[MessageId::new(drop_id.get())])
        .await
        .unwrap();
    assert!(
        marks.is_empty(),
        "cancelled queued message must clear TurnMark::Waiting: {marks:?}"
    );

    agent.release_all();
    app.settle().await;

    let executed: Vec<String> = agent
        .state
        .lock()
        .unwrap()
        .started
        .iter()
        .map(|(_, text)| text.clone())
        .collect();
    assert_eq!(executed, ["Turn 1", "Keep me"]);

    // Restart + replay must never replay the cancelled message.
    let replay_agent = Arc::new(QueueAssistant::default());
    let restarted = app
        .restart_with_agent({
            let replay_agent = Arc::clone(&replay_agent);
            move |_, _| replay_agent
        })
        .await;
    let replayed = restarted.state.talk().replay().await.unwrap();
    restarted.settle().await;
    assert_eq!(replayed, 0);
    assert_eq!(replay_agent.state.lock().unwrap().started, Vec::new());
}

#[tokio::test]
async fn queue_run_now_interrupts_active_turn_and_runs_selected_message_next() {
    let agent = Arc::new(QueueAssistant::default());
    agent.hold_all(true);
    let app = TestApp::with_agent({
        let agent = Arc::clone(&agent);
        move |_, _| agent
    })
    .await;
    let session = app.sign_in().await;

    post_talk(&app, &session, "Active 1", None).await;
    agent.wait_started_count(1).await;

    post_talk(&app, &session, "Queued 2", None).await;
    post_talk(&app, &session, "Urgent 3", None).await;
    let (queued_state, _) = get_state_with_etag(&app, &session).await;
    let urgent_id = queued_state.queued[1].id;

    // Release subsequent turns once Active 1 stops so Urgent 3 and Queued 2 complete.
    agent.hold_all(false);
    let run_now_reply = app
        .call(
            Call::post(paths::SETTINGS)
                .token(&session)
                .json(&json!({ "queueRunNow": { "room": 1, "message": urgent_id.get() } })),
        )
        .await;
    assert_eq!(run_now_reply.status, 200, "{}", run_now_reply.text);

    app.settle().await;

    let executed: Vec<String> = agent
        .state
        .lock()
        .unwrap()
        .started
        .iter()
        .map(|(_, text)| text.clone())
        .collect();
    assert_eq!(executed, ["Active 1", "Urgent 3", "Queued 2"]);

    let (state, _) = get_state_with_etag(&app, &session).await;
    assert!(
        state.chat.iter().all(|m| m.text != "Stopped."),
        "Run now should cleanly interrupt without appending Stopped."
    );
    assert_eq!(state.queued, Vec::new());

    // Invalid payloads are refused cleanly with 400.
    let bad_mode = app
        .call(
            Call::post(paths::SETTINGS)
                .token(&session)
                .json(&json!({ "busySendMode": "invalid" })),
        )
        .await;
    assert_eq!(bad_mode.status, 400);

    let bad_target = app
        .call(
            Call::post(paths::SETTINGS)
                .token(&session)
                .json(&json!({ "queueCancel": { "room": 0, "message": 1 } })),
        )
        .await;
    assert_eq!(bad_target.status, 400);

    let _ = RoomId::MAIN;
}
