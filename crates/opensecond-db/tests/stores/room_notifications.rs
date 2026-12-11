//! `room_notification_prefs` store and snapshot integration against SQLite.

use opensecond_core::RoomId;
use opensecond_core::room_notifications::{
    NotificationMode, NotificationPreview, NotificationPriority, NotificationSound,
    RoomNotificationIcon, RoomNotificationPrefs,
};

use crate::common::{at, database};

#[tokio::test]
async fn room_notification_prefs_crud_batch_and_snapshot() {
    let (_dir, db) = database().await;
    let rooms = db.rooms();
    let store = db.room_notifications();

    let ops = rooms.create("Ops", at(1)).await.unwrap();
    let web = rooms.create("Web", at(2)).await.unwrap();

    // Missing rooms yield None / defaults.
    assert_eq!(store.get(ops.id).await.unwrap(), None);
    assert_eq!(
        store.get_or_default(ops.id).await.unwrap(),
        RoomNotificationPrefs::default()
    );
    assert_eq!(
        store.many(&[]).await.unwrap(),
        std::collections::BTreeMap::new()
    );

    // Upsert badge prefs.
    let badge_prefs = RoomNotificationPrefs {
        mode: NotificationMode::Important,
        muted_until: Some(1_800_000_600),
        priority: NotificationPriority::TimeSensitive,
        sound: NotificationSound::Chime,
        preview: NotificationPreview::RoomOnly,
        custom_title: Some("Production Ops".to_owned()),
        icon: Some(RoomNotificationIcon::Badge {
            glyph: "🔥".to_owned(),
            color: "#E0501E".to_owned(),
        }),
    };
    let saved = store.upsert(ops.id, &badge_prefs, at(10)).await.unwrap();
    assert_eq!(saved.room, ops.id);
    assert_eq!(saved.prefs, badge_prefs);
    assert_eq!(saved.updated_at, at(10));
    assert_eq!(store.get(ops.id).await.unwrap(), Some(saved.clone()));
    assert_eq!(store.get_or_default(ops.id).await.unwrap(), badge_prefs);
    assert_eq!(store.list().await.unwrap(), vec![saved.clone()]);

    // Snapshot includes customized room prefs.
    let snap = db.snapshots().read(ops.id).await.unwrap();
    assert_eq!(snap.notifications.get(&ops.id), Some(&badge_prefs));
    assert!(!snap.notifications.contains_key(&web.id));

    // Upsert again: switch to Image icon and clear custom_title & muted_until.
    let image_prefs = RoomNotificationPrefs {
        mode: NotificationMode::Muted,
        muted_until: None,
        priority: NotificationPriority::Passive,
        sound: NotificationSound::Silent,
        preview: NotificationPreview::Hidden,
        custom_title: None,
        icon: Some(RoomNotificationIcon::Image {
            path: "avatars/ops.png".to_owned(),
        }),
    };
    let updated = store.upsert(ops.id, &image_prefs, at(20)).await.unwrap();
    assert_eq!(updated.prefs, image_prefs);
    assert_eq!(updated.updated_at, at(20));
    assert_eq!(store.get(ops.id).await.unwrap(), Some(updated));

    // Geometry icons round-trip with and without an accent colour.
    for icon in [
        RoomNotificationIcon::Geometry {
            shape: "orbit".to_owned(),
            color: None,
        },
        RoomNotificationIcon::Geometry {
            shape: "hex".to_owned(),
            color: Some("#5B74A8".to_owned()),
        },
    ] {
        let geometry_prefs = RoomNotificationPrefs {
            icon: Some(icon),
            ..image_prefs.clone()
        };
        let saved = store.upsert(ops.id, &geometry_prefs, at(25)).await.unwrap();
        assert_eq!(saved.prefs, geometry_prefs);
        assert_eq!(store.get_or_default(ops.id).await.unwrap(), geometry_prefs);
    }
    store.upsert(ops.id, &image_prefs, at(26)).await.unwrap();

    // Upsert defaults/none icon for web and check batch + list ordering.
    let web_prefs = RoomNotificationPrefs {
        sound: NotificationSound::Ember,
        ..RoomNotificationPrefs::default()
    };
    store.upsert(web.id, &web_prefs, at(30)).await.unwrap();
    let batch = store.many(&[RoomId::MAIN, ops.id, web.id]).await.unwrap();
    assert_eq!(batch.len(), 2);
    assert_eq!(batch.get(&ops.id), Some(&image_prefs));
    assert_eq!(batch.get(&web.id), Some(&web_prefs));
    let listed: Vec<RoomId> = store
        .list()
        .await
        .unwrap()
        .into_iter()
        .map(|s| s.room)
        .collect();
    assert_eq!(listed, vec![ops.id, web.id]);

    // Delete removes the row and returns false when absent.
    assert!(store.delete(web.id).await.unwrap());
    assert!(!store.delete(web.id).await.unwrap());
    assert_eq!(store.get(web.id).await.unwrap(), None);

    // Foreign key enforces room existence.
    assert!(
        store
            .upsert(RoomId::new(99999), &badge_prefs, at(40))
            .await
            .is_err()
    );
}
