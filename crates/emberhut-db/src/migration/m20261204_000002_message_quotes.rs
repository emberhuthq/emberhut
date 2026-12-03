//! Ordered quotes attached to reply messages: `message_quotes` stores `(message_id, seq,
//! target_message_id, excerpt)` and backfills existing legacy single-quote rows from
//! `messages.reply_to_id` and `message_reply_quotes`.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{big_integer, integer, text_null};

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
                    .table(MessageQuotes::Table)
                    .col(big_integer(MessageQuotes::MessageId))
                    .col(integer(MessageQuotes::Seq))
                    .col(big_integer(MessageQuotes::TargetMessageId))
                    .col(text_null(MessageQuotes::Excerpt))
                    .primary_key(
                        Index::create()
                            .col(MessageQuotes::MessageId)
                            .col(MessageQuotes::Seq),
                    )
                    .foreign_key(
                        ForeignKey::create()
                            .from(MessageQuotes::Table, MessageQuotes::MessageId)
                            .to(Messages::Table, Messages::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .foreign_key(
                        ForeignKey::create()
                            .from(MessageQuotes::Table, MessageQuotes::TargetMessageId)
                            .to(Messages::Table, Messages::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("message_quotes_message_id")
                    .table(MessageQuotes::Table)
                    .col(MessageQuotes::MessageId)
                    .to_owned(),
            )
            .await?;
        manager
            .get_connection()
            .execute_unprepared(
                "INSERT OR IGNORE INTO message_quotes (message_id, seq, target_message_id, excerpt)
                 SELECT m.id, 0, m.reply_to_id, q.quote_text
                 FROM messages m
                 LEFT JOIN message_reply_quotes q ON q.message_id = m.id
                 WHERE m.reply_to_id IS NOT NULL",
            )
            .await?;
        Ok(())
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_index(
                Index::drop()
                    .name("message_quotes_message_id")
                    .table(MessageQuotes::Table)
                    .to_owned(),
            )
            .await?;
        manager
            .drop_table(Table::drop().table(MessageQuotes::Table).to_owned())
            .await
    }
}

#[derive(DeriveIden)]
enum MessageQuotes {
    Table,
    MessageId,
    Seq,
    TargetMessageId,
    Excerpt,
}

#[derive(DeriveIden)]
enum Messages {
    Table,
    Id,
}
