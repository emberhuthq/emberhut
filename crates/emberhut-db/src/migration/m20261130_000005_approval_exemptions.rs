//! `approval_exemptions`: per agent, the kinds of step that need no approval for targets
//! matching a pattern, whatever the kind's policy says.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{big_pk_auto, string, text};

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
                    .table(ApprovalExemptions::Table)
                    .col(big_pk_auto(ApprovalExemptions::Id))
                    .col(string(ApprovalExemptions::AgentId))
                    .col(string(ApprovalExemptions::Kind))
                    .col(text(ApprovalExemptions::Target))
                    .foreign_key(
                        ForeignKey::create()
                            .from(ApprovalExemptions::Table, ApprovalExemptions::AgentId)
                            .to(ConfiguredAgents::Table, ConfiguredAgents::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("approval_exemptions_agent")
                    .table(ApprovalExemptions::Table)
                    .col(ApprovalExemptions::AgentId)
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(Table::drop().table(ApprovalExemptions::Table).to_owned())
            .await
    }
}

#[derive(DeriveIden, Clone, Copy)]
enum ApprovalExemptions {
    Table,
    Id,
    AgentId,
    Kind,
    Target,
}

#[derive(DeriveIden, Clone, Copy)]
enum ConfiguredAgents {
    Table,
    Id,
}
