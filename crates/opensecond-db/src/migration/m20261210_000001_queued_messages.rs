//! Messages held back behind a running turn: `queued_messages` keeps each of the person's
//! messages sent while an earlier turn in its room still runs, with its quotes and files, until
//! its own turn starts. Only then is it written to `messages`, after the earlier reply, so the
//! chat shows it in the order it was answered; a held message dropped before then leaves nothing
//! behind in the chat. Kept in the database so a restart answers it all the same.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{big_integer, big_pk_auto, text};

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
                    .table(QueuedMessages::Table)
                    .col(big_pk_auto(QueuedMessages::Id))
                    .col(big_integer(QueuedMessages::RoomId))
                    .col(text(QueuedMessages::Text))
                    .col(text(QueuedMessages::Quotes))
                    .col(text(QueuedMessages::Files))
                    .col(big_integer(QueuedMessages::CreatedAt))
                    .foreign_key(
                        ForeignKey::create()
                            .from(QueuedMessages::Table, QueuedMessages::RoomId)
                            .to(Rooms::Table, Rooms::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("queued_messages_room")
                    .table(QueuedMessages::Table)
                    .col(QueuedMessages::RoomId)
                    .col(QueuedMessages::Id)
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_index(
                Index::drop()
                    .name("queued_messages_room")
                    .table(QueuedMessages::Table)
                    .to_owned(),
            )
            .await?;
        manager
            .drop_table(Table::drop().table(QueuedMessages::Table).to_owned())
            .await
    }
}

#[derive(DeriveIden)]
enum QueuedMessages {
    Table,
    Id,
    RoomId,
    Text,
    Quotes,
    Files,
    CreatedAt,
}

#[derive(DeriveIden)]
enum Rooms {
    Table,
    Id,
}
