//! `failover_events`: structured audit trail of pool switches, limit hits, relinks, and manual resets.
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes loaders that await nothing for a table without relations"
)]

use sea_orm::entity::prelude::*;

/// One persisted failover event.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "failover_events")]
pub(crate) struct Model {
    /// Auto-increment event id.
    #[sea_orm(primary_key)]
    pub(crate) id: i64,
    /// Event timestamp (epoch millis).
    pub(crate) at: i64,
    /// Pool identifier.
    pub(crate) pool_id: String,
    /// Continuation family shared by the pool.
    pub(crate) continuation_family: String,
    /// Driver word (`claude`, `codex`, `opencode`, ...).
    pub(crate) driver: String,
    /// Hosting device (`server` or runner name).
    pub(crate) device: String,
    /// Room id, when linked to a room.
    pub(crate) room_id: Option<i64>,
    /// Session id, when linked to a runner session.
    pub(crate) session_id: Option<String>,
    /// Source instance id.
    pub(crate) from_instance: String,
    /// Destination instance id (`None` when exhausted).
    pub(crate) to_instance: Option<String>,
    /// Reason for the failover or reset.
    pub(crate) reason: String,
    /// Continuation outcome word.
    pub(crate) outcome: String,
    /// Optional detail string.
    pub(crate) detail: Option<String>,
    /// Next available reset time when exhausted (epoch millis).
    pub(crate) resume_at: Option<i64>,
}

impl ActiveModelBehavior for ActiveModel {}
