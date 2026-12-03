//! Desktop GPUI tests for pinned messages in rooms: hover controls, badge indicators,
//! non-pinnable events/rollups, top bar jump + history paging, popover drawer, and error rollback.

use emberhut_api::chat::{ChatPage, PinMessageReply, PinnedMessage};
use emberhut_api::ids::{MessageId, RoomId};
use emberhut_api::time::Timestamp;
use gpui_kit::test::TestWindowExt as _;
use gpui_kit::{
    AppContext as _, Modifiers, TestAppContext, VisualTestContext, Window, WindowHandle,
};
use serde_json::json;

use super::ChatView;
use super::tests::{open_chat, open_chat_over};
use crate::backend::Error;
use crate::backend::fake::{Call, FakeBackend};
use crate::fixtures::{message_at, state};

fn pin_entry(id: i64, mine: bool, text: &str, at: &str, pinned_at: &str) -> PinnedMessage {
    PinnedMessage {
        id: MessageId::new(id),
        mine,
        at: Timestamp::new(at),
        pinned_at: Timestamp::new(pinned_at),
        text: text.to_owned(),
        file: None,
    }
}

fn hover_and_click_pin(
    cx: &mut TestAppContext,
    window: WindowHandle<ChatView>,
    msg_selector: &'static str,
    pin_id: &'static str,
) {
    {
        let mut visual = VisualTestContext::from_window(window.into(), cx);
        visual.update(Window::render_frame);
        let center = visual
            .debug_bounds(msg_selector)
            .expect("message bubble bounds")
            .center();
        visual.simulate_mouse_move(center, None, Modifiers::default());
        visual.update(Window::render_frame);
    }
    cx.update_window(window.into(), |_, window, cx| {
        window.click(pin_id, cx);
    })
    .unwrap();
    cx.run_until_parked();
}

#[gpui_kit::test]
fn pin_and_unpin_buttons_toggle_message_state_and_exclude_events(cx: &mut TestAppContext) {
    let (backend, store, window) = open_chat(cx);
    let user_msg = message_at(
        10,
        "2026-11-25T08:00:00Z",
        json!({"mine": true, "text": "Release plan"}),
    );
    let assistant_msg = message_at(
        11,
        "2026-11-25T08:01:00Z",
        json!({"mine": false, "text": "Confirmed"}),
    );
    let event_msg = message_at(
        20,
        "2026-11-25T08:02:00Z",
        json!({"event": true, "text": "[deploy] done"}),
    );
    let rollup_msg = message_at(
        21,
        "2026-11-25T08:03:00Z",
        json!({
            "event": true,
            "text": "Child update",
            "rollup": {
                "room": 42,
                "task": 5,
                "key": "TASK-5",
                "title": "Build",
                "trigger": "done"
            }
        }),
    );

    store.update(cx, |store, cx| {
        store.take_state_for_tests(
            state(json!({"chat": [user_msg, assistant_msg, event_msg, rollup_msg]})),
            cx,
        );
    });

    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("pin-10").is_some());
        assert!(window.try_find("pin-11").is_some());
        assert!(window.try_find("pin-20").is_none());
        assert!(window.try_find("pin-21").is_none());
        assert!(window.try_find("pinned-bar-jump").is_none());
        assert!(window.try_find("pinned-badge-10").is_none());
    })
    .unwrap();

    let server_entry = pin_entry(
        10,
        true,
        "Release plan",
        "2026-11-25T08:00:00Z",
        "2026-11-25T08:05:00Z",
    );
    backend.push_pin_reply(Ok(PinMessageReply {
        ok: true,
        room: RoomId::MAIN,
        pinned: vec![server_entry],
    }));

    hover_and_click_pin(cx, window, "message-10", "pin-10");

    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("pinned-bar-jump").is_some());
        assert!(window.try_find("pinned-badge-10").is_some());
    })
    .unwrap();
    assert!(
        backend
            .calls()
            .contains(&Call::PinMessage(MessageId::new(10)))
    );

    backend.push_pin_reply(Ok(PinMessageReply {
        ok: true,
        room: RoomId::MAIN,
        pinned: Vec::new(),
    }));
    hover_and_click_pin(cx, window, "message-10", "pin-10");

    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("pinned-bar-jump").is_none());
        assert!(window.try_find("pinned-badge-10").is_none());
    })
    .unwrap();
    assert!(
        backend
            .calls()
            .contains(&Call::UnpinMessage(MessageId::new(10)))
    );
}

#[gpui_kit::test]
fn pinned_bar_jump_pages_earlier_history_and_highlights_target(cx: &mut TestAppContext) {
    let backend = FakeBackend::new([]);
    let older = message_at(
        1,
        "2026-11-25T07:00:00Z",
        json!({"mine": true, "text": "Early architecture decision", "pinned": true}),
    );
    let newer = message_at(50, "2026-11-25T08:00:00Z", json!({"text": "Latest line"}));
    backend.push_history(Ok(ChatPage { chat: vec![older] }));

    let (_backend, store, window) = open_chat_over(backend, cx);
    let older_pin = pin_entry(
        1,
        true,
        "Early architecture decision",
        "2026-11-25T07:00:00Z",
        "2026-11-25T08:10:00Z",
    );
    store.update(cx, |store, cx| {
        store.take_state_for_tests(
            state(json!({
                "earlier": true,
                "chat": [newer],
                "pinned": [older_pin],
            })),
            cx,
        );
    });

    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("pinned-bar-jump").is_some());
        window.click("pinned-bar-jump", cx);
    })
    .unwrap();
    cx.run_until_parked();

    let held = store.read_with(cx, |store, _| store.chats().messages(RoomId::MAIN).to_vec());
    assert!(
        held.iter().any(|m| m.id == MessageId::new(1) && m.pinned),
        "jumping loads the earlier page and syncs its pinned flag"
    );
    let lit = window.update(cx, |view, _, _| view.lit).unwrap();
    assert_eq!(lit, Some(MessageId::new(1)));
}

#[gpui_kit::test]
fn pinned_popover_lists_entries_jumps_and_unpins(cx: &mut TestAppContext) {
    let (backend, store, window) = open_chat(cx);
    let first = pin_entry(
        10,
        true,
        "First pin",
        "2026-11-25T08:00:00Z",
        "2026-11-25T08:02:00Z",
    );
    let second = pin_entry(
        11,
        false,
        "Second pin",
        "2026-11-25T08:01:00Z",
        "2026-11-25T08:03:00Z",
    );
    backend.seed_pinned(vec![second.clone(), first.clone()]);

    let msg_10 = message_at(
        10,
        "2026-11-25T08:00:00Z",
        json!({"mine": true, "text": "First pin", "pinned": true}),
    );
    let msg_11 = message_at(
        11,
        "2026-11-25T08:01:00Z",
        json!({"mine": false, "text": "Second pin", "pinned": true}),
    );
    store.update(cx, |store, cx| {
        store.take_state_for_tests(
            state(json!({
                "chat": [msg_10, msg_11],
                "pinned": [second, first],
            })),
            cx,
        );
    });

    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("pinned-bar-toggle", cx);
        window.render_frame(cx);
        assert!(window.try_find("pinned-popover-close").is_some());
        assert!(window.try_find("pinned-jump-10").is_some());
        assert!(window.try_find("pinned-unpin-11").is_some());
        window.click("pinned-unpin-11", cx);
    })
    .unwrap();
    cx.run_until_parked();

    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("pinned-popover-close").is_some());
        assert!(window.try_find("pinned-unpin-11").is_none());
        assert!(window.try_find("pinned-jump-10").is_some());
        window.click("pinned-jump-10", cx);
    })
    .unwrap();
    cx.run_until_parked();

    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("pinned-popover-close").is_none());
    })
    .unwrap();
    assert_eq!(
        window.update(cx, |view, _, _| view.lit).unwrap(),
        Some(MessageId::new(10))
    );

    // Unpin the last entry from the popover and confirm both popover and bar disappear.
    cx.update_window(window.into(), |_, window, cx| {
        window.click("pinned-bar-toggle", cx);
        window.render_frame(cx);
        window.click("pinned-unpin-10", cx);
    })
    .unwrap();
    cx.run_until_parked();

    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("pinned-popover-close").is_none());
        assert!(window.try_find("pinned-bar-jump").is_none());
    })
    .unwrap();
}

#[gpui_kit::test]
fn failed_pin_request_rolls_back_optimistic_state(cx: &mut TestAppContext) {
    let (backend, store, window) = open_chat(cx);
    let msg = message_at(
        10,
        "2026-11-25T08:00:00Z",
        json!({"mine": true, "text": "Rollback test"}),
    );
    store.update(cx, |store, cx| {
        store.take_state_for_tests(state(json!({"chat": [msg]})), cx);
    });
    backend.push_pin_reply(Err(Error::Refused {
        status: Some(400),
        message: Some("cannot pin".into()),
    }));

    hover_and_click_pin(cx, window, "message-10", "pin-10");

    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert!(window.try_find("pinned-bar-jump").is_none());
        assert!(window.try_find("pinned-badge-10").is_none());
    })
    .unwrap();
    let (pinned, msg_pinned) = store.read_with(cx, |store, _| {
        (
            store.pinned().len(),
            store.chats().messages(RoomId::MAIN)[0].pinned,
        )
    });
    assert_eq!(pinned, 0);
    assert!(!msg_pinned);
}
