//! `State.roomContext`, `Live.context`, `State.showContextIndicator`, and `room_context` SSE
//! contract.

use opensecond_api::ids::RoomId;
use opensecond_api::live::Live;
use opensecond_api::room_context::{ROOM_CONTEXT_EVENT, RoomContextEvent, RoomContextUsage};
use opensecond_api::settings::{SettingsAction, SettingsRequest};
use opensecond_api::time::Timestamp;
use serde_json::json;

use crate::support::{assert_round_trip, fixture, from_value, with_unknown_fields};

#[test]
fn reads_and_round_trips_room_context_event() {
    assert_eq!(ROOM_CONTEXT_EVENT, "room_context");
    let event: RoomContextEvent = assert_round_trip("room_context.json");
    assert_eq!(event.room, RoomId::new(2));
    let ctx = event.context.expect("present in fixture");
    assert_eq!(ctx.used_tokens, 45_143);
    assert_eq!(ctx.max_tokens, 200_000);
    assert_eq!(ctx.percent, 23);
    assert_eq!(ctx.input_tokens, Some(2));
    assert_eq!(ctx.cache_read_tokens, Some(11_768));
    assert_eq!(ctx.cache_write_tokens, Some(33_373));
    assert_eq!(ctx.model.as_deref(), Some("claude-opus-5-5"));
    assert!(!ctx.estimated);
    assert_eq!(
        ctx.compacted_at,
        Some(Timestamp::from("2026-11-24T21:40:00.000Z".to_owned()))
    );
    assert_eq!(
        ctx.updated_at,
        Timestamp::from("2026-11-24T21:50:00.000Z".to_owned())
    );
}

#[test]
fn reset_event_serializes_null_context_and_tolerates_unknown_fields() {
    let mut body = fixture("room_context.json");
    with_unknown_fields(&mut body);
    let parsed: RoomContextEvent = from_value(body);
    assert_eq!(parsed.room, RoomId::new(2));

    let reset = RoomContextEvent {
        room: RoomId::new(4),
        context: None,
    };
    let encoded = serde_json::to_value(&reset).unwrap();
    assert_eq!(encoded, json!({ "room": 4, "context": null }));
    assert_eq!(from_value::<RoomContextEvent>(encoded), reset);
}

#[test]
fn live_carries_optional_context_and_settings_serializes_indicator_toggle() {
    let usage = RoomContextUsage {
        used_tokens: 14_388,
        max_tokens: 1_000_000,
        percent: 1,
        input_tokens: None,
        cache_read_tokens: None,
        cache_write_tokens: None,
        model: Some("gemini-pro-orchestrator-neon".to_owned()),
        estimated: false,
        compacted_at: None,
        updated_at: Timestamp::from("2026-12-03T12:00:00.000Z".to_owned()),
    };
    let live = Live {
        text: "Working".to_owned(),
        doing: Some("Thinking".to_owned()),
        context: Some(usage),
        ..Live::default()
    };
    let encoded = serde_json::to_value(&live).unwrap();
    assert_eq!(encoded["context"]["usedTokens"], json!(14_388));
    assert_eq!(encoded["context"]["maxTokens"], json!(1_000_000));
    assert_eq!(from_value::<Live>(encoded), live);

    let req = SettingsRequest::from(SettingsAction::ShowContextIndicator(false));
    assert_eq!(
        serde_json::to_value(&req).unwrap(),
        json!({ "showContextIndicator": false })
    );
}
