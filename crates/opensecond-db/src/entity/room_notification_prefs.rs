//! `room_notification_prefs`: per-room notification preferences.
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes loaders that await nothing for a table without relations"
)]

use sea_orm::entity::prelude::*;

/// One room's notification preference row.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "room_notification_prefs")]
pub(crate) struct Model {
    /// The room owning these notification preferences.
    #[sea_orm(primary_key, auto_increment = false)]
    pub(crate) room_id: i64,
    /// Delivery mode (`all`, `important`, `muted`).
    pub(crate) mode: String,
    /// Optional mute expiration timestamp in Unix epoch seconds.
    pub(crate) muted_until: Option<i64>,
    /// Delivery priority (`passive`, `normal`, `time_sensitive`).
    pub(crate) priority: String,
    /// Alert sound (`default`, `silent`, `chime`, `ember`, `pulse`, `glass`, `knock`).
    pub(crate) sound: String,
    /// Preview visibility (`full`, `room_only`, `hidden`).
    pub(crate) preview: String,
    /// Optional custom title overriding the room name in notifications.
    pub(crate) custom_title: Option<String>,
    /// Custom icon kind (`badge`, `image` or `geometry`), when set.
    pub(crate) icon_kind: Option<String>,
    /// Badge icon glyph when `icon_kind == "badge"`, or the geometry shape key when `icon_kind == "geometry"`.
    pub(crate) icon_glyph: Option<String>,
    /// `#RRGGBB` colour: required for `badge`, optional for `geometry` (absent draws in monochrome ink).
    pub(crate) icon_color: Option<String>,
    /// Safe relative image path, when `icon_kind == "image"`.
    pub(crate) icon_path: Option<String>,
    /// When the preferences were last updated (epoch millis).
    pub(crate) updated_at: i64,
}

impl ActiveModelBehavior for ActiveModel {}
