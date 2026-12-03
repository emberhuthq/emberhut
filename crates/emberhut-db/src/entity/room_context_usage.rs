//! `room_context_usage`: latest conversation context window usage per room.
#![expect(
    clippy::unused_async_trait_impl,
    clippy::struct_field_names,
    reason = "SeaORM's model macro writes loaders that await nothing and names the entity struct Model"
)]

use sea_orm::entity::prelude::*;

/// One room's persisted context window usage row.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "room_context_usage")]
pub(crate) struct Model {
    /// The room owning this context snapshot.
    #[sea_orm(primary_key, auto_increment = false)]
    pub(crate) room_id: i64,
    /// Occupied conversation context tokens.
    pub(crate) used_tokens: i64,
    /// Effective model context window size in tokens.
    pub(crate) max_tokens: i64,
    /// Rounded percentage of context window occupied (`0..=100`).
    pub(crate) percent: i32,
    /// Non-cached input tokens from the latest step, when reported.
    pub(crate) input_tokens: Option<i64>,
    /// Cache-read input tokens from the latest step, when reported.
    pub(crate) cache_read_tokens: Option<i64>,
    /// Cache-write input tokens from the latest step, when reported.
    pub(crate) cache_write_tokens: Option<i64>,
    /// Model identifier associated with the latest context reading, when known.
    pub(crate) model: Option<String>,
    /// Whether `max_tokens` or token count relied on a fallback estimate.
    pub(crate) estimated: bool,
    /// Timestamp when the session was last compacted (epoch millis), when known.
    pub(crate) compacted_at: Option<i64>,
    /// Timestamp when this snapshot was last updated (epoch millis).
    pub(crate) updated_at: i64,
}

impl ActiveModelBehavior for ActiveModel {}
