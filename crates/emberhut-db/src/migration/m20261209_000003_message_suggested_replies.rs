//! One-tap answers under the assistant's replies: `message_suggested_replies` keeps the short
//! choices the assistant offered with an answer (`suggest_replies`), as the JSON the chat shows,
//! until the person writes again in the room.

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
                    .table(MessageSuggestedReplies::Table)
                    .col(big_integer(MessageSuggestedReplies::MessageId).primary_key())
                    .col(text(MessageSuggestedReplies::Body))
                    .foreign_key(
                        ForeignKey::create()
                            .from(
                                MessageSuggestedReplies::Table,
                                MessageSuggestedReplies::MessageId,
                            )
                            .to(Messages::Table, Messages::Id)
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
                    .table(MessageSuggestedReplies::Table)
                    .to_owned(),
            )
            .await
    }
}

#[derive(DeriveIden)]
enum MessageSuggestedReplies {
    Table,
    MessageId,
    Body,
}

#[derive(DeriveIden)]
enum Messages {
    Table,
    Id,
}
