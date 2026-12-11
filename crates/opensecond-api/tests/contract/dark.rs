//! The Dark room: its pages, requests, answers and stream events.

use opensecond_api::dark::{DarkEvent, DarkRequest, DarkRole, DarkRoom};
use opensecond_api::ids::DarkMessageId;

use crate::support::{assert_round_trip, fixture, from_value, with_unknown_fields};

#[test]
fn reads_the_dark_room() {
    let room: DarkRoom = assert_round_trip("dark.json");
    assert_eq!(
        room.place.as_deref(),
        Some("DeepSeek V4.1 Flash on Cloudflare")
    );
    assert_eq!(room.chat[1].role, DarkRole::Assistant);
    let request: DarkRequest = assert_round_trip("dark_request.json");
    assert!(request.text.ends_with("dog?"));
    let done: DarkEvent = assert_round_trip("dark_done.json");
    assert_eq!(done.done.unwrap().id, DarkMessageId::new(4));
    let delta: DarkEvent = from_value(serde_json::json!({ "delta": "Bis" }));
    assert_eq!(delta.delta.as_deref(), Some("Bis"));
    assert!(delta.done.is_none() && delta.error.is_none() && delta.thinking.is_none());
}

#[test]
fn the_dark_room_of_an_older_server_has_no_place() {
    let mut body = fixture("dark.json");
    body.as_object_mut().unwrap().remove("where");
    with_unknown_fields(&mut body);
    assert!(from_value::<DarkRoom>(body).place.is_none());
}
