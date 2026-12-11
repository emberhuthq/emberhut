//! `provider_pools`: unified failover pool policies spanning any driver sharing a
//! `continuation_family`.
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes loaders that await nothing for a table without relations"
)]

use sea_orm::entity::prelude::*;

/// One configured failover pool.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "provider_pools")]
pub(crate) struct Model {
    /// Stable pool identifier.
    #[sea_orm(primary_key, auto_increment = false)]
    pub(crate) id: String,
    /// Display label.
    pub(crate) label: String,
    /// Continuation family shared by members.
    pub(crate) continuation_family: String,
    /// Primary driver kind word.
    pub(crate) driver: String,
    /// Optional device pin (`server` or runner name).
    pub(crate) device: Option<String>,
    /// JSON list of pool work groups.
    pub(crate) groups_json: String,
    /// Whether this pool only serves its listed groups.
    pub(crate) groups_only: bool,
    /// Whether failover for this pool is enabled.
    pub(crate) enabled: bool,
    /// Default cooldown in seconds when a limit omits a reset timestamp.
    pub(crate) default_cooldown_secs: i64,
    /// Whether failover relinks transcripts / resumes shared state before starting afresh.
    pub(crate) relink_on_failover: bool,
    /// JSON list of ordered members.
    pub(crate) members_json: String,
    /// Creation timestamp (epoch millis).
    pub(crate) created_at: i64,
    /// Last update timestamp (epoch millis).
    pub(crate) updated_at: i64,
}

impl ActiveModelBehavior for ActiveModel {}
