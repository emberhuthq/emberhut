//! History pages and joining them into a held chat.

use emberhut_api::chat::{ChatPage, FileKind, join};
use emberhut_api::ids::{MessageId, TaskId};

use crate::support::{assert_round_trip, fixture, from_value, read, with_unknown_fields};

#[test]
fn a_history_page_round_trips() {
    let page: ChatPage = assert_round_trip("history.json");
    assert_eq!(page.chat.len(), 2);
    assert!(!page.is_full());
    let report = &page.chat[1];
    assert!(report.files[0].is_html());
    assert_eq!(report.files[0].kind, FileKind::File);
    assert_eq!(report.refs[0].task, Some(TaskId::new(12)));
    assert_eq!(report.refs[0].name.as_deref(), Some("report.html"));
}

#[test]
fn a_history_page_tolerates_unknown_fields() {
    let mut body = fixture("history.json");
    with_unknown_fields(&mut body);
    assert_eq!(
        from_value::<ChatPage>(body),
        read::<ChatPage>("history.json")
    );
}

#[test]
fn an_earlier_page_joins_before_what_is_held() {
    let held = read::<emberhut_api::state::State>("state.json").chat;
    let page: ChatPage = read("history.json");
    let joined = join(&held, &page.chat);
    let ids: Vec<MessageId> = joined.iter().map(|m| m.id).collect();
    assert_eq!(ids, [38, 39, 40, 41, 42].map(MessageId::new));
}

#[test]
fn chat_message_pinned_field_and_pin_reply_round_trip() {
    use emberhut_api::chat::{ChatFile, ChatMessage, PinMessageReply, PinnedMessage};
    use emberhut_api::ids::RoomId;
    use emberhut_api::paths;
    use emberhut_api::time::Timestamp;
    use serde_json::json;

    assert_eq!(
        paths::message_pin(MessageId::new(42)),
        "/api/messages/42/pin"
    );

    let msg_default: ChatMessage = from_value(json!({
        "id": 10,
        "mine": true,
        "text": "hello",
        "time": "1m",
        "at": "2026-11-24T21:57:53.000Z"
    }));
    assert!(!msg_default.pinned);
    let encoded_default = serde_json::to_value(&msg_default).unwrap();
    assert!(encoded_default.get("pinned").is_none());

    let msg_pinned = ChatMessage {
        pinned: true,
        ..msg_default
    };
    let encoded_pinned = serde_json::to_value(&msg_pinned).unwrap();
    assert_eq!(encoded_pinned["pinned"], json!(true));
    assert_eq!(from_value::<ChatMessage>(encoded_pinned), msg_pinned);

    let reply = PinMessageReply {
        ok: true,
        room: RoomId::new(2),
        pinned: vec![PinnedMessage {
            id: MessageId::new(10),
            mine: true,
            at: Timestamp::new("2026-11-24T21:57:53.000Z"),
            pinned_at: Timestamp::new("2026-11-24T21:58:10.000Z"),
            text: "hello".to_owned(),
            file: Some(ChatFile {
                name: "diagram.png".to_owned(),
                url: "/uploads/diagram.png".to_owned(),
                kind: FileKind::Image,
                path: None,
            }),
        }],
    };
    let reply_json = serde_json::to_value(&reply).unwrap();
    assert!(reply_json["pinned"][0].get("pinnedAt").is_some());
    assert_eq!(from_value::<PinMessageReply>(reply_json), reply);
}
