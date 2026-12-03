//! Latest per-room conversation context window usage (`room_context_usage`) keyed by `room_id`
//! with cascade delete when a room is removed.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{big_integer, big_integer_null, boolean, integer, text_null};

#[derive(DeriveMigrationName)]
pub(super) struct Migration;

#[async_trait]
#[expect(
    elided_lifetimes_in_paths,
    reason = "async_trait matches the trait's signature, which elides SchemaManager's lifetime"
)]
impl MigrationTrait for Migration {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .create_table(
                Table::create()
                    .table(RoomContextUsage::Table)
                    .col(big_integer(RoomContextUsage::RoomId).primary_key())
                    .col(big_integer(RoomContextUsage::UsedTokens))
                    .col(big_integer(RoomContextUsage::MaxTokens))
                    .col(integer(RoomContextUsage::Percent))
                    .col(big_integer_null(RoomContextUsage::InputTokens))
                    .col(big_integer_null(RoomContextUsage::CacheReadTokens))
                    .col(big_integer_null(RoomContextUsage::CacheWriteTokens))
                    .col(text_null(RoomContextUsage::Model))
                    .col(boolean(RoomContextUsage::Estimated).default(false))
                    .col(big_integer_null(RoomContextUsage::CompactedAt))
                    .col(big_integer(RoomContextUsage::UpdatedAt))
                    .foreign_key(
                        ForeignKey::create()
                            .from(RoomContextUsage::Table, RoomContextUsage::RoomId)
                            .to(Rooms::Table, Rooms::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(
                Table::drop()
                    .table(RoomContextUsage::Table)
                    .if_exists()
                    .to_owned(),
            )
            .await
    }
}

#[derive(DeriveIden)]
enum RoomContextUsage {
    Table,
    RoomId,
    UsedTokens,
    MaxTokens,
    Percent,
    InputTokens,
    CacheReadTokens,
    CacheWriteTokens,
    Model,
    Estimated,
    CompactedAt,
    UpdatedAt,
}

#[derive(DeriveIden)]
enum Rooms {
    Table,
    Id,
}
