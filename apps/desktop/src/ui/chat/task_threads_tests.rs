//! Desktop tests for ADR 0038 Phase 2: anchor thread summaries, task thread header and pinned
//! plan bar, direct steering vs room talk, seamless task -> thread navigation, ask scoping inside
//! threads, branch-as-task, and track-as-task.

use std::sync::{Arc, Mutex};

use emberhut_api::ids::{MessageId, RoomId, SessionId, TaskId};
use emberhut_api::task_thread::{BranchTaskRequest, ThreadSteerRequest, TrackSessionRequest};
use gpui_kit::test::TestWindowExt as _;
use gpui_kit::{AppContext as _, TestAppContext};
use serde_json::json;

use super::tests::{open_chat, open_chat_over};
use crate::backend::Backend as _;
use crate::backend::fake::{Call, FakeBackend};
use crate::fixtures::{issue, message_at, room, state};
use crate::store::Page;
use crate::store::asks::AskCards;
use crate::store::needs::Needs;
use crate::ui::column;

#[gpui_kit::test]
fn anchor_thread_line_renders_and_switches_to_thread_room(cx: &mut TestAppContext) {
    let (_backend, store, window) = open_chat(cx);
    let anchor = message_at(
        10,
        "2026-11-25T08:00:00Z",
        json!({
            "text": "Let's migrate the database.",
            "threads": [{
                "room": 42,
                "task": 12,
                "key": "T-12",
                "title": "Migrate database",
                "status": "working",
                "live": "running",
                "planDone": 2,
                "planTotal": 5,
                "replies": 3,
                "unread": 1
            }]
        }),
    );
    store.update(cx, |store, cx| {
        store.take_state_for_tests(
            state(json!({
                "rooms": [room(1, json!({})), room(42, json!({"name": "Migrate database", "task": 12, "parent": 1, "anchor": 10}))],
                "chat": [anchor],
            })),
            cx,
        );
    });
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("thread-anchor-42", cx);
    })
    .unwrap();
    assert_eq!(
        store.read_with(cx, |store, _| store.room()),
        RoomId::new(42)
    );
}

#[gpui_kit::test]
fn task_thread_composer_routes_through_steer_and_stop_interrupts(cx: &mut TestAppContext) {
    let (backend, store, window) = open_chat(cx);
    store.update(cx, |store, cx| {
        store.switch_room(RoomId::new(42), cx);
        store.take_state_for_tests(
            state(json!({
                "room": 42,
                "rooms": [
                    room(1, json!({"name": "Main"})),
                    room(42, json!({"name": "Migrate database", "task": 12, "parent": 1, "anchor": 10}))
                ],
                "issues": [issue(12, "working", json!({"title": "Migrate database", "threadRoom": 42}))],
                "thread": {
                    "room": 42,
                    "parent": 1,
                    "parentName": "Main",
                    "task": 12,
                    "anchor": 10,
                    "anchorPreview": "Let's migrate",
                    "running": true
                },
                "chat": [message_at(100, "2026-11-25T08:01:00Z", json!({"text": "Working on step 1"}))]
            })),
            cx,
        );
    });
    window
        .update(cx, |view, window, cx| {
            view.input.update(cx, |input, cx| {
                input.set_value("Focus on Postgres", window, cx);
            });
        })
        .unwrap();
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("send", cx);
    })
    .unwrap();
    cx.run_until_parked();
    let steer = backend.calls().into_iter().any(|call| {
        matches!(
            call,
            Call::SteerThread(room, ThreadSteerRequest { ref text, .. })
                if room == RoomId::new(42) && text == "Focus on Postgres"
        )
    });
    assert!(steer, "sending in a thread must steer, not talk");
    assert!(
        !backend
            .calls()
            .into_iter()
            .any(|call| matches!(call, Call::Talk(_))),
        "room talk should not be called inside a task thread"
    );

    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("stop", cx);
    })
    .unwrap();
    cx.run_until_parked();
    assert!(
        backend
            .calls()
            .into_iter()
            .any(|call| matches!(call, Call::Interrupt(r) if r == RoomId::new(42))),
        "stop in a task thread must interrupt the thread room"
    );
}

#[gpui_kit::test]
fn opening_task_with_thread_switches_directly_to_thread_room(cx: &mut TestAppContext) {
    let (_backend, store, window) = open_chat(cx);
    store.update(cx, |store, cx| {
        store.take_state_for_tests(
            state(json!({
                "rooms": [room(1, json!({})), room(42, json!({"name": "Thread", "task": 12, "parent": 1}))],
                "issues": [
                    issue(12, "working", json!({"title": "Threaded task", "threadRoom": 42})),
                    issue(13, "todo", json!({"title": "Unthreaded task"})),
                ]
            })),
            cx,
        );
    });
    cx.update_window(window.into(), |_, window, cx| {
        column::push(Page::Task(TaskId::new(12)), window, cx);
    })
    .unwrap();
    assert_eq!(
        store.read_with(cx, |store, _| store.room()),
        RoomId::new(42),
        "task with thread_room should open directly into its thread"
    );

    cx.update_window(window.into(), |_, window, cx| {
        column::push(Page::Task(TaskId::new(13)), window, cx);
    })
    .unwrap();
    assert!(
        store.read_with(cx, |store, _| store.shows_page(Page::Task(TaskId::new(13)))),
        "task without thread_room still opens its ticket page in the column"
    );
}

fn sample_anchor(
    room: RoomId,
    task: TaskId,
    key: &str,
    title: &str,
) -> emberhut_api::task_thread::AnchorThread {
    emberhut_api::task_thread::AnchorThread {
        room,
        task,
        key: key.to_owned(),
        title: title.to_owned(),
        status: emberhut_api::tasks::TaskStatus::Working,
        live: None,
        plan_done: None,
        plan_total: None,
        replies: 0,
        unread: 0,
        last_at: None,
    }
}

#[gpui_kit::test]
fn branch_action_calls_backend_and_switches_to_thread_room(cx: &mut TestAppContext) {
    let backend = FakeBackend::new([]);
    let key = format!("{}900", crate::wire::TASK_KEY_PREFIX);
    backend.push_branch(Ok(emberhut_api::task_thread::BranchTaskReply {
        ok: true,
        task: TaskId::new(900),
        key: key.clone(),
        room: RoomId::new(900),
        parent: RoomId::MAIN,
        anchor: MessageId::new(55),
        thread: sample_anchor(RoomId::new(900), TaskId::new(900), &key, "Follow up"),
    }));
    backend.push_steer(Ok(emberhut_api::task_thread::ThreadSteerReply {
        ok: true,
        room: RoomId::new(900),
        task: TaskId::new(900),
        message: MessageId::new(900),
        to: emberhut_api::task_message::MessageTo::Worker,
        session: None,
        queued: false,
    }));
    let (backend_ref, store, _window) = open_chat_over(backend, cx);
    let branched = store.update(cx, |store, cx| {
        store.branch_message(
            MessageId::new(55),
            BranchTaskRequest {
                title: Some("Follow up".to_owned()),
                brief: None,
                model: None,
                target: None,
                start: true,
            },
            cx,
        )
    });
    let branch_slot = Arc::new(Mutex::new(None));
    let slot = Arc::clone(&branch_slot);
    cx.spawn(async move |_| {
        let reply = branched.await;
        *slot.lock().unwrap() = Some(reply);
    })
    .detach();
    cx.run_until_parked();
    let branch_reply = branch_slot.lock().unwrap().take().unwrap().unwrap();
    assert_eq!(branch_reply.room, RoomId::new(900));
    assert_eq!(
        store.read_with(cx, |store, _| store.room()),
        RoomId::new(900)
    );
    assert!(backend_ref.calls().into_iter().any(|call| matches!(
        call,
        Call::BranchMessage(message, BranchTaskRequest { ref title, .. })
            if message == MessageId::new(55) && title.as_deref() == Some("Follow up")
    )));
    let steer_res = backend_ref.steer_thread(
        RoomId::new(900),
        &ThreadSteerRequest {
            text: "Steer queued check".to_owned(),
            files: Vec::new(),
            reply_to: None,
            reply_quote: None,
        },
    );
    assert!(steer_res.is_ok());
}

#[gpui_kit::test]
fn track_action_calls_backend_and_switches_to_thread_room(cx: &mut TestAppContext) {
    let backend = FakeBackend::new([]);
    let session_id = SessionId::from("r-a1b2");
    let key = format!("{}901", crate::wire::TASK_KEY_PREFIX);
    backend
        .sessions
        .push_track(Ok(emberhut_api::task_thread::TrackSessionReply {
            ok: true,
            task: TaskId::new(901),
            key: key.clone(),
            room: RoomId::new(901),
            parent: RoomId::MAIN,
            anchor: MessageId::new(901),
            session: session_id.clone(),
            thread: sample_anchor(RoomId::new(901), TaskId::new(901), &key, "Promote CLI"),
        }));
    let (backend_ref, store, _window) = open_chat_over(backend, cx);
    let tracked = store.update(cx, |store, cx| {
        store.track_session(
            session_id.clone(),
            TrackSessionRequest {
                room: RoomId::MAIN,
                title: Some("Promote CLI".to_owned()),
            },
            cx,
        )
    });
    let track_slot = Arc::new(Mutex::new(None));
    let slot = Arc::clone(&track_slot);
    cx.spawn(async move |_| {
        let reply = tracked.await;
        *slot.lock().unwrap() = Some(reply);
    })
    .detach();
    cx.run_until_parked();
    let track_reply = track_slot.lock().unwrap().take().unwrap().unwrap();
    assert_eq!(track_reply.room, RoomId::new(901));
    assert_eq!(
        store.read_with(cx, |store, _| store.room()),
        RoomId::new(901)
    );
    assert!(backend_ref.calls().into_iter().any(|call| matches!(
        call,
        Call::TrackSession(ref id, TrackSessionRequest { room, .. })
            if *id == session_id && room == RoomId::MAIN
    )));
}

#[test]
fn ask_cards_inside_task_thread_scope_to_thread_task_and_subtasks() {
    let st = state(json!({
        "room": 42,
        "rooms": [
            room(1, json!({"name": "Main"})),
            room(42, json!({"name": "Thread 12", "task": 12, "parent": 1}))
        ],
        "thread": {
            "room": 42,
            "parent": 1,
            "parentName": "Main",
            "task": 12,
            "running": false
        },
        "issues": [
            issue(12, "waiting", json!({"title": "Parent task", "action": "Pick A"})),
            issue(13, "waiting", json!({"title": "Subtask ask", "parent": 12, "action": "Approve child"})),
            issue(99, "waiting", json!({"title": "Unrelated task", "action": "Should not appear"}))
        ]
    }));
    let gone = std::collections::HashSet::default();
    let today = "2026-11-25".parse().unwrap();
    let needs = Needs::new(&st, &gone, today);
    let cards = AskCards::new(
        &st,
        &needs,
        RoomId::new(42),
        &std::collections::BTreeSet::default(),
    );
    assert_eq!(cards.elsewhere, 0);
    assert_eq!(cards.keys.len(), 2, "parent task + its subtask only");
    assert_ne!(
        cards.first.as_ref().map(|s| s.ask.id),
        Some(TaskId::new(99))
    );
}
