//! Cross-room same-task text heuristic is retired in favor of explicit node links and `node_read`.

use opensecond_core::RoomId;
use serde_json::json;

use crate::common::{TestApp, text};

#[tokio::test]
async fn cross_room_same_task_heuristic_is_retired_and_explicit_links_enable_node_read() {
    let app = TestApp::new().await;
    let db = opensecond_db::Database::connect(&app.url).await.unwrap();
    let atlas = db.rooms().create("Atlas", app.clock_now()).await.unwrap();
    let boreal = db.rooms().create("Boreal", app.clock_now()).await.unwrap();
    let talk = app.state.talk();
    app.assistant.answers(&[], Some("Noted, TASK-12 waits."));
    talk.talk(atlas.id, "Hold TASK-12 until Friday".to_owned(), None)
        .await
        .unwrap();
    app.settle().await;

    // Talking about TASK-12 in sibling Boreal or Main must not inject unlinked Atlas messages.
    talk.talk(boreal.id, "Ship TASK-12 today".to_owned(), None)
        .await
        .unwrap();
    app.settle().await;
    talk.talk(RoomId::MAIN, "Review TASK-12".to_owned(), None)
        .await
        .unwrap();
    app.settle().await;
    let turns = app.assistant.turns();
    assert_eq!(turns[1].prompt, "Ship TASK-12 today");
    assert_eq!(turns[2].prompt, "Review TASK-12");

    // Sibling Boreal cannot read Atlas without an explicit link.
    let denied = app
        .call_tool_in(
            boreal.id,
            "node_read",
            json!({ "target": atlas.id.get().to_string() }),
        )
        .await;
    assert_eq!(denied.is_error, Some(true));

    // Linking Boreal -> Atlas grants explicit read access.
    let linked = app
        .call_tool_in(
            boreal.id,
            "link_set",
            json!({
                "to": atlas.id.get().to_string(),
                "kind": "relates_to",
                "note": "Track TASK-12 blocker"
            }),
        )
        .await;
    assert_ne!(linked.is_error, Some(true), "{linked:?}");

    let allowed = app
        .call_tool_in(
            boreal.id,
            "node_read",
            json!({ "target": atlas.id.get().to_string() }),
        )
        .await;
    assert_ne!(allowed.is_error, Some(true), "{allowed:?}");
    let body = text(&allowed);
    assert!(body.contains("Hold TASK-12 until Friday"), "{body}");
}
