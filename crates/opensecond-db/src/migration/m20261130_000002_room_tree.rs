//! Conversation tree columns on `rooms` (ADR 0038 Phase 2):
//!
//! - `rooms.parent`: parent room or task thread (`NULL` for Main, `1` for existing rooms).
//! - `rooms.task`: the task this room is the conversation thread of (`NULL` for top-level rooms).
//! - `rooms.anchor`: the message in `parent` this task thread branched from.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::big_integer_null;

#[derive(DeriveMigrationName)]
pub(super) struct Migration;

#[async_trait]
#[expect(
    elided_lifetimes_in_paths,
    reason = "async_trait matches the trait's signature, which elides SchemaManager's lifetime"
)]
impl MigrationTrait for Migration {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        for column in [Rooms::Parent, Rooms::Task, Rooms::Anchor] {
            manager
                .alter_table(
                    Table::alter()
                        .table(Rooms::Table)
                        .add_column(big_integer_null(column))
                        .to_owned(),
                )
                .await?;
        }
        manager
            .get_connection()
            .execute_unprepared("UPDATE rooms SET parent = 1 WHERE id != 1 AND parent IS NULL")
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("rooms_parent")
                    .table(Rooms::Table)
                    .col(Rooms::Parent)
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("rooms_task")
                    .table(Rooms::Table)
                    .col(Rooms::Task)
                    .unique()
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("rooms_anchor")
                    .table(Rooms::Table)
                    .col(Rooms::Anchor)
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        for index in ["rooms_anchor", "rooms_task", "rooms_parent"] {
            manager
                .drop_index(Index::drop().name(index).table(Rooms::Table).to_owned())
                .await?;
        }
        for column in [Rooms::Anchor, Rooms::Task, Rooms::Parent] {
            manager
                .alter_table(
                    Table::alter()
                        .table(Rooms::Table)
                        .drop_column(column)
                        .to_owned(),
                )
                .await?;
        }
        Ok(())
    }
}

#[derive(DeriveIden)]
enum Rooms {
    Table,
    Parent,
    Task,
    Anchor,
}
