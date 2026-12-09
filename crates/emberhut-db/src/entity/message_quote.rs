//! `message_quotes`: ordered quoted messages and optional selected excerpts attached to replies.
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes async methods that need no await for an entity without relations"
)]

use sea_orm::entity::prelude::*;

/// One quoted message or excerpt attached to a reply message.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "message_quotes")]
pub(crate) struct Model {
    /// The reply message.
    #[sea_orm(primary_key, auto_increment = false)]
    pub(crate) message_id: i64,
    /// Zero-based display and prompt order among this reply's quotes.
    #[sea_orm(primary_key, auto_increment = false)]
    pub(crate) seq: i32,
    /// The quoted target message.
    pub(crate) target_message_id: i64,
    /// Exact excerpt selected from the quoted message, or `None` for a whole-message quote.
    pub(crate) excerpt: Option<String>,
    /// What the person said about this quote in particular, or `None` for a bare quote.
    pub(crate) comment: Option<String>,
}

impl ActiveModelBehavior for ActiveModel {}
