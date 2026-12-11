//! Sideways node links, node cards, and roll-up message metadata contract tests.

use opensecond_api::chat::{ChatMessage, RefKind};
use opensecond_api::ids::{RoomId, TaskId};
use opensecond_api::node::{
    DropNodeLinkReply, LinkDirection, LinkKind, NodeCard, NodeCardResponse, NodeLinksResponse,
    RollupTrigger, SetNodeCardRequest, SetNodeLinkReply, SetNodeLinkRequest,
};
use opensecond_api::paths;
use opensecond_api::state::State;

use crate::support::{assert_round_trip, fixture, from_value, with_unknown_fields};

#[test]
fn card_and_link_responses_round_trip_and_tolerate_unknown_fields() {
    let card_resp: NodeCardResponse = assert_round_trip("node_card_response.json");
    assert_eq!(card_resp.room, RoomId::new(2));
    assert!(card_resp.card.is_some());

    let links_resp: NodeLinksResponse = assert_round_trip("node_links_response.json");
    assert_eq!(links_resp.room, RoomId::new(2));
    assert_eq!(links_resp.links.len(), 1);
    assert_eq!(links_resp.links[0].kind, LinkKind::DependsOn);
    assert_eq!(links_resp.links[0].direction, LinkDirection::Outgoing);
    assert_eq!(links_resp.links[0].peer_task, Some(TaskId::new(42)));

    let msg: ChatMessage = assert_round_trip("rollup_message.json");
    assert!(msg.event);
    assert_eq!(msg.refs[0].kind, RefKind::Thread);
    assert_eq!(msg.refs[0].room, Some(RoomId::new(5)));
    assert_eq!(msg.refs[0].trigger, Some(RollupTrigger::Done));
    let rollup = msg.rollup.as_ref().unwrap();
    assert_eq!(rollup.room, RoomId::new(5));
    assert_eq!(rollup.trigger, RollupTrigger::Done);

    let mut raw = fixture("node_links_response.json");
    with_unknown_fields(&mut raw);
    let parsed: NodeLinksResponse = from_value(raw);
    assert_eq!(parsed.links[0].id, 7);

    let link = links_resp.links[0].clone();
    let reply = SetNodeLinkReply { ok: true, link };
    let val = serde_json::to_value(&reply).unwrap();
    assert_eq!(val["ok"], true);
    let back: SetNodeLinkReply = from_value(val);
    assert_eq!(back.link.peer, RoomId::new(5));

    let drop_reply: DropNodeLinkReply = from_value(serde_json::json!({ "ok": true }));
    assert!(drop_reply.ok);
}

#[test]
fn state_accepts_optional_node_card_and_links() {
    let state: State = from_value(serde_json::json!({
        "room": 2,
        "rooms": [],
        "on": true,
        "busy": false,
        "live": null,
        "unread": false,
        "pending": 0,
        "chat": [],
        "earlier": false,
        "nodeCard": {
            "room": 2,
            "summary": "Goal: ship cursor pagination",
            "updatedAt": "2026-11-30T08:15:00.000Z"
        },
        "nodeLinks": [{
            "id": 7,
            "from": 2,
            "to": 5,
            "peer": 5,
            "peerName": "Schema migration",
            "kind": "informs",
            "direction": "outgoing",
            "createdAt": "2026-11-30T08:00:00.000Z",
            "updatedAt": "2026-11-30T08:10:00.000Z"
        }]
    }));
    let card: NodeCard = state.node_card.unwrap();
    assert_eq!(card.room, RoomId::new(2));
    assert_eq!(state.node_links.len(), 1);
    assert_eq!(state.node_links[0].kind, LinkKind::Informs);

    let set_req = SetNodeCardRequest {
        summary: "Updated card".to_owned(),
    };
    assert_eq!(
        serde_json::to_value(&set_req).unwrap(),
        serde_json::json!({ "summary": "Updated card" })
    );
    let link_req = SetNodeLinkRequest {
        to: RoomId::new(5),
        kind: LinkKind::RelatesTo,
        note: None,
    };
    assert_eq!(
        serde_json::to_value(&link_req).unwrap(),
        serde_json::json!({ "to": 5, "kind": "relates_to" })
    );

    assert_eq!(paths::room_card(RoomId::new(2)), "/api/rooms/2/card");
    assert_eq!(paths::room_links(RoomId::new(2)), "/api/rooms/2/links");
    assert_eq!(paths::room_link(RoomId::new(2), 7), "/api/rooms/2/links/7");
}
