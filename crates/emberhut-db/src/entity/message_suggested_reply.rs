//! `message_suggested_replies`: the one-tap answers the assistant offered with an answer, as
//! JSON.
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes async methods that need no await for an entity without relations"
)]

use sea_orm::entity::prelude::*;

/// An answer's one-tap replies.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "message_suggested_replies")]
pub(crate) struct Model {
    /// The answer they came with.
    #[sea_orm(primary_key, auto_increment = false)]
    pub(crate) message_id: i64,
    /// The choices, as JSON.
    pub(crate) body: String,
}

impl ActiveModelBehavior for ActiveModel {}
