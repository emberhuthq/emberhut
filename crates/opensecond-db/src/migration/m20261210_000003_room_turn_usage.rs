//! What each finished turn cost in tokens (`room_turn_usage`): the before-and-after record for
//! context compaction. One row per turn, removed with its room.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{big_integer, boolean, integer, pk_auto, text_null};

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
                    .table(RoomTurnUsage::Table)
                    .col(pk_auto(RoomTurnUsage::Id))
                    .col(big_integer(RoomTurnUsage::RoomId))
                    .col(text_null(RoomTurnUsage::SessionId))
                    .col(big_integer(RoomTurnUsage::At))
                    .col(big_integer(RoomTurnUsage::InputTokens))
                    .col(big_integer(RoomTurnUsage::CacheReadTokens))
                    .col(big_integer(RoomTurnUsage::CacheWriteTokens))
                    .col(big_integer(RoomTurnUsage::CacheWrite1hTokens))
                    .col(big_integer(RoomTurnUsage::OutputTokens))
                    .col(integer(RoomTurnUsage::ApiCalls))
                    .col(big_integer(RoomTurnUsage::ContextTokens))
                    .col(integer(RoomTurnUsage::ToolOutputs))
                    .col(big_integer(RoomTurnUsage::ToolOutputTokens))
                    .col(text_null(RoomTurnUsage::Model))
                    .col(boolean(RoomTurnUsage::Compacted).default(false))
                    .col(boolean(RoomTurnUsage::FreshSession).default(false))
                    .foreign_key(
                        ForeignKey::create()
                            .from(RoomTurnUsage::Table, RoomTurnUsage::RoomId)
                            .to(Rooms::Table, Rooms::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("idx_room_turn_usage_at")
                    .table(RoomTurnUsage::Table)
                    .col(RoomTurnUsage::At)
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("idx_room_turn_usage_room_at")
                    .table(RoomTurnUsage::Table)
                    .col(RoomTurnUsage::RoomId)
                    .col(RoomTurnUsage::At)
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(
                Table::drop()
                    .table(RoomTurnUsage::Table)
                    .if_exists()
                    .to_owned(),
            )
            .await
    }
}

#[derive(DeriveIden)]
enum RoomTurnUsage {
    Table,
    Id,
    RoomId,
    SessionId,
    At,
    InputTokens,
    CacheReadTokens,
    CacheWriteTokens,
    #[sea_orm(iden = "cache_write_1h_tokens")]
    CacheWrite1hTokens,
    OutputTokens,
    ApiCalls,
    ContextTokens,
    ToolOutputs,
    ToolOutputTokens,
    Model,
    Compacted,
    FreshSession,
}

#[derive(DeriveIden)]
enum Rooms {
    Table,
    Id,
}
