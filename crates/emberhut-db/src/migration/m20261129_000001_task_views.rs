//! The person's saved views of the Tasks list.
//!
//! - `task_views`: one row per saved view. `filter` is the filter as the API writes it (JSON),
//!   `sort` the order's word (NULL: the board's), `pinned` whether it shows at the top of Tasks
//!   (0 or 1), `position` its place among the pinned ones, lowest first.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{big_integer, big_pk_auto, integer, string_null, text};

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
                    .table(TaskViews::Table)
                    .col(big_pk_auto(TaskViews::Id))
                    .col(text(TaskViews::Name))
                    .col(text(TaskViews::Filter))
                    .col(string_null(TaskViews::Sort))
                    .col(integer(TaskViews::Pinned))
                    .col(integer(TaskViews::Position))
                    .col(big_integer(TaskViews::Created))
                    .col(big_integer(TaskViews::Updated))
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(Table::drop().table(TaskViews::Table).to_owned())
            .await
    }
}

#[derive(DeriveIden)]
enum TaskViews {
    Table,
    Id,
    Name,
    Filter,
    Sort,
    Pinned,
    Position,
    Created,
    Updated,
}
