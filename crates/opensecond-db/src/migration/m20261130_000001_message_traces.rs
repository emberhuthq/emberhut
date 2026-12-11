//! An answer's tool trace (ADR 0038): `message_traces` keeps, per answer, its summary (read
//! in batch for chat and history), its steps as a JSON list (fetched when opened), whether the
//! trace hit its limits (`cut`), and the runner session id when the turn ran on a hut.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{big_integer, boolean, text, text_null};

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
                    .table(MessageTraces::Table)
                    .col(big_integer(MessageTraces::MessageId).primary_key())
                    .col(text(MessageTraces::Summary))
                    .col(text(MessageTraces::Steps))
                    .col(boolean(MessageTraces::Cut).default(false))
                    .col(text_null(MessageTraces::Session))
                    .foreign_key(
                        ForeignKey::create()
                            .from(MessageTraces::Table, MessageTraces::MessageId)
                            .to(Messages::Table, Messages::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(Table::drop().table(MessageTraces::Table).to_owned())
            .await
    }
}

#[derive(DeriveIden)]
enum MessageTraces {
    Table,
    MessageId,
    Summary,
    Steps,
    Cut,
    Session,
}

#[derive(DeriveIden)]
enum Messages {
    Table,
    Id,
}
