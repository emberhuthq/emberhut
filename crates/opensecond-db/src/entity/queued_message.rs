//! `queued_messages`: the person's messages held back behind a running turn, oldest first by id.
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes loaders that await nothing for a table without relations"
)]

use sea_orm::entity::prelude::*;

/// One held message.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "queued_messages")]
pub(crate) struct Model {
    /// The held message's own id (not a message id: it gets one when its turn starts).
    #[sea_orm(primary_key)]
    pub(crate) id: i64,
    /// The room it waits in.
    pub(crate) room_id: i64,
    /// What it says.
    pub(crate) text: String,
    /// Its quotes, in order, as JSON.
    pub(crate) quotes: String,
    /// Its files' ids, in order, as JSON.
    pub(crate) files: String,
    /// When it was sent (epoch millis).
    pub(crate) created_at: i64,
}

impl ActiveModelBehavior for ActiveModel {}
