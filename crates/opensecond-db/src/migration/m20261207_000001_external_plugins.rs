//! Adds `external_plugins` to persist installed out-of-process plugins and explicit
//! capability approvals (`ADR 0042` Phase 3).

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{
    big_integer, big_integer_null, boolean, string, string_null, text,
};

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
                    .table(ExternalPlugins::Table)
                    .col(string(ExternalPlugins::Id).primary_key())
                    .col(string(ExternalPlugins::Name))
                    .col(string(ExternalPlugins::Version))
                    .col(string(ExternalPlugins::Description))
                    .col(string(ExternalPlugins::EndpointUrl))
                    .col(string_null(ExternalPlugins::McpEndpointUrl))
                    .col(string(ExternalPlugins::Transport))
                    .col(text(ExternalPlugins::ManifestJson))
                    .col(text(ExternalPlugins::DeclaredCapabilitiesJson))
                    .col(text(ExternalPlugins::ApprovedCapabilitiesJson))
                    .col(boolean(ExternalPlugins::CapabilitiesApproved).default(false))
                    .col(boolean(ExternalPlugins::Enabled).default(false))
                    .col(text(ExternalPlugins::ConfigJson).default("{}"))
                    .col(big_integer(ExternalPlugins::InstalledAt))
                    .col(big_integer_null(ExternalPlugins::ApprovedAt))
                    .col(big_integer(ExternalPlugins::UpdatedAt))
                    .col(big_integer_null(ExternalPlugins::LastProbedAt))
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(Table::drop().table(ExternalPlugins::Table).to_owned())
            .await
    }
}

#[derive(DeriveIden)]
enum ExternalPlugins {
    Table,
    Id,
    Name,
    Version,
    Description,
    EndpointUrl,
    McpEndpointUrl,
    Transport,
    ManifestJson,
    DeclaredCapabilitiesJson,
    ApprovedCapabilitiesJson,
    CapabilitiesApproved,
    Enabled,
    ConfigJson,
    InstalledAt,
    ApprovedAt,
    UpdatedAt,
    LastProbedAt,
}
