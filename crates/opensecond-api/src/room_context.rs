//! Per-room conversation context window usage (`State.roomContext`, `Live.context`, and the
//! `room_context` SSE event on `GET /api/live`).

use serde::{Deserialize, Serialize};

use crate::ids::RoomId;
use crate::time::Timestamp;

/// SSE `event:` name pushed on `GET /api/live` when a room's context window snapshot updates or
/// resets.
pub const ROOM_CONTEXT_EVENT: &str = "room_context";

/// Latest known conversation context window usage for a room.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RoomContextUsage {
    /// Occupied conversation context tokens for the latest turn or step.
    pub used_tokens: u64,
    /// Effective model context window size in tokens.
    pub max_tokens: u64,
    /// Rounded percentage of context window occupied (`0..=100`).
    pub percent: u8,
    /// Non-cached input tokens from the latest step, when reported by the engine.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input_tokens: Option<u64>,
    /// Cache-read input tokens from the latest step, when reported by the engine.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_read_tokens: Option<u64>,
    /// Cache-creation/write input tokens from the latest step, when reported by the engine.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_write_tokens: Option<u64>,
    /// Model identifier associated with the latest context reading, if known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// `true` when `maxTokens` or token counts relied on a fallback estimate rather than an
    /// explicit engine-reported window or count.
    #[serde(default)]
    pub estimated: bool,
    /// Timestamp when the session was last compacted, if compaction occurred in this session.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub compacted_at: Option<Timestamp>,
    /// Timestamp when this context snapshot was last updated.
    pub updated_at: Timestamp,
}

/// SSE payload for `event: room_context` on `GET /api/live`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RoomContextEvent {
    /// Room whose context usage changed.
    pub room: RoomId,
    /// Latest context usage snapshot, or `None` (`null` on wire) when cleared for a fresh
    /// session.
    #[serde(default)]
    pub context: Option<RoomContextUsage>,
}
