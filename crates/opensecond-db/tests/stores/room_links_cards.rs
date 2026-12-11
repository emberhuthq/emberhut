//! `room_cards`, `room_links`, and `MessageStore::around`/`latest_page` against SQLite.

use opensecond_core::message::{Author, NewMessage};
use opensecond_core::{MessageId, RoomId};

use crate::common::{at, database};

#[tokio::test]
async fn room_cards_upsert_and_batch_read() {
    let (_dir, db) = database().await;
    let rooms = db.rooms();
    let cards = db.room_cards();

    let api = rooms.create("API", at(1)).await.unwrap();
    let web = rooms.create("Web", at(2)).await.unwrap();

    assert_eq!(cards.get(api.id).await.unwrap(), None);
    assert!(cards.many(&[]).await.unwrap().is_empty());

    let first = cards
        .set(api.id, "Goal: v1 endpoints", "assistant", at(10))
        .await
        .unwrap();
    assert_eq!(first.room, api.id);
    assert_eq!(first.body, "Goal: v1 endpoints");
    assert_eq!(first.updated_by, "assistant");

    let updated = cards
        .set(api.id, "Goal: v1 endpoints shipped", "person", at(20))
        .await
        .unwrap();
    assert_eq!(updated.body, "Goal: v1 endpoints shipped");
    assert_eq!(updated.updated_by, "person");
    assert_eq!(cards.get(api.id).await.unwrap(), Some(updated.clone()));

    let batch = cards.many(&[RoomId::MAIN, api.id, web.id]).await.unwrap();
    assert_eq!(batch.len(), 1);
    assert_eq!(batch.get(&api.id), Some(&updated));

    // Foreign key enforces room existence.
    assert!(
        cards
            .set(RoomId::new(9999), "Ghost", "person", at(30))
            .await
            .is_err()
    );
}

#[tokio::test]
async fn room_links_upsert_dedupe_touching_and_drop() {
    let (_dir, db) = database().await;
    let rooms = db.rooms();
    let links = db.room_links();

    let api = rooms.create("API", at(1)).await.unwrap();
    let web = rooms.create("Web", at(2)).await.unwrap();
    let cli = rooms.create("CLI", at(3)).await.unwrap();

    let (dep, created) = links
        .upsert(
            web.id,
            api.id,
            "depends_on",
            Some("needs /v1/cards"),
            "assistant",
            at(10),
        )
        .await
        .unwrap();
    assert!(created);
    assert_eq!(dep.from, web.id);
    assert_eq!(dep.to, api.id);
    assert_eq!(dep.kind, "depends_on");
    assert_eq!(dep.note.as_deref(), Some("needs /v1/cards"));

    // Idempotent upsert updates note in place without inserting a duplicate row.
    let (dep2, created2) = links
        .upsert(
            web.id,
            api.id,
            "depends_on",
            Some("needs /v1/cards and /v1/links"),
            "person",
            at(20),
        )
        .await
        .unwrap();
    assert!(!created2);
    assert_eq!(dep2.id, dep.id);
    assert_eq!(dep2.note.as_deref(), Some("needs /v1/cards and /v1/links"));
    assert_eq!(links.all().await.unwrap().len(), 1);

    let (rel, _) = links
        .upsert(api.id, cli.id, "relates_to", None, "assistant", at(30))
        .await
        .unwrap();

    assert_eq!(links.touching(api.id).await.unwrap().len(), 2);
    assert_eq!(links.touching(web.id).await.unwrap().len(), 1);
    assert_eq!(links.get(rel.id).await.unwrap(), Some(rel.clone()));

    // `drop_between` with `relates_to` works symmetrically.
    assert_eq!(
        links
            .drop_between(cli.id, api.id, Some("relates_to"))
            .await
            .unwrap(),
        1
    );
    assert_eq!(links.get(rel.id).await.unwrap(), None);

    // Directed `drop_between` does not drop the reverse direction.
    assert_eq!(
        links
            .drop_between(api.id, web.id, Some("depends_on"))
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        links
            .drop_between(web.id, api.id, Some("depends_on"))
            .await
            .unwrap(),
        1
    );
    assert_eq!(links.all().await.unwrap(), Vec::new());

    // `drop_by_id` removes a specific link and returns false when absent.
    let (inf, _) = links
        .upsert(api.id, web.id, "informs", None, "assistant", at(40))
        .await
        .unwrap();
    assert!(links.drop_by_id(inf.id).await.unwrap());
    assert!(!links.drop_by_id(inf.id).await.unwrap());

    // Foreign key enforces room existence.
    assert!(
        links
            .upsert(
                api.id,
                RoomId::new(9999),
                "informs",
                None,
                "assistant",
                at(50)
            )
            .await
            .is_err()
    );
}

#[tokio::test]
async fn messages_around_and_latest_page_respect_window_and_order() {
    let (_dir, db) = database().await;
    let rooms = db.rooms();
    let messages = db.messages();

    let api = rooms.create("API", at(1)).await.unwrap();
    let other = rooms.create("Other", at(2)).await.unwrap();

    let mut ids = Vec::new();
    for i in 1..=10 {
        let msg = messages
            .append(
                NewMessage {
                    room: api.id,
                    author: Author::User,
                    text: format!("msg {i}"),
                    reply_to: None,
                },
                at(i64::from(i)),
            )
            .await
            .unwrap();
        ids.push(msg.id);
        // Interleave messages in another room to confirm room scoping.
        messages
            .append(
                NewMessage {
                    room: other.id,
                    author: Author::User,
                    text: format!("other {i}"),
                    reply_to: None,
                },
                at(i64::from(i)),
            )
            .await
            .unwrap();
    }

    // Window of 5 around msg 5 -> 3 up to anchor (3,4,5) + 2 after (6,7).
    let mid = messages.around(api.id, ids[4], 5).await.unwrap();
    let mid_ids: Vec<MessageId> = mid.messages.iter().map(|m| m.id).collect();
    assert_eq!(mid_ids, vec![ids[2], ids[3], ids[4], ids[5], ids[6]]);
    assert!(mid.has_earlier);
    assert!(mid.has_later);

    // Near start: around msg 1 with limit 4 -> 1..=4, no earlier, has later.
    let start = messages.around(api.id, ids[0], 4).await.unwrap();
    let start_ids: Vec<MessageId> = start.messages.iter().map(|m| m.id).collect();
    assert_eq!(start_ids, vec![ids[0], ids[1], ids[2], ids[3]]);
    assert!(!start.has_earlier);
    assert!(start.has_later);

    // Near end: around msg 10 with limit 4 -> 7..=10, has earlier, no later.
    let end = messages.around(api.id, ids[9], 4).await.unwrap();
    let end_ids: Vec<MessageId> = end.messages.iter().map(|m| m.id).collect();
    assert_eq!(end_ids, vec![ids[6], ids[7], ids[8], ids[9]]);
    assert!(end.has_earlier);
    assert!(!end.has_later);

    // Latest page of 3 -> ids[7..10], has_earlier=true, has_later=false.
    let latest = messages.latest_page(api.id, 3).await.unwrap();
    let latest_ids: Vec<MessageId> = latest.messages.iter().map(|m| m.id).collect();
    assert_eq!(latest_ids, vec![ids[7], ids[8], ids[9]]);
    assert!(latest.has_earlier);
    assert!(!latest.has_later);
}
