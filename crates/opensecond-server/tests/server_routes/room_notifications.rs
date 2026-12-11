//! Per-room notification preferences (`GET`/`PATCH /api/rooms/{id}/notifications`),
//! `/api/state` and `/api/live` SSE sync, validation, mute/expiry/important filtering,
//! preview redaction, and APNs/FCM payload enrichment.
#![expect(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "integration tests assert HTTP, SSE, and push responses directly"
)]

use std::time::Duration;

use axum::body::Body;
use http_body_util::BodyExt as _;
use jiff::{SignedDuration, Timestamp};
use opensecond_api::error::ErrorBody;
use opensecond_api::paths;
use opensecond_api::room_notifications::{
    NotificationMode, NotificationPreview, NotificationPriority, NotificationSound,
    ROOM_NOTIFICATIONS_EVENT, RoomNotificationIcon, RoomNotificationPage, RoomNotificationsEvent,
};
use opensecond_api::state::State;
use opensecond_core::RoomId;
use opensecond_core::push::{Alert, ApnsDevice, ApnsEnv};
use opensecond_core::room_notifications::{
    NotificationImportance, NotificationMode as CoreMode, NotificationPreview as CorePreview,
    NotificationPriority as CorePriority, NotificationSound as CoreSound,
    RoomNotificationIcon as CoreIcon, RoomNotificationPrefs as CorePrefs,
};
use opensecond_core::session::Session;
use opensecond_db::Database;
use opensecond_server::config::AuthMode;
use opensecond_server::services::push::{apns, fcm};
use serde_json::{Value, json};

use crate::common::{Call, TestApp};
use crate::fake_push::FakePush;

fn api_room_id(room: RoomId) -> opensecond_api::ids::RoomId {
    opensecond_api::ids::RoomId::from(room.get())
}

async fn next_sse_event(body: &mut Body, buffer: &mut String) -> (Option<String>, String) {
    loop {
        if let Some(end) = buffer.find("\n\n") {
            let block: String = buffer.drain(..end + 2).collect();
            let mut event_name = None;
            let mut data_lines = Vec::new();
            for line in block.lines() {
                if let Some(name) = line.strip_prefix("event: ") {
                    event_name = Some(name.to_owned());
                } else if let Some(data) = line.strip_prefix("data: ") {
                    data_lines.push(data);
                }
            }
            if event_name.is_none() && data_lines.is_empty() {
                continue;
            }
            return (event_name, data_lines.join("\n"));
        }
        let frame = tokio::time::timeout(Duration::from_secs(5), body.frame())
            .await
            .expect("SSE event within 5s")
            .expect("SSE stream open")
            .expect("SSE frame");
        if let Ok(chunk) = frame.into_data() {
            buffer.push_str(std::str::from_utf8(&chunk).unwrap());
        }
    }
}

async fn send_reply(
    app: &TestApp,
    session: &Session,
    room: RoomId,
    assistant_text: &str,
    user_text: &str,
) {
    app.assistant.answers(&[], Some(assistant_text));
    assert_eq!(
        app.call(
            Call::post(paths::TALK)
                .token(session)
                .json(&json!({ "room": room.get(), "text": user_text })),
        )
        .await
        .status,
        200
    );
    app.settle().await;
}

#[tokio::test]
pub(crate) async fn get_and_patch_persist_validate_and_sync_state_and_sse() {
    let app = TestApp::new().await;
    let db = Database::connect(&app.url).await.unwrap();
    let ops = db.rooms().create("Ops", app.clock_now()).await.unwrap();
    let route = paths::room_notifications(api_room_id(ops.id));

    assert_auth_and_error_cases(&app, &route).await;

    let session = app.sign_in().await;
    assert_route_id_errors(&app, &session).await;

    let patched = assert_patch_syncs_state_and_sse(&app, &session, ops.id, &route).await;
    assert_partial_patch_and_validation_errors(&app, &session, &route, &patched).await;
    assert_geometry_icon_round_trips(&app, &session, &route).await;
}

async fn assert_geometry_icon_round_trips(app: &TestApp, session: &Session, route: &str) {
    let mono: RoomNotificationPage = app
        .call(Call::patch(route).token(session).json(&json!({
            "icon": { "kind": "geometry", "shape": " Orbit " }
        })))
        .await
        .read_as();
    assert_eq!(
        mono.notifications.icon,
        Some(RoomNotificationIcon::Geometry {
            shape: "orbit".to_owned(),
            color: None,
        })
    );
    let wire = serde_json::to_value(&mono.notifications).unwrap();
    assert_eq!(
        wire["icon"],
        json!({ "kind": "geometry", "shape": "orbit" })
    );

    let tinted: RoomNotificationPage = app
        .call(Call::patch(route).token(session).json(&json!({
            "icon": { "kind": "geometry", "shape": "hex", "color": "#5b74a8" }
        })))
        .await
        .read_as();
    assert_eq!(
        tinted.notifications.icon,
        Some(RoomNotificationIcon::Geometry {
            shape: "hex".to_owned(),
            color: Some("#5B74A8".to_owned()),
        })
    );
    let reloaded: RoomNotificationPage = app.call(Call::get(route).token(session)).await.read_as();
    assert_eq!(reloaded.notifications.icon, tinted.notifications.icon);

    for body in [
        json!({ "icon": { "kind": "geometry", "shape": "circle" } }),
        json!({ "icon": { "kind": "geometry", "shape": "" } }),
        json!({ "icon": { "kind": "geometry", "shape": "hex", "color": "teal" } }),
        json!({ "icon": { "kind": "geometry" } }),
    ] {
        let resp = app
            .call(Call::patch(route).token(session).json(&body))
            .await;
        assert_eq!(
            resp.status, 400,
            "expected 400 for {body}, got {}",
            resp.text
        );
    }
    let still: RoomNotificationPage = app.call(Call::get(route).token(session)).await.read_as();
    assert_eq!(still.notifications.icon, tinted.notifications.icon);
}

async fn assert_auth_and_error_cases(app: &TestApp, route: &str) {
    assert_eq!(app.call(Call::get(route)).await.status, 401);
    assert_eq!(
        app.call(Call::patch(route).json(&json!({ "mode": "muted" })))
            .await
            .status,
        401
    );

    let report = TestApp::with_mode(AuthMode::Report).await;
    let main_route = paths::room_notifications(api_room_id(RoomId::MAIN));
    assert_eq!(report.call(Call::get(&main_route)).await.status, 200);
    assert_eq!(
        report
            .call(Call::patch(&main_route).json(&json!({ "mode": "muted" })))
            .await
            .status,
        401
    );
}

async fn assert_route_id_errors(app: &TestApp, session: &Session) {
    assert_eq!(
        app.call(Call::get("/api/rooms/0/notifications").token(session))
            .await
            .status,
        400
    );
    assert_eq!(
        app.call(
            Call::patch("/api/rooms/abc/notifications")
                .token(session)
                .json(&json!({ "mode": "muted" })),
        )
        .await
        .status,
        400
    );
    assert_eq!(
        app.call(Call::get("/api/rooms/999999/notifications").token(session))
            .await
            .status,
        404
    );
    assert_eq!(
        app.call(
            Call::patch("/api/rooms/999999/notifications")
                .token(session)
                .json(&json!({ "mode": "muted" })),
        )
        .await
        .status,
        404
    );
}

async fn assert_patch_syncs_state_and_sse(
    app: &TestApp,
    session: &Session,
    room: RoomId,
    route: &str,
) -> RoomNotificationPage {
    let initial: RoomNotificationPage = app.call(Call::get(route).token(session)).await.read_as();
    assert_eq!(initial.room, api_room_id(room));
    assert!(initial.notifications.is_default());
    assert_eq!(initial.effective_mode, NotificationMode::All);
    assert_eq!(initial.updated_at, None);

    let state_before: State = app
        .call(
            Call::get(paths::STATE)
                .query(&format!("room={}", room.get()))
                .token(session),
        )
        .await
        .read_as();
    assert_eq!(state_before.room_notifications, None);
    assert!(
        state_before
            .rooms
            .iter()
            .all(|row| row.notifications.is_none())
    );

    let sse_response = app
        .send(
            Call::get(paths::LIVE)
                .query(&format!("v=2&room={}", room.get()))
                .token(session)
                .request(),
        )
        .await;
    assert_eq!(sse_response.status(), 200);
    let mut sse_body = sse_response.into_body();
    let mut sse_buf = String::new();
    let (snap_name, _) = next_sse_event(&mut sse_body, &mut sse_buf).await;
    assert_eq!(snap_name.as_deref(), Some("snapshot"));

    let patched: RoomNotificationPage = app
        .call(Call::patch(route).token(session).json(&json!({
            "mode": "important",
            "priority": "time_sensitive",
            "sound": "chime",
            "preview": "room_only",
            "customTitle": "  Ops   Alerts  ",
            "icon": { "kind": "badge", "glyph": "🔥", "color": "#e0501e" }
        })))
        .await
        .read_as();
    assert_eq!(patched.notifications.mode, NotificationMode::Important);
    assert_eq!(
        patched.notifications.priority,
        NotificationPriority::TimeSensitive
    );
    assert_eq!(patched.notifications.sound, NotificationSound::Chime);
    assert_eq!(patched.notifications.preview, NotificationPreview::RoomOnly);
    assert_eq!(
        patched.notifications.custom_title.as_deref(),
        Some("Ops Alerts")
    );
    assert_eq!(
        patched.notifications.icon,
        Some(RoomNotificationIcon::Badge {
            glyph: "🔥".to_owned(),
            color: "#E0501E".to_owned(),
        })
    );
    assert_eq!(patched.effective_mode, NotificationMode::Important);
    assert!(patched.updated_at.is_some());

    let (ev_name, ev_data) = next_sse_event(&mut sse_body, &mut sse_buf).await;
    assert_eq!(ev_name.as_deref(), Some(ROOM_NOTIFICATIONS_EVENT));
    let event: RoomNotificationsEvent = serde_json::from_str(&ev_data).unwrap();
    assert_eq!(event.room, api_room_id(room));
    assert_eq!(event.notifications, patched.notifications);
    assert_eq!(event.effective_mode, NotificationMode::Important);

    let state_after: State = app
        .call(
            Call::get(paths::STATE)
                .query(&format!("room={}", room.get()))
                .token(session),
        )
        .await
        .read_as();
    assert_eq!(
        state_after.room_notifications,
        Some(patched.notifications.clone())
    );
    let ops_row = state_after
        .rooms
        .iter()
        .find(|row| row.id == api_room_id(room))
        .unwrap();
    assert_eq!(ops_row.notifications, Some(patched.notifications.clone()));
    patched
}

async fn assert_partial_patch_and_validation_errors(
    app: &TestApp,
    session: &Session,
    route: &str,
    patched: &RoomNotificationPage,
) {
    let reloaded: RoomNotificationPage = app.call(Call::get(route).token(session)).await.read_as();
    assert_eq!(reloaded.notifications, patched.notifications);

    let partial: RoomNotificationPage = app
        .call(Call::patch(route).token(session).json(&json!({
            "sound": "ember",
            "customTitle": null,
            "icon": { "kind": "image", "path": "avatars/ops.png" }
        })))
        .await
        .read_as();
    assert_eq!(partial.notifications.mode, NotificationMode::Important);
    assert_eq!(partial.notifications.sound, NotificationSound::Ember);
    assert_eq!(partial.notifications.custom_title, None);
    assert_eq!(
        partial.notifications.icon,
        Some(RoomNotificationIcon::Image {
            path: "avatars/ops.png".to_owned(),
        })
    );

    let invalid_bodies = [
        json!({ "mode": "always" }),
        json!({ "priority": "critical" }),
        json!({ "sound": "gong" }),
        json!({ "preview": "snippet" }),
        json!({ "mutedUntil": -10 }),
        json!({ "customTitle": "x".repeat(81) }),
        json!({ "customTitle": "line1\nline2" }),
        json!({ "icon": { "kind": "badge", "glyph": "   ", "color": "#112233" } }),
        json!({ "icon": { "kind": "badge", "glyph": "ABCDE", "color": "#112233" } }),
        json!({ "icon": { "kind": "badge", "glyph": "🔥", "color": "red" } }),
        json!({ "icon": { "kind": "badge", "glyph": "🔥", "color": "#FFF" } }),
        json!({ "icon": { "kind": "image", "path": "../secrets.png" } }),
        json!({ "icon": { "kind": "image", "path": "/etc/passwd.png" } }),
        json!({ "icon": { "kind": "image", "path": "avatars/../ops.png" } }),
        json!({ "icon": { "kind": "image", "path": "https://example.com/a.png" } }),
        json!({ "icon": { "kind": "image", "path": "avatars/notes.txt" } }),
        json!({ "icon": { "kind": "image", "path": "avatars/a\\b.png" } }),
        json!({ "icon": { "kind": "image", "path": "avatars/%2e%2e/a.png" } }),
    ];
    for body in invalid_bodies {
        let resp = app
            .call(Call::patch(route).token(session).json(&body))
            .await;
        assert_eq!(
            resp.status, 400,
            "expected 400 for {body}, got {}",
            resp.text
        );
        let err = resp.read_as::<ErrorBody>();
        assert!(!err.error.is_empty(), "{body}");
    }

    let still: RoomNotificationPage = app.call(Call::get(route).token(session)).await.read_as();
    assert_eq!(still.notifications, partial.notifications);
}

#[tokio::test]
async fn push_dispatch_enforces_mute_expiry_important_only_and_previews() {
    let (apns, fcm, senders) = FakePush::pair();
    let app = TestApp::with_push(AuthMode::Enforce, senders).await;
    let session = app.sign_in().await;
    register_push_devices(&app, &session).await;

    let db = Database::connect(&app.url).await.unwrap();
    let ops = db.rooms().create("Ops", app.clock_now()).await.unwrap();
    let route = paths::room_notifications(api_room_id(ops.id));

    assert_mute_and_expiry_dispatch(&app, &session, &route, ops.id, &apns, &fcm).await;
    assert_important_and_preview_dispatch(&app, &session, &route, ops.id, &apns, &fcm).await;
}

async fn register_push_devices(app: &TestApp, session: &Session) {
    assert_eq!(
        app.call(
            Call::post(paths::DEVICES)
                .token(session)
                .json(&json!({ "token": "a".repeat(64) })),
        )
        .await
        .status,
        200
    );
    assert_eq!(
        app.call(
            Call::post(paths::DEVICES).token(session).json(
                &json!({ "token": format!("phone:{}", "x".repeat(40)), "platform": "android" })
            )
        )
        .await
        .status,
        200
    );
}

async fn assert_mute_and_expiry_dispatch(
    app: &TestApp,
    session: &Session,
    route: &str,
    room: RoomId,
    apns: &FakePush,
    fcm: &FakePush,
) {
    assert_eq!(
        app.call(
            Call::patch(route)
                .token(session)
                .json(&json!({ "mode": "muted" })),
        )
        .await
        .status,
        200
    );
    send_reply(app, session, room, "Reply while muted", "Hello").await;
    app.state
        .talk()
        .alert(room, "Alert while muted", "Check")
        .await;
    assert_eq!(apns.sent().len(), 0);
    assert_eq!(fcm.sent().len(), 0);

    let until = app.clock_now().as_second() + 120;
    assert_eq!(
        app.call(
            Call::patch(route)
                .token(session)
                .json(&json!({ "mode": "muted", "mutedUntil": until })),
        )
        .await
        .status,
        200
    );
    send_reply(app, session, room, "Still snoozed", "Check 1").await;
    assert_eq!(apns.sent().len(), 0);

    app.clock.advance(SignedDuration::from_secs(121));
    let expired_page: RoomNotificationPage =
        app.call(Call::get(route).token(session)).await.read_as();
    assert_eq!(expired_page.effective_mode, NotificationMode::All);

    send_reply(app, session, room, "After expiry", "Check 2").await;
    assert_eq!(apns.sent().len(), 1);
    assert_eq!(fcm.sent().len(), 1);

    let future = app.clock_now().as_second() + 600;
    app.call(
        Call::patch(route)
            .token(session)
            .json(&json!({ "mode": "muted", "mutedUntil": future })),
    )
    .await;
    let unmuted: RoomNotificationPage = app
        .call(
            Call::patch(route)
                .token(session)
                .json(&json!({ "mode": "all" })),
        )
        .await
        .read_as();
    assert_eq!(unmuted.notifications.muted_until, None);
    assert_eq!(unmuted.effective_mode, NotificationMode::All);
}

async fn assert_important_and_preview_dispatch(
    app: &TestApp,
    session: &Session,
    route: &str,
    room: RoomId,
    apns: &FakePush,
    fcm: &FakePush,
) {
    assert_eq!(
        app.call(
            Call::patch(route)
                .token(session)
                .json(&json!({ "mode": "important" })),
        )
        .await
        .status,
        200
    );
    send_reply(app, session, room, "Routine reply", "Routine").await;
    let report = app
        .state
        .push()
        .notify_room(
            room,
            "Info",
            "Background note",
            NotificationImportance::Normal,
        )
        .await;
    assert_eq!(report.delivered, 0);
    assert_eq!(apns.sent().len(), 1);

    assert!(
        app.state
            .talk()
            .alert(room, "Needs you", "Approve deploy")
            .await
    );
    assert_eq!(apns.sent().len(), 2);
    assert_eq!(fcm.sent().len(), 2);

    assert_eq!(
        app.call(
            Call::patch(route)
                .token(session)
                .json(&json!({ "mode": "all", "preview": "full", "customTitle": "Deploy Bot" })),
        )
        .await
        .status,
        200
    );
    send_reply(app, session, room, "**Shipped** v2", "Ship?").await;
    let full_alert = apns.sent().pop().unwrap().1;
    assert_eq!(full_alert.title(), "Deploy Bot");
    assert_eq!(full_alert.body(), "Shipped v2");
    assert_eq!(full_alert.room_name(), Some("Deploy Bot"));

    assert_eq!(
        app.call(
            Call::patch(route)
                .token(session)
                .json(&json!({ "preview": "room_only" })),
        )
        .await
        .status,
        200
    );
    send_reply(app, session, room, "Secret detail", "Update?").await;
    let room_only_alert = apns.sent().pop().unwrap().1;
    assert_eq!(room_only_alert.title(), "Deploy Bot");
    assert_eq!(room_only_alert.body(), "New message");
    assert_eq!(room_only_alert.room_name(), Some("Deploy Bot"));

    assert_eq!(
        app.call(
            Call::patch(route)
                .token(session)
                .json(&json!({ "preview": "hidden" })),
        )
        .await
        .status,
        200
    );
    send_reply(app, session, room, "Top secret", "Ping").await;
    let hidden_alert = apns.sent().pop().unwrap().1;
    assert_eq!(hidden_alert.title(), "OpenSecond");
    assert_eq!(hidden_alert.body(), "New message");
    assert_eq!(hidden_alert.room_name(), None);
}

#[test]
fn apns_and_fcm_payloads_carry_enriched_room_metadata() {
    let now = Timestamp::from_second(1_800_000_000).unwrap();
    let room = RoomId::new(11);
    let device = ApnsDevice {
        token: "a".repeat(64),
        env: ApnsEnv::Sandbox,
    };

    assert_time_sensitive_badge_payloads(now, room, &device);
    assert_passive_silent_image_payloads(now, room, &device);
    assert_default_payloads(now, room);
}

fn assert_time_sensitive_badge_payloads(now: Timestamp, room: RoomId, device: &ApnsDevice) {
    let badge_prefs = CorePrefs {
        mode: CoreMode::All,
        muted_until: None,
        priority: CorePriority::TimeSensitive,
        sound: CoreSound::Chime,
        preview: CorePreview::Full,
        custom_title: Some("On-Call".to_owned()),
        icon: Some(CoreIcon::Badge {
            glyph: "🚨".to_owned(),
            color: "#B91C1C".to_owned(),
        }),
    };
    let alert =
        Alert::for_reply(&badge_prefs, None, room, Some("Ops"), "Page received", now).unwrap();

    let apns_payload = apns::payload(&alert);
    assert_eq!(apns_payload["aps"]["thread-id"], json!("room-11"));
    assert_eq!(
        apns_payload["aps"]["interruption-level"],
        json!("time-sensitive")
    );
    assert_eq!(apns_payload["aps"]["sound"], json!("chime.caf"));
    assert_eq!(apns_payload["aps"]["mutable-content"], json!(1));
    assert_eq!(apns_payload["room_id"], json!(11));
    assert_eq!(apns_payload["room_name"], json!("On-Call"));
    assert_eq!(
        apns_payload["room_icon"],
        json!({ "kind": "badge", "glyph": "🚨", "color": "#B91C1C" })
    );
    let req = apns::request(device, "ai.opensecond.example", "jwt", &apns_payload).unwrap();
    assert_eq!(req.headers()["apns-priority"], "10");

    let fcm_msg = fcm::message("fcm-token", &alert);
    let data = fcm_msg["message"]["data"].as_object().unwrap();
    assert!(data.values().all(Value::is_string), "{data:?}");
    assert_eq!(data["thread"], json!("room-11"));
    assert_eq!(data["group"], json!("room-11"));
    assert_eq!(data["room_id"], json!("11"));
    assert_eq!(data["room_name"], json!("On-Call"));
    assert_eq!(data["priority"], json!("time_sensitive"));
    assert_eq!(data["sound"], json!("chime"));
    assert_eq!(data["channel_id"], json!("opensecond_chime"));
    let parsed_icon: Value = serde_json::from_str(data["room_icon"].as_str().unwrap()).unwrap();
    assert_eq!(
        parsed_icon,
        json!({ "kind": "badge", "glyph": "🚨", "color": "#B91C1C" })
    );
    assert_eq!(fcm_msg["message"]["android"]["priority"], json!("high"));
    assert_eq!(
        fcm_msg["message"]["android"]["notification"]["tag"],
        json!("room-11")
    );
    assert_eq!(
        fcm_msg["message"]["android"]["notification"]["sound"],
        json!("chime")
    );
    assert_eq!(
        fcm_msg["message"]["android"]["notification"]["notification_priority"],
        json!("PRIORITY_MAX")
    );
}

fn assert_passive_silent_image_payloads(now: Timestamp, room: RoomId, device: &ApnsDevice) {
    let image_prefs = CorePrefs {
        mode: CoreMode::All,
        muted_until: None,
        priority: CorePriority::Passive,
        sound: CoreSound::Silent,
        preview: CorePreview::Full,
        custom_title: None,
        icon: Some(CoreIcon::Image {
            path: "avatars/garden.png".to_owned(),
        }),
    };
    let passive_alert = Alert::for_reply(
        &image_prefs,
        None,
        room,
        Some("Garden"),
        "Daily digest",
        now,
    )
    .unwrap();
    let passive_apns = apns::payload(&passive_alert);
    assert_eq!(passive_apns["aps"]["interruption-level"], json!("passive"));
    assert!(passive_apns["aps"].get("sound").is_none());
    assert_eq!(passive_apns["aps"]["mutable-content"], json!(1));
    assert_eq!(
        passive_apns["room_icon"],
        json!({ "kind": "image", "path": "avatars/garden.png" })
    );
    let passive_req = apns::request(device, "ai.opensecond.example", "jwt", &passive_apns).unwrap();
    assert_eq!(passive_req.headers()["apns-priority"], "5");

    let passive_fcm = fcm::message("fcm-token", &passive_alert);
    assert_eq!(
        passive_fcm["message"]["android"]["priority"],
        json!("normal")
    );
    assert_eq!(
        passive_fcm["message"]["android"]["notification"]["channel_id"],
        json!("opensecond_silent")
    );
    assert_eq!(
        passive_fcm["message"]["android"]["notification"]["notification_priority"],
        json!("PRIORITY_LOW")
    );
    assert!(
        passive_fcm["message"]["android"]["notification"]
            .get("sound")
            .is_none()
    );
}

fn assert_default_payloads(now: Timestamp, room: RoomId) {
    let default_alert = Alert::for_reply(
        &CorePrefs::default(),
        None,
        room,
        Some("Garden"),
        "Plain reply",
        now,
    )
    .unwrap();
    let default_apns = apns::payload(&default_alert);
    assert!(default_apns["aps"].get("mutable-content").is_none());
    assert!(default_apns.get("room_icon").is_none());
    assert_eq!(default_apns["aps"]["sound"], json!("default"));
    assert_eq!(default_apns["aps"]["interruption-level"], json!("active"));
}
