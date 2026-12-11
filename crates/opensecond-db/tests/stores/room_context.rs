//! `room_context_usage` store integration against SQLite.

use opensecond_core::RoomId;
use opensecond_core::room_context::RoomContextSnapshot;

use crate::common::{at, database};

#[tokio::test]
async fn room_context_usage_crud_and_overwrite() {
    let (_dir, db) = database().await;
    let rooms = db.rooms();
    let store = db.room_context();

    let coding = rooms.create("Coding", at(1)).await.unwrap();
    assert_eq!(store.get(coding.id).await.unwrap(), None);

    let first = RoomContextSnapshot {
        room: coding.id,
        used_tokens: 45_143,
        max_tokens: 200_000,
        percent: 23,
        input_tokens: Some(2),
        cache_read_tokens: Some(11_768),
        cache_write_tokens: Some(33_373),
        model: Some("claude-opus-5-5".to_owned()),
        estimated: false,
        compacted_at: None,
        updated_at: at(10),
    };
    store.upsert(&first).await.unwrap();
    assert_eq!(store.get(coding.id).await.unwrap(), Some(first));

    // Upsert overwrites cleanly, including compaction timestamp and cleared breakdowns.
    let compacted = RoomContextSnapshot {
        room: coding.id,
        used_tokens: 14_112,
        max_tokens: 1_000_000,
        percent: 1,
        input_tokens: None,
        cache_read_tokens: None,
        cache_write_tokens: None,
        model: Some("claude-opus-5-5[1m]".to_owned()),
        estimated: true,
        compacted_at: Some(at(20)),
        updated_at: at(20),
    };
    store.upsert(&compacted).await.unwrap();
    assert_eq!(store.get(coding.id).await.unwrap(), Some(compacted));

    // Clearing removes the row and is idempotent.
    assert!(store.clear(coding.id).await.unwrap());
    assert!(!store.clear(coding.id).await.unwrap());
    assert_eq!(store.get(coding.id).await.unwrap(), None);

    // Foreign key enforces room existence.
    let missing = RoomContextSnapshot {
        room: RoomId::new(99_999),
        used_tokens: 100,
        max_tokens: 200_000,
        percent: 0,
        input_tokens: None,
        cache_read_tokens: None,
        cache_write_tokens: None,
        model: None,
        estimated: true,
        compacted_at: None,
        updated_at: at(30),
    };
    assert!(store.upsert(&missing).await.is_err());
}
