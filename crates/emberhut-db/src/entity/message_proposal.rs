//! `message_proposals`: the tasks the assistant proposed with an answer, each as JSON.
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes async methods that need no await for an entity without relations"
)]

use sea_orm::entity::prelude::*;

/// One proposed task.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "message_proposals")]
pub(crate) struct Model {
    /// The proposal's id.
    #[sea_orm(primary_key)]
    pub(crate) id: i64,
    /// The answer it came with.
    pub(crate) message_id: i64,
    /// What it proposes and where it is, as JSON.
    pub(crate) body: String,
}

impl ActiveModelBehavior for ActiveModel {}
