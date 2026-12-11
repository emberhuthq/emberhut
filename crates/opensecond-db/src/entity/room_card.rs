//! `room_cards`: each node's distilled summary card (ADR 0038 Phase 3).
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes loaders that await nothing for a table without relations"
)]

use sea_orm::entity::prelude::*;

/// One conversation node's distilled card.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "room_cards")]
pub(crate) struct Model {
    /// The room or task thread owning this card.
    #[sea_orm(primary_key, auto_increment = false)]
    pub(crate) room_id: i64,
    /// Distilled summary text (at most 1 500 characters).
    pub(crate) body: String,
    /// When the card was last updated (epoch millis).
    pub(crate) updated_at: i64,
    /// Who wrote the latest card (`assistant`, `worker`, `person`, `system`).
    pub(crate) updated_by: String,
}

impl ActiveModelBehavior for ActiveModel {}
