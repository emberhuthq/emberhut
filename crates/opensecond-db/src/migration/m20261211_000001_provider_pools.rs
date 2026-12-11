//! Unified provider failover pools and failover history timeline:
//! - `provider_pools`: ordered pool policies spanning any driver sharing a `continuation_family`.
//! - `failover_events`: structured failover, exhaustion, relink, and manual-reset history.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{
    big_integer, big_integer_null, big_pk_auto, boolean, string, string_null, text, text_null,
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
                    .table(ProviderPools::Table)
                    .col(string(ProviderPools::Id).primary_key())
                    .col(text(ProviderPools::Label))
                    .col(string(ProviderPools::ContinuationFamily))
                    .col(string(ProviderPools::Driver))
                    .col(string_null(ProviderPools::Device))
                    .col(text(ProviderPools::GroupsJson))
                    .col(boolean(ProviderPools::GroupsOnly).default(false))
                    .col(boolean(ProviderPools::Enabled).default(true))
                    .col(big_integer(ProviderPools::DefaultCooldownSecs).default(3600))
                    .col(boolean(ProviderPools::RelinkOnFailover).default(true))
                    .col(text(ProviderPools::MembersJson))
                    .col(big_integer(ProviderPools::CreatedAt))
                    .col(big_integer(ProviderPools::UpdatedAt))
                    .to_owned(),
            )
            .await?;

        manager
            .create_table(
                Table::create()
                    .table(FailoverEvents::Table)
                    .col(big_pk_auto(FailoverEvents::Id))
                    .col(big_integer(FailoverEvents::At))
                    .col(string(FailoverEvents::PoolId))
                    .col(string(FailoverEvents::ContinuationFamily))
                    .col(string(FailoverEvents::Driver))
                    .col(string(FailoverEvents::Device))
                    .col(big_integer_null(FailoverEvents::RoomId))
                    .col(string_null(FailoverEvents::SessionId))
                    .col(string(FailoverEvents::FromInstance))
                    .col(string_null(FailoverEvents::ToInstance))
                    .col(text(FailoverEvents::Reason))
                    .col(string(FailoverEvents::Outcome))
                    .col(text_null(FailoverEvents::Detail))
                    .col(big_integer_null(FailoverEvents::ResumeAt))
                    .to_owned(),
            )
            .await?;

        manager
            .create_index(
                Index::create()
                    .name("idx_failover_events_at")
                    .table(FailoverEvents::Table)
                    .col(FailoverEvents::At)
                    .col(FailoverEvents::Id)
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("idx_failover_events_pool")
                    .table(FailoverEvents::Table)
                    .col(FailoverEvents::PoolId)
                    .col(FailoverEvents::Id)
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("idx_failover_events_room")
                    .table(FailoverEvents::Table)
                    .col(FailoverEvents::RoomId)
                    .col(FailoverEvents::Id)
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        for index in [
            "idx_failover_events_room",
            "idx_failover_events_pool",
            "idx_failover_events_at",
        ] {
            manager
                .drop_index(
                    Index::drop()
                        .name(index)
                        .table(FailoverEvents::Table)
                        .to_owned(),
                )
                .await?;
        }
        manager
            .drop_table(Table::drop().table(FailoverEvents::Table).to_owned())
            .await?;
        manager
            .drop_table(Table::drop().table(ProviderPools::Table).to_owned())
            .await
    }
}

#[derive(DeriveIden)]
enum ProviderPools {
    Table,
    Id,
    Label,
    ContinuationFamily,
    Driver,
    Device,
    GroupsJson,
    GroupsOnly,
    Enabled,
    DefaultCooldownSecs,
    RelinkOnFailover,
    MembersJson,
    CreatedAt,
    UpdatedAt,
}

#[derive(DeriveIden)]
enum FailoverEvents {
    Table,
    Id,
    At,
    PoolId,
    ContinuationFamily,
    Driver,
    Device,
    RoomId,
    SessionId,
    FromInstance,
    ToInstance,
    Reason,
    Outcome,
    Detail,
    ResumeAt,
}
