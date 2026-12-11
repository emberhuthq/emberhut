//! `message_traces`: an answer's tool trace (summary and steps as JSON).
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes async methods that need no await for an entity without relations"
)]

use sea_orm::entity::prelude::*;

/// One answer's tool trace.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "message_traces")]
pub(crate) struct Model {
    /// The answer.
    #[sea_orm(primary_key, auto_increment = false)]
    pub(crate) message_id: i64,
    /// Its summary (`TraceSummary`), as JSON.
    pub(crate) summary: String,
    /// Its steps (`Vec<LiveStep>`), as JSON.
    pub(crate) steps: String,
    /// Whether steps, diffs or outputs were trimmed to fit the limits.
    pub(crate) cut: bool,
    /// The runner session whose transcript holds the rest when run on a hut.
    pub(crate) session: Option<String>,
}

impl ActiveModelBehavior for ActiveModel {}
