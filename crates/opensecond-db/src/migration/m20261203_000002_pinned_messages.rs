//! Pinned messages per room: `pinned_messages` keeps one row per pinned message, ordered
//! newest-pinned first by `(room_id, pinned_at DESC)`.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::big_integer;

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
                    .table(PinnedMessages::Table)
                    .col(big_integer(PinnedMessages::MessageId).primary_key())
                    .col(big_integer(PinnedMessages::RoomId))
                    .col(big_integer(PinnedMessages::PinnedAt))
                    .foreign_key(
                        ForeignKey::create()
                            .from(PinnedMessages::Table, PinnedMessages::MessageId)
                            .to(Messages::Table, Messages::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .foreign_key(
                        ForeignKey::create()
                            .from(PinnedMessages::Table, PinnedMessages::RoomId)
                            .to(Rooms::Table, Rooms::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("pinned_messages_room_pinned_at")
                    .table(PinnedMessages::Table)
                    .col(PinnedMessages::RoomId)
                    .col((PinnedMessages::PinnedAt, IndexOrder::Desc))
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_index(
                Index::drop()
                    .name("pinned_messages_room_pinned_at")
                    .table(PinnedMessages::Table)
                    .to_owned(),
            )
            .await?;
        manager
            .drop_table(Table::drop().table(PinnedMessages::Table).to_owned())
            .await
    }
}

#[derive(DeriveIden)]
enum PinnedMessages {
    Table,
    MessageId,
    RoomId,
    PinnedAt,
}

#[derive(DeriveIden)]
enum Messages {
    Table,
    Id,
}

#[derive(DeriveIden)]
enum Rooms {
    Table,
    Id,
}
