//! Adds `message_quotes.comment`: what the person says about one quote in particular, kept
//! with the quote so the reply's bubble pairs each excerpt with its own comment.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::text_null;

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
            .alter_table(
                Table::alter()
                    .table(MessageQuotes::Table)
                    .add_column(text_null(MessageQuotes::Comment))
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(MessageQuotes::Table)
                    .drop_column(MessageQuotes::Comment)
                    .to_owned(),
            )
            .await
    }
}

#[derive(DeriveIden)]
enum MessageQuotes {
    Table,
    Comment,
}
