//! Proposed tasks under the assistant's answers: `message_proposals` keeps each one the
//! assistant offered with an answer (`propose_task`), as the JSON the chat shows, with its
//! state as the person settles it.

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
                    .table(MessageProposals::Table)
                    .col(big_pk_auto(MessageProposals::Id))
                    .col(big_integer(MessageProposals::MessageId))
                    .col(text(MessageProposals::Body))
                    .foreign_key(
                        ForeignKey::create()
                            .from(MessageProposals::Table, MessageProposals::MessageId)
                            .to(Messages::Table, Messages::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("message_proposals_message")
                    .table(MessageProposals::Table)
                    .col(MessageProposals::MessageId)
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(Table::drop().table(MessageProposals::Table).to_owned())
            .await
    }
}

#[derive(DeriveIden)]
enum MessageProposals {
    Table,
    Id,
    MessageId,
    Body,
}

#[derive(DeriveIden)]
enum Messages {
    Table,
    Id,
}
