//! Saved views of the Tasks list against a real SQLite database (the `task_views` table).

use crate::common::{at, database};
use opensecond_db::ViewChange;

#[tokio::test]
async fn a_view_is_saved_changed_listed_and_dropped() {
    let (_dir, db) = database().await;
    let views = db.task_views();
    let now = at(0);
    let a = views
        .create(
            "Blocked this week",
            r#"{"facets":[]}"#,
            Some("deadline"),
            true,
            now,
        )
        .await
        .expect("saved");
    let b = views
        .create("Mine", "{}", None, false, now)
        .await
        .expect("saved");
    assert_eq!((a.position, b.position), (0, 1));
    let moved = views
        .update(
            a.id,
            ViewChange {
                name: Some("Stuck".to_owned()),
                sort: Some(None),
                position: Some(5),
                ..ViewChange::default()
            },
            now,
        )
        .await
        .expect("changed")
        .expect("there");
    assert_eq!(moved.name, "Stuck");
    assert_eq!(moved.sort, None);
    assert!(moved.pinned);
    let list = views.list().await.expect("listed");
    assert_eq!(
        list.iter().map(|v| v.name.as_str()).collect::<Vec<_>>(),
        ["Mine", "Stuck"]
    );
    assert!(views.delete(b.id).await.expect("dropped"));
    assert!(!views.delete(b.id).await.expect("gone already"));
    assert!(
        views
            .update(b.id, ViewChange::default(), now)
            .await
            .expect("no error")
            .is_none()
    );
}
