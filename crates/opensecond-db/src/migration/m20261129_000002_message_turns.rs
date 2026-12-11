//! Turns that outlive a restart.
//!
//! - `messages.turn`: where the turn that answers the person's message stands, while it is not
//!   settled: `waiting` (stored, its turn not ended yet), `interrupted` (a shutdown cut its turn
//!   off), `replaying` (sent again once after a restart) or `replayed` (that one replay ended).
//!   NULL once the turn has ended normally, and for every other message, existing ones included.
//!   The server answers again, at its next start, every message left `waiting` or
//!   `interrupted`, and never one twice.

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
                    .table(Messages::Table)
                    .add_column(text_null(Messages::Turn))
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(Messages::Table)
                    .drop_column(Messages::Turn)
                    .to_owned(),
            )
            .await
    }
}

#[derive(DeriveIden)]
enum Messages {
    Table,
    Turn,
}
