//! Selected excerpts quoted by reply messages: `message_reply_quotes` stores an optional
//! quoted excerpt keyed by the reply's `message_id`.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{big_integer, text};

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
                    .table(MessageReplyQuotes::Table)
                    .col(big_integer(MessageReplyQuotes::MessageId).primary_key())
                    .col(text(MessageReplyQuotes::QuoteText))
                    .foreign_key(
                        ForeignKey::create()
                            .from(MessageReplyQuotes::Table, MessageReplyQuotes::MessageId)
                            .to(Messages::Table, Messages::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(Table::drop().table(MessageReplyQuotes::Table).to_owned())
            .await
    }
}

#[derive(DeriveIden)]
enum MessageReplyQuotes {
    Table,
    MessageId,
    QuoteText,
}

#[derive(DeriveIden)]
enum Messages {
    Table,
    Id,
}
