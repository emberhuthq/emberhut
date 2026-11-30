//! `approval_exemptions`: the kinds of an agent's steps that need no approval for targets
//! matching a pattern.
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes loaders that await nothing for a table without relations"
)]

use sea_orm::entity::prelude::*;

/// One agent's exemption for one kind and one target pattern.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "approval_exemptions")]
pub(crate) struct Model {
    /// Its id.
    #[sea_orm(primary_key)]
    pub(crate) id: i64,
    /// Its agent.
    pub(crate) agent_id: String,
    /// The kind of action.
    pub(crate) kind: String,
    /// The target pattern.
    pub(crate) target: String,
}

impl ActiveModelBehavior for ActiveModel {}
