//! Each machine's role in its account: a Home (a server that holds the account's chats and
//! tasks) or a Device that joined one, and for a Device, the Home it joined.
//!
//! Every machine linked before this migration is a Home: until now only servers linked.
//! `home_machine_id` names a machine of the same account; the directory keeps that rule in its
//! writes and clears it when the Home is unlinked, rather than with a foreign key, which SQLite
//! can't add to a table that already exists.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{string, string_null};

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
                    .table(Machines::Table)
                    .add_column(string(Machines::Role).default("home"))
                    .to_owned(),
            )
            .await?;
        manager
            .alter_table(
                Table::alter()
                    .table(Machines::Table)
                    .add_column(string_null(Machines::HomeMachineId))
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("machines_home_machine_id")
                    .table(Machines::Table)
                    .col(Machines::HomeMachineId)
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_index(
                Index::drop()
                    .name("machines_home_machine_id")
                    .table(Machines::Table)
                    .to_owned(),
            )
            .await?;
        for column in [Machines::HomeMachineId, Machines::Role] {
            manager
                .alter_table(
                    Table::alter()
                        .table(Machines::Table)
                        .drop_column(column)
                        .to_owned(),
                )
                .await?;
        }
        Ok(())
    }
}

#[derive(DeriveIden)]
enum Machines {
    Table,
    Role,
    HomeMachineId,
}
