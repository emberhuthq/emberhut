//! Adds `plugin_migrations` to track per-plugin versioned schema migrations and checksums.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{big_integer, integer, string};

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
                    .table(PluginMigrations::Table)
                    .col(string(PluginMigrations::PluginId))
                    .col(integer(PluginMigrations::Version))
                    .col(string(PluginMigrations::Checksum))
                    .col(big_integer(PluginMigrations::AppliedAt))
                    .primary_key(
                        Index::create()
                            .col(PluginMigrations::PluginId)
                            .col(PluginMigrations::Version),
                    )
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(Table::drop().table(PluginMigrations::Table).to_owned())
            .await
    }
}

#[derive(DeriveIden)]
enum PluginMigrations {
    Table,
    PluginId,
    Version,
    Checksum,
    AppliedAt,
}
