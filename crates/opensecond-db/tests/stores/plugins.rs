use jiff::Timestamp;
use opensecond_db::{PluginMigrationInput, PluginStoreError, SqlValue, validate_plugin_sql};

use crate::common::database;

#[tokio::test]
async fn migrations_and_crud_work_within_plugin_namespace() {
    let (_dir, db) = database().await;
    let store = db.plugin_store("demo").unwrap();
    assert_eq!(store.table_prefix(), "plugin_demo_");

    let migrations = vec![
        PluginMigrationInput {
            version: 1,
            name: "init".to_owned(),
            sql: "
                CREATE TABLE plugin_demo_items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    title TEXT NOT NULL,
                    weight REAL NOT NULL DEFAULT 1.5
                );
                CREATE INDEX plugin_demo_idx_title ON plugin_demo_items (title);
            "
            .to_owned(),
        },
        PluginMigrationInput {
            version: 2,
            name: "events".to_owned(),
            sql: "
                CREATE TABLE plugin_demo_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    item_id INTEGER REFERENCES plugin_demo_items(id),
                    note TEXT
                );
            "
            .to_owned(),
        },
    ];

    let t0 = Timestamp::UNIX_EPOCH;
    let applied = store.apply_migrations(&migrations, t0).await.unwrap();
    assert_eq!(applied, 2);

    // Re-running identical migrations is an idempotent no-op.
    assert_eq!(store.apply_migrations(&migrations, t0).await.unwrap(), 0);
    let recorded = store.applied_migrations().await.unwrap();
    assert_eq!(recorded.len(), 2);
    assert_eq!(recorded[0].version, 1);
    assert_eq!(recorded[1].version, 2);

    // Changing SQL for an already-applied version fails checksum check.
    let tampered = vec![PluginMigrationInput {
        version: 1,
        name: "init".to_owned(),
        sql: "CREATE TABLE plugin_demo_items (id INTEGER PRIMARY KEY);".to_owned(),
    }];
    let err = store.apply_migrations(&tampered, t0).await.unwrap_err();
    assert!(matches!(
        err,
        PluginStoreError::ChecksumMismatch { version: 1, .. }
    ));

    // Insert, CTE query, and typed column decoding.
    let inserted = store
        .execute(
            "INSERT INTO plugin_demo_items (title, weight) VALUES (?, ?)",
            vec![
                SqlValue::Text("Focus frame from tasks".to_owned()),
                SqlValue::Real(2.25),
            ],
        )
        .await
        .unwrap();
    assert_eq!(inserted, 1);

    let rows = store
        .query(
            "WITH ranked AS (SELECT id, title, weight FROM plugin_demo_items) SELECT id, title, weight FROM ranked WHERE id = ?",
            vec![SqlValue::Integer(1)],
        )
        .await
        .unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["id"], serde_json::json!(1));
    assert_eq!(
        rows[0]["title"],
        serde_json::json!("Focus frame from tasks")
    );
    assert_eq!(rows[0]["weight"], serde_json::json!(2.25));
}

#[tokio::test]
async fn rejects_unprefixed_core_foreign_and_privileged_sql() {
    let (_dir, db) = database().await;
    let demo = db.plugin_store("demo").unwrap();
    let other = db.plugin_store("other").unwrap();
    other
        .apply_migrations(
            &[PluginMigrationInput {
                version: 1,
                name: "other".to_owned(),
                sql: "CREATE TABLE plugin_other_secrets (id INTEGER PRIMARY KEY, val TEXT);"
                    .to_owned(),
            }],
            Timestamp::UNIX_EPOCH,
        )
        .await
        .unwrap();

    let bad_statements = [
        "CREATE TABLE unprefixed_items (id INTEGER PRIMARY KEY);",
        "CREATE TABLE tasks_shadow (id INTEGER PRIMARY KEY);",
        "CREATE TABLE plugin_other_hijack (id INTEGER PRIMARY KEY);",
        "CREATE INDEX plugin_demo_bad_idx ON tasks (id);",
        "CREATE TABLE plugin_demo_fk (id INTEGER PRIMARY KEY, task_id INTEGER REFERENCES tasks(id));",
        "ALTER TABLE tasks ADD COLUMN extra TEXT;",
        "DROP TABLE rooms;",
        "SELECT * FROM tasks;",
        "SELECT * FROM plugin_other_secrets;",
        "INSERT INTO rooms (id, name) VALUES (99, 'hijack');",
        "UPDATE tasks SET title = 'bad';",
        "DELETE FROM plugin_migrations;",
        "SELECT * FROM main.plugin_demo_items;",
        "PRAGMA table_info(tasks);",
        "ATTACH DATABASE ':memory:' AS mem;",
        "SELECT * FROM sqlite_master;",
        "CREATE VIRTUAL TABLE plugin_demo_fts USING fts5(title);",
    ];

    for sql in bad_statements {
        assert!(
            validate_plugin_sql("demo", sql).is_err(),
            "expected validation error for SQL: {sql}"
        );
        assert!(
            demo.execute(sql, Vec::new()).await.is_err(),
            "expected execute rejection for SQL: {sql}"
        );
    }

    // Migration failure rolls back atomically before committing version tracking.
    let bad_migration = vec![PluginMigrationInput {
        version: 1,
        name: "bad".to_owned(),
        sql: "CREATE TABLE plugin_demo_ok (id INTEGER); CREATE TABLE bad_tbl (id INTEGER);"
            .to_owned(),
    }];
    assert!(
        demo.apply_migrations(&bad_migration, Timestamp::UNIX_EPOCH)
            .await
            .is_err()
    );
    assert_eq!(demo.applied_migrations().await.unwrap(), []);
}

#[tokio::test]
async fn setting_namespace_isolates_plugin_keys() {
    let (_dir, db) = database().await;
    let demo = db.plugin_store("demo").unwrap();
    let other = db.plugin_store("other").unwrap();

    demo.settings().set("enabled", &true).await.unwrap();
    other.settings().set("enabled", &false).await.unwrap();

    assert_eq!(
        demo.settings().get::<bool>("enabled").await.unwrap(),
        Some(true)
    );
    assert_eq!(
        other.settings().get::<bool>("enabled").await.unwrap(),
        Some(false)
    );

    // Underlying SettingStore key sits strictly under `plugin:<id>:<key>`.
    let raw_key = opensecond_db::SettingKey::<bool>::new("plugin:demo:enabled");
    assert_eq!(db.settings().get(&raw_key).await.unwrap(), Some(true));

    demo.settings().delete("enabled").await.unwrap();
    assert_eq!(demo.settings().get::<bool>("enabled").await.unwrap(), None);
    assert_eq!(
        other.settings().get::<bool>("enabled").await.unwrap(),
        Some(false)
    );
}
