//! `GET /api/rooms/{id}/target`: a room's target, what it runs on and the huts to choose from;
//! `POST`'s body.

use opensecond_api::room_target::{RoomTarget, RoomTargetChange, RoomTargetPage};

use crate::support::{assert_round_trip, fixture, from_value, with_unknown_fields};

#[test]
fn reads_a_pinned_room() {
    let page: RoomTargetPage = assert_round_trip("room_target.json");
    let pinned = page.target.pinned().unwrap();
    assert_eq!(pinned.machine.as_str(), "workstation");
    assert!(pinned.worktree);
    assert!(page.current.own && page.current.online && !page.current.waiting);
    assert_eq!(page.huts.len(), 2);
    assert!(page.huts[0].acp && !page.huts[1].acp && !page.huts[1].online);
    assert_eq!(page.unavailable[0].model, "claude-opus-5-5");
}

#[test]
fn reads_main_which_can_t_be_pinned() {
    let page: RoomTargetPage = assert_round_trip("room_target_main.json");
    assert_eq!(page.target, RoomTarget::Auto);
    assert!(!page.pinnable);
    assert_eq!(page.current.label, "Server");
    assert!(page.current.machine.is_none());
}

#[test]
fn tolerates_unknown_fields() {
    let mut body = fixture("room_target.json");
    with_unknown_fields(&mut body);
    let page: RoomTargetPage = from_value(body);
    assert_eq!(page.huts.len(), 2);
}

#[test]
fn a_change_writes_only_what_it_says() {
    let back = RoomTargetChange {
        target: Some(RoomTarget::Auto),
        server_once: false,
    };
    assert_eq!(
        serde_json::to_value(&back).unwrap(),
        serde_json::json!({ "target": "auto" })
    );
    let once = RoomTargetChange {
        target: None,
        server_once: true,
    };
    assert_eq!(
        serde_json::to_value(&once).unwrap(),
        serde_json::json!({ "serverOnce": true })
    );
}
