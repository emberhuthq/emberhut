//! `room_links`: typed sideways links between conversation tree nodes (ADR 0038 Phase 3).
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes loaders that await nothing for a table without relations"
)]

use sea_orm::entity::prelude::*;

/// One sideways link between two nodes in the conversation tree.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "room_links")]
pub(crate) struct Model {
    /// Unique link id.
    #[sea_orm(primary_key)]
    pub(crate) id: i64,
    /// Source node (`from`).
    pub(crate) from_room_id: i64,
    /// Target node (`to`).
    pub(crate) to_room_id: i64,
    /// Link kind (`depends_on`, `informs`, `relates_to`).
    pub(crate) kind: String,
    /// Optional human/agent note describing why the nodes are linked.
    pub(crate) note: Option<String>,
    /// When the link was created (epoch millis).
    pub(crate) created_at: i64,
    /// Who created the link (`assistant`, `worker`, `person`).
    pub(crate) created_by: String,
}

impl ActiveModelBehavior for ActiveModel {}
