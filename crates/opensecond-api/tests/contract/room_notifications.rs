//! `GET /api/rooms/{id}/notifications`, `PATCH /api/rooms/{id}/notifications`,
//! `RoomRow.notifications`, `State.roomNotifications`, and `room_notifications` SSE contract.

use opensecond_api::ids::RoomId;
use opensecond_api::patch::Patch;
use opensecond_api::paths;
use opensecond_api::room_notifications::{
    NotificationMode, NotificationPreview, NotificationPriority, NotificationSound,
    ROOM_NOTIFICATIONS_EVENT, RoomNotificationIcon, RoomNotificationPage, RoomNotificationPatch,
    RoomNotificationPrefs, RoomNotificationsEvent,
};
use opensecond_api::state::State;
use opensecond_api::time::Timestamp;
use serde_json::json;

use crate::support::{assert_round_trip, fixture, from_value, read, with_unknown_fields};

#[test]
fn reads_and_round_trips_badge_room_notifications_page() {
    let page: RoomNotificationPage = assert_round_trip("room_notifications.json");
    assert_eq!(page.room, RoomId::new(2));
    assert_eq!(page.notifications.mode, NotificationMode::Important);
    assert_eq!(page.notifications.muted_until, None);
    assert_eq!(
        page.notifications.priority,
        NotificationPriority::TimeSensitive
    );
    assert_eq!(page.notifications.sound, NotificationSound::Chime);
    assert_eq!(page.notifications.preview, NotificationPreview::RoomOnly);
    assert_eq!(
        page.notifications.custom_title.as_deref(),
        Some("Production Ops")
    );
    assert_eq!(
        page.notifications.icon,
        Some(RoomNotificationIcon::Badge {
            glyph: "🔥".to_owned(),
            color: "#E0501E".to_owned(),
        })
    );
    assert_eq!(page.effective_mode, NotificationMode::Important);
}

#[test]
fn reads_and_round_trips_image_room_notifications_page() {
    let page: RoomNotificationPage = assert_round_trip("room_notifications_image.json");
    assert_eq!(page.room, RoomId::new(5));
    assert_eq!(page.notifications.mode, NotificationMode::Muted);
    assert_eq!(page.notifications.muted_until, Some(1_800_003_600));
    assert_eq!(page.notifications.priority, NotificationPriority::Passive);
    assert_eq!(page.notifications.sound, NotificationSound::Silent);
    assert_eq!(page.notifications.preview, NotificationPreview::Hidden);
    assert_eq!(page.notifications.custom_title, None);
    assert_eq!(
        page.notifications.icon,
        Some(RoomNotificationIcon::Image {
            path: "avatars/ops.png".to_owned(),
        })
    );
    assert_eq!(page.effective_mode, NotificationMode::Muted);
}

#[test]
fn reads_and_round_trips_geometry_room_notifications_page() {
    let page: RoomNotificationPage = assert_round_trip("room_notifications_geometry.json");
    assert_eq!(page.room, RoomId::new(7));
    assert_eq!(
        page.notifications.icon,
        Some(RoomNotificationIcon::Geometry {
            shape: "orbit".to_owned(),
            color: Some("#5B74A8".to_owned()),
        })
    );

    let mono: RoomNotificationIcon =
        serde_json::from_str(r#"{ "kind": "geometry", "shape": "hex" }"#).unwrap();
    assert_eq!(
        mono,
        RoomNotificationIcon::Geometry {
            shape: "hex".to_owned(),
            color: None,
        }
    );
    assert_eq!(
        serde_json::to_string(&mono).unwrap(),
        r#"{"kind":"geometry","shape":"hex"}"#
    );
}

#[test]
fn tolerates_unknown_fields_and_defaults_empty_prefs() {
    let mut body = fixture("room_notifications.json");
    with_unknown_fields(&mut body);
    let page: RoomNotificationPage = from_value(body);
    assert_eq!(page.room, RoomId::new(2));

    let empty: RoomNotificationPrefs = serde_json::from_str("{}").unwrap();
    assert_eq!(empty, RoomNotificationPrefs::default());
    assert!(empty.is_default());
    assert_eq!(empty.mode, NotificationMode::All);
    assert_eq!(empty.priority, NotificationPriority::Normal);
    assert_eq!(empty.sound, NotificationSound::Default);
    assert_eq!(empty.preview, NotificationPreview::Full);
}

#[test]
fn patch_supports_keep_clear_and_set() {
    let keep: RoomNotificationPatch = serde_json::from_str("{}").unwrap();
    assert_eq!(keep, RoomNotificationPatch::default());
    assert_eq!(serde_json::to_value(&keep).unwrap(), json!({}));

    let partial: RoomNotificationPatch = serde_json::from_value(json!({
        "mode": "important",
        "customTitle": null,
        "icon": { "kind": "badge", "glyph": "⚡", "color": "#2563EB" }
    }))
    .unwrap();
    assert_eq!(partial.mode, Some(NotificationMode::Important));
    assert_eq!(partial.muted_until, Patch::Keep);
    assert_eq!(partial.custom_title, Patch::Clear);
    assert_eq!(
        partial.icon,
        Patch::Set(RoomNotificationIcon::Badge {
            glyph: "⚡".to_owned(),
            color: "#2563EB".to_owned(),
        })
    );
    assert_eq!(
        serde_json::to_value(&partial).unwrap(),
        json!({
            "mode": "important",
            "customTitle": null,
            "icon": { "kind": "badge", "glyph": "⚡", "color": "#2563EB" }
        })
    );
}

#[test]
fn room_row_and_state_remain_backward_compatible_and_round_trip_notifications() {
    let older: State = read("state_older.json");
    assert_eq!(older.room_notifications, None);
    assert_eq!(older.rooms[0].notifications, None);

    let mut state: State = read("state.json");
    let custom = RoomNotificationPrefs {
        mode: NotificationMode::Important,
        sound: NotificationSound::Ember,
        preview: NotificationPreview::RoomOnly,
        custom_title: Some("Alerts".to_owned()),
        icon: Some(RoomNotificationIcon::Badge {
            glyph: "🔔".to_owned(),
            color: "#B83D0C".to_owned(),
        }),
        ..RoomNotificationPrefs::default()
    };
    state.rooms[1].notifications = Some(custom.clone());
    state.room_notifications = Some(custom.clone());
    let encoded = serde_json::to_value(&state).unwrap();
    assert!(encoded["rooms"][0].get("notifications").is_none());
    assert_eq!(
        encoded["rooms"][1]["notifications"]["sound"],
        json!("ember")
    );
    assert_eq!(encoded["roomNotifications"]["customTitle"], json!("Alerts"));
    let decoded: State = from_value(encoded);
    assert_eq!(decoded.rooms[1].notifications, Some(custom.clone()));
    assert_eq!(decoded.room_notifications, Some(custom));
}

#[test]
fn notification_event_and_paths_match_contract() {
    assert_eq!(ROOM_NOTIFICATIONS_EVENT, "room_notifications");
    assert_eq!(
        paths::room_notifications(RoomId::new(9)),
        "/api/rooms/9/notifications"
    );
    let event = RoomNotificationsEvent {
        room: RoomId::new(2),
        notifications: RoomNotificationPrefs::default(),
        effective_mode: NotificationMode::All,
        updated_at: Timestamp::new("2026-12-03T11:30:00.000Z"),
    };
    let encoded = serde_json::to_value(&event).unwrap();
    assert_eq!(encoded["effectiveMode"], json!("all"));
    assert_eq!(from_value::<RoomNotificationsEvent>(encoded), event);
}
