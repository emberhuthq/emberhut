//! Desktop tests for ADR 0038 Phase 3: `NodeDetails` card/link drawer, 1 500-char counter and
//! error handling, standalone roll-up rendering (exempt from `EventBatch`), and clickable
//! `RefKind::Thread` chips.

use emberhut_api::ids::RoomId;
use emberhut_api::node::CARD_MAX_CHARS;
use gpui_kit::test::TestWindowExt as _;
use gpui_kit::{AppContext as _, TestAppContext};
use serde_json::json;

use super::tests::open_chat;
use crate::backend::Error;
use crate::backend::fake::Call;
use crate::fixtures::{message_at, room, state};
use crate::ui::message::Item;

#[gpui_kit::test]
#[expect(
    clippy::too_many_lines,
    reason = "exercises card, links, and navigation E2E"
)]
fn node_details_saves_card_manages_links_and_navigates_to_peer(cx: &mut TestAppContext) {
    let (backend, store, window) = open_chat(cx);
    store.update(cx, |store, cx| {
        store.take_state_for_tests(
            state(json!({
                "room": 1,
                "rooms": [
                    room(1, json!({"name": "Main"})),
                    room(2, json!({"name": "API"})),
                ],
                "nodeCard": {
                    "room": 1,
                    "summary": "Initial Main summary",
                    "updatedAt": "2026-11-30T08:00:00Z"
                },
                "nodeLinks": [
                    {
                        "id": 7,
                        "from": 1,
                        "to": 2,
                        "peer": 2,
                        "peerName": "API",
                        "peerTask": null,
                        "kind": "depends_on",
                        "direction": "outgoing",
                        "note": "Waiting on endpoint",
                        "createdAt": "2026-11-30T08:00:00Z",
                        "updatedAt": "2026-11-30T08:00:00Z"
                    }
                ]
            })),
            cx,
        );
    });

    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("room-node-details", cx);
        window.render_frame(cx);
    })
    .unwrap();

    // Update card summary inside the drawer and verify counter + save call.
    window
        .update(cx, |view, window, cx| {
            let details = view
                .node_details
                .as_ref()
                .expect("node details open")
                .clone();
            details.update(cx, |details, cx| {
                details.card_input.update(cx, |input, cx| {
                    input.set_value("Updated Main summary", window, cx);
                });
            });
        })
        .unwrap();

    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        assert_eq!(window.find("node-card-counter").label(), Some("20 / 1500"));
        window.click("node-card-save", cx);
    })
    .unwrap();
    cx.run_until_parked();

    assert!(backend.calls().iter().any(|c| matches!(
        c,
        Call::SetRoomCard(r, req) if *r == RoomId::MAIN && req.summary == "Updated Main summary"
    )));
    assert_eq!(
        store.read_with(cx, |store, _| store.node_card().map(|c| c.summary.clone())),
        Some("Updated Main summary".to_owned())
    );

    // Selecting over-limit summary shows >1500 count and blocks save call cleanly.
    let too_long = "a".repeat(CARD_MAX_CHARS + 5);
    store.update(cx, |store, cx| {
        store.save_node_card(&too_long, cx);
    });
    assert!(
        store.read_with(cx, |store, _| store.node_problem().is_some()),
        "over-limit validation sets problem banner"
    );
    store.update(cx, crate::store::Store::clear_node_problem);

    // Drop existing link via remove button.
    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("link-drop-7", cx);
    })
    .unwrap();
    cx.run_until_parked();
    assert!(
        backend
            .calls()
            .iter()
            .any(|c| matches!(c, Call::DropRoomLink(r, 7) if *r == RoomId::MAIN))
    );
    assert_eq!(store.read_with(cx, |store, _| store.node_links().len()), 0);

    // Server error during link creation surfaces in store.node_problem().
    backend.push_node_error(Error::Refused {
        status: Some(400),
        message: Some("cycle detected".to_owned()),
    });
    store.update(cx, |store, cx| {
        store.add_node_link(
            RoomId::new(2),
            emberhut_api::node::LinkKind::Informs,
            Some("Notify API".to_owned()),
            cx,
        );
    });
    cx.run_until_parked();
    assert!(store.read_with(cx, |store, _| store.node_problem().is_some()));

    // Succeeding add_node_link creates link id=1 and clicking `link-open-1` switches room + closes drawer.
    store.update(cx, |store, cx| {
        store.add_node_link(
            RoomId::new(2),
            emberhut_api::node::LinkKind::RelatesTo,
            None,
            cx,
        );
    });
    cx.run_until_parked();
    assert_eq!(store.read_with(cx, |store, _| store.node_links().len()), 1);

    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("link-open-1", cx);
    })
    .unwrap();
    assert_eq!(store.read_with(cx, |store, _| store.room()), RoomId::new(2));
    window
        .read_with(cx, |view, _| {
            assert!(view.node_details.is_none());
        })
        .unwrap();
}

#[gpui_kit::test]
fn rollup_messages_do_not_fold_into_event_batches_and_thread_chip_switches_room(
    cx: &mut TestAppContext,
) {
    let (_backend, store, window) = open_chat(cx);
    let event_before = message_at(
        1,
        "2026-11-30T08:00:00Z",
        json!({ "event": true, "text": "- [checkin] morning" }),
    );
    let key = format!("{}12", crate::wire::TASK_KEY_PREFIX);
    let rollup = message_at(
        2,
        "2026-11-30T08:01:00Z",
        json!({
            "event": true,
            "text": format!("{key} done (Refactor storage): Schema migrated cleanly."),
            "rollup": {
                "room": 42,
                "task": 12,
                "key": key,
                "title": "Refactor storage",
                "trigger": "done"
            },
            "refs": [{
                "kind": "thread",
                "label": key,
                "task": 12,
                "title": "Refactor storage",
                "room": 42,
                "trigger": "done"
            }]
        }),
    );
    let event_after = message_at(
        3,
        "2026-11-30T08:02:00Z",
        json!({ "event": true, "text": "- [note] later event" }),
    );
    let chat = [event_before, rollup, event_after];
    let now = jiff::Timestamp::now().to_zoned_datetime(jiff::tz::TimeZone::UTC);
    assert!(matches!(Item::at(&chat, 0, &now), Item::Events { run, .. } if run.len() == 1));
    assert!(matches!(Item::at(&chat, 1, &now), Item::Message { .. }));
    assert!(matches!(Item::at(&chat, 2, &now), Item::Events { run, .. } if run.len() == 1));

    store.update(cx, |store, cx| {
        store.take_state_for_tests(
            state(json!({
                "room": 1,
                "rooms": [
                    room(1, json!({"name": "Main"})),
                    room(42, json!({"name": "Refactor storage", "task": 12, "parent": 1, "anchor": 1}))
                ],
                "chat": chat,
            })),
            cx,
        );
    });

    cx.update_window(window.into(), |_, window, cx| {
        window.render_frame(cx);
        window.click("ref-2-0", cx);
    })
    .unwrap();
    assert_eq!(
        store.read_with(cx, |store, _| store.room()),
        RoomId::new(42)
    );
}
