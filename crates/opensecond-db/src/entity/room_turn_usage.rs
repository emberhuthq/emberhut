//! `room_turn_usage`: what each finished turn cost in tokens.
#![expect(
    clippy::unused_async_trait_impl,
    clippy::struct_field_names,
    reason = "SeaORM's model macro writes loaders that await nothing and names the entity struct Model"
)]

use sea_orm::entity::prelude::*;

/// One finished turn's token counts.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "room_turn_usage")]
pub(crate) struct Model {
    /// Row id.
    #[sea_orm(primary_key)]
    pub(crate) id: i64,
    /// The room the turn ran in.
    pub(crate) room_id: i64,
    /// The agent session, when known.
    pub(crate) session_id: Option<String>,
    /// When the turn ended (epoch millis).
    pub(crate) at: i64,
    /// Full-price input tokens.
    pub(crate) input_tokens: i64,
    /// Input tokens read from the prompt cache.
    pub(crate) cache_read_tokens: i64,
    /// Input tokens written to the prompt cache.
    pub(crate) cache_write_tokens: i64,
    /// The part of the cache writes with the one-hour lifetime.
    #[sea_orm(column_name = "cache_write_1h_tokens")]
    pub(crate) cache_write_1h_tokens: i64,
    /// Output tokens.
    pub(crate) output_tokens: i64,
    /// Model calls in the turn.
    pub(crate) api_calls: i32,
    /// Context occupied after the last call.
    pub(crate) context_tokens: i64,
    /// Tool results the session read.
    pub(crate) tool_outputs: i32,
    /// Their estimated tokens.
    pub(crate) tool_output_tokens: i64,
    /// The model, when known.
    pub(crate) model: Option<String>,
    /// The agent compacted its transcript during the turn.
    pub(crate) compacted: bool,
    /// The turn started a new session.
    pub(crate) fresh_session: bool,
}

impl ActiveModelBehavior for ActiveModel {}
