//! Per-room notification preferences (`GET /api/rooms/{id}/notifications`,
//! `PATCH /api/rooms/{id}/notifications`, `RoomRow.notifications`, `State.roomNotifications`,
//! and the `room_notifications` SSE event).

use serde::{Deserialize, Serialize};

use crate::ids::RoomId;
use crate::open_enum::open_enum;
use crate::patch::Patch;
use crate::time::Timestamp;

/// The live stream's SSE event name when a room's notification preferences change.
pub const ROOM_NOTIFICATIONS_EVENT: &str = "room_notifications";

open_enum! {
    /// Which notifications a room delivers.
    pub enum NotificationMode {
        /// Deliver all assistant replies, alerts, and events.
        All = "all",
        /// Deliver only urgent / needs-you / explicit alert notifications.
        Important = "important",
        /// Suppress all push notifications for this room (until `mutedUntil`, if set).
        Muted = "muted",
    }
}

#[expect(
    clippy::derivable_impls,
    reason = "open_enum! macro does not derive Default"
)]
impl Default for NotificationMode {
    fn default() -> Self {
        Self::All
    }
}

open_enum! {
    /// Delivery urgency for a room's notifications.
    pub enum NotificationPriority {
        /// Quiet delivery (APNs `passive` / FCM `normal`).
        Passive = "passive",
        /// Standard active notification (APNs `active` / FCM `high`).
        Normal = "normal",
        /// Time-sensitive notification (APNs `time-sensitive` / FCM `high`).
        TimeSensitive = "time_sensitive",
    }
}

#[expect(
    clippy::derivable_impls,
    reason = "open_enum! macro does not derive Default"
)]
impl Default for NotificationPriority {
    fn default() -> Self {
        Self::Normal
    }
}

open_enum! {
    /// Sound played for a room's notifications.
    pub enum NotificationSound {
        /// Platform default sound.
        Default = "default",
        /// Silent delivery (no sound).
        Silent = "silent",
        /// Preset tone: `chime`.
        Chime = "chime",
        /// Preset tone: `ember`.
        Ember = "ember",
        /// Preset tone: `pulse`.
        Pulse = "pulse",
        /// Preset tone: `glass`.
        Glass = "glass",
        /// Preset tone: `knock`.
        Knock = "knock",
    }
}

#[expect(
    clippy::derivable_impls,
    reason = "open_enum! macro does not derive Default"
)]
impl Default for NotificationSound {
    fn default() -> Self {
        Self::Default
    }
}

open_enum! {
    /// How much text a notification shows on the lock screen or banner.
    pub enum NotificationPreview {
        /// Show full title and message body.
        Full = "full",
        /// Show room or custom title and `"New message"`.
        RoomOnly = "room_only",
        /// Show `"OpenSecond"` and `"New message"`.
        Hidden = "hidden",
    }
}

#[expect(
    clippy::derivable_impls,
    reason = "open_enum! macro does not derive Default"
)]
impl Default for NotificationPreview {
    fn default() -> Self {
        Self::Full
    }
}

/// Custom room notification icon: a coloured glyph badge, a safe relative image path, or a geometric emblem.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub enum RoomNotificationIcon {
    /// Coloured circular badge with a short glyph or emoji.
    Badge {
        /// Short glyph or emoji (1 to 4 characters).
        glyph: String,
        /// Hex background colour (`#RRGGBB`).
        color: String,
    },
    /// Safe relative attachment or avatar image path.
    Image {
        /// Relative path to an image asset (never traversal or absolute).
        path: String,
    },
    /// Geometric emblem drawn by the clients from a canonical shape key.
    Geometry {
        /// Canonical lowercase shape key: `orb`, `orbit`, `ring`, `concentric`, `eclipse`, `split`, `prism`,
        /// `diamond`, `hex`, `frame`, `quad`, `triad`, `spark`, `crosshair`, `arch`, or `waves`.
        shape: String,
        /// Optional accent colour (`#RRGGBB`); omitted draws in the theme's monochrome ink.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
    },
}

/// Per-room notification preferences.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RoomNotificationPrefs {
    /// Delivery mode (`all`, `important`, `muted`).
    #[serde(default)]
    pub mode: NotificationMode,
    /// Optional mute expiration timestamp in Unix epoch seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub muted_until: Option<i64>,
    /// Delivery urgency (`passive`, `normal`, `time_sensitive`).
    #[serde(default)]
    pub priority: NotificationPriority,
    /// Alert sound (`default`, `silent`, `chime`, `ember`, `pulse`, `glass`, `knock`).
    #[serde(default)]
    pub sound: NotificationSound,
    /// Lock-screen/banner preview visibility (`full`, `room_only`, `hidden`).
    #[serde(default)]
    pub preview: NotificationPreview,
    /// Optional custom notification title overriding the room name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_title: Option<String>,
    /// Optional custom room notification icon.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<RoomNotificationIcon>,
}

impl RoomNotificationPrefs {
    /// Whether all fields match the backwards-compatible defaults.
    #[must_use]
    pub fn is_default(&self) -> bool {
        *self == Self::default()
    }
}

/// `PATCH /api/rooms/{id}/notifications`: partial update of a room's notification preferences.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RoomNotificationPatch {
    /// New delivery mode, when changing it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<NotificationMode>,
    /// New mute expiration (epoch seconds), `null` to clear, or omitted to keep.
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    #[cfg_attr(feature = "openapi", schema(value_type = Option<i64>))]
    pub muted_until: Patch<i64>,
    /// New delivery urgency, when changing it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority: Option<NotificationPriority>,
    /// New alert sound, when changing it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sound: Option<NotificationSound>,
    /// New preview visibility, when changing it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview: Option<NotificationPreview>,
    /// New custom title, `null` to clear, or omitted to keep.
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    #[cfg_attr(feature = "openapi", schema(value_type = Option<String>))]
    pub custom_title: Patch<String>,
    /// New room icon, `null` to clear, or omitted to keep.
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    #[cfg_attr(feature = "openapi", schema(value_type = Option<RoomNotificationIcon>))]
    pub icon: Patch<RoomNotificationIcon>,
}

/// `GET /api/rooms/{id}/notifications` and `PATCH /api/rooms/{id}/notifications` reply.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RoomNotificationPage {
    /// The room id.
    pub room: RoomId,
    /// Stored or default preferences for the room.
    pub notifications: RoomNotificationPrefs,
    /// Effective mode right now, treating expired `mutedUntil` windows as unmuted.
    pub effective_mode: NotificationMode,
    /// When the room's preferences were last saved; `None` if never customized.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<Timestamp>,
}

/// Live SSE payload emitted as `event: room_notifications` when a room's preferences change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RoomNotificationsEvent {
    /// The room whose preferences changed.
    pub room: RoomId,
    /// Updated preferences for the room.
    pub notifications: RoomNotificationPrefs,
    /// Effective mode right now.
    pub effective_mode: NotificationMode,
    /// When the update was persisted.
    pub updated_at: Timestamp,
}
