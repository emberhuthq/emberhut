//! `message_reply_quotes`: exact selected excerpts quoted by reply messages.
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes async methods that need no await for an entity without relations"
)]

use sea_orm::entity::prelude::*;

/// An exact excerpt quoted by a reply message.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "message_reply_quotes")]
pub(crate) struct Model {
    /// The reply message.
    #[sea_orm(primary_key, auto_increment = false)]
    pub(crate) message_id: i64,
    /// The selected excerpt quoted from the parent message.
    pub(crate) quote_text: String,
}

impl ActiveModelBehavior for ActiveModel {}
