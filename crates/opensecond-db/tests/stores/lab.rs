//! The Lab's store against a real SQLite database: labels are kept one per receipt and
//! replaced, and a plugin whose tables were never made reads as having kept nothing.

use opensecond_db::SqlValue;

use crate::common::{at, database};

#[tokio::test]
async fn a_label_is_kept_once_per_receipt_and_replaced() {
    let (_dir, db) = database().await;
    let lab = db.lab();
    let first = lab
        .put_label("perceive:d-1", "right", Some("looks fine"), at(1))
        .await
        .unwrap();
    assert_eq!(first.verdict, "right");
    lab.put_label("focus:9", "wrong_cluster", None, at(2))
        .await
        .unwrap();
    let replaced = lab
        .put_label("perceive:d-1", "wrong_stay_quiet", None, at(3))
        .await
        .unwrap();
    assert_eq!(replaced.note, None);

    let labels = lab.labels(10).await.unwrap();
    assert_eq!(
        labels
            .iter()
            .map(|l| (l.receipt_id.as_str(), l.verdict.as_str()))
            .collect::<Vec<_>>(),
        [
            ("perceive:d-1", "wrong_stay_quiet"),
            ("focus:9", "wrong_cluster")
        ]
    );
    assert_eq!(labels[0].at, at(3));
    assert_eq!(lab.labels(1).await.unwrap().len(), 1);
    assert_eq!(lab.label_map().await.unwrap().len(), 2);
}

#[tokio::test]
async fn receipts_read_through_each_plugin_s_store_and_missing_tables_read_as_none() {
    let (_dir, db) = database().await;
    let lab = db.lab();
    // No plugin has made its tables yet.
    assert_eq!(lab.perceive_decisions(0, 10).await.unwrap(), Vec::new());
    assert_eq!(lab.focus_events(0, 10).await.unwrap(), Vec::new());
    assert_eq!(lab.beliefs_receipts(0, 10).await.unwrap(), Vec::new());
    assert_eq!(lab.beliefs_state().await.unwrap(), None);
    assert_eq!(lab.perceive_snapshot().await.unwrap(), None);

    let beliefs = db.plugin_store("beliefs").unwrap();
    beliefs
        .execute(
            "CREATE TABLE plugin_beliefs_receipts (event_id TEXT PRIMARY KEY NOT NULL, \
             task_id INTEGER NOT NULL, outcome TEXT NOT NULL, label TEXT NOT NULL, \
             note TEXT NOT NULL, at_secs INTEGER NOT NULL)",
            Vec::new(),
        )
        .await
        .unwrap();
    for (id, at_secs) in [("old", 10), ("new", 30), ("mid", 20)] {
        beliefs
            .execute(
                "INSERT INTO plugin_beliefs_receipts VALUES (?, 4, 'withdrawn', 'Ship?', '', ?)",
                vec![SqlValue::Text(id.to_owned()), SqlValue::Integer(at_secs)],
            )
            .await
            .unwrap();
    }
    let rows = lab.beliefs_receipts(15, 10).await.unwrap();
    assert_eq!(
        rows.iter().map(|r| r.event_id.as_str()).collect::<Vec<_>>(),
        ["new", "mid"]
    );
    assert_eq!(rows[0].task_id, 4);
    assert_eq!(lab.beliefs_receipts(0, 1).await.unwrap().len(), 1);

    let counts = lab.wake_counts(at(0), "Checked").await.unwrap();
    assert_eq!((counts.event_turns, counts.quiet_turns), (0, 0));
}
