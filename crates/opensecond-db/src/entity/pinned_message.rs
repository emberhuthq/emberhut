//! `pinned_messages`: messages pinned in each room, newest-pinned first.
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes loaders that await nothing for a table without relations"
)]

use sea_orm::entity::prelude::*;

/// One pinned message row.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "pinned_messages")]
pub(crate) struct Model {
    /// The pinned message.
    #[sea_orm(primary_key, auto_increment = false)]
    pub(crate) message_id: i64,
    /// The room the message belongs to.
    pub(crate) room_id: i64,
    /// When the message was pinned (epoch millis).
    pub(crate) pinned_at: i64,
}

impl ActiveModelBehavior for ActiveModel {}
