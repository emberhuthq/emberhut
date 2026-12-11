//! Multi-approver Slack posts and per-approver signed links, plus verified external
//! identities on `trusted_requesters` and server-recorded `issues.verified_requester`.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{big_integer, blob, string, text_null};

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
                    .table(ApprovalSlackPosts::Table)
                    .col(big_integer(ApprovalSlackPosts::RequestId))
                    .col(string(ApprovalSlackPosts::ApproverId))
                    .col(string(ApprovalSlackPosts::Channel))
                    .col(string(ApprovalSlackPosts::Ts))
                    .primary_key(
                        Index::create()
                            .col(ApprovalSlackPosts::RequestId)
                            .col(ApprovalSlackPosts::ApproverId),
                    )
                    .foreign_key(
                        ForeignKey::create()
                            .from(ApprovalSlackPosts::Table, ApprovalSlackPosts::RequestId)
                            .to(ApprovalRequests::Table, ApprovalRequests::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await?;

        manager
            .create_table(
                Table::create()
                    .table(ApprovalLinkNonces::Table)
                    .col(blob(ApprovalLinkNonces::NonceHash).primary_key())
                    .col(big_integer(ApprovalLinkNonces::RequestId))
                    .col(string(ApprovalLinkNonces::ApproverId))
                    .foreign_key(
                        ForeignKey::create()
                            .from(ApprovalLinkNonces::Table, ApprovalLinkNonces::RequestId)
                            .to(ApprovalRequests::Table, ApprovalRequests::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("approval_link_nonces_request")
                    .table(ApprovalLinkNonces::Table)
                    .col(ApprovalLinkNonces::RequestId)
                    .to_owned(),
            )
            .await?;

        for col in [
            TrustedRequesters::ChannelKind,
            TrustedRequesters::Workspace,
            TrustedRequesters::UserId,
        ] {
            manager
                .alter_table(
                    Table::alter()
                        .table(TrustedRequesters::Table)
                        .add_column(text_null(col))
                        .to_owned(),
                )
                .await?;
        }

        manager
            .alter_table(
                Table::alter()
                    .table(Issues::Table)
                    .add_column(text_null(Issues::VerifiedRequester))
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .alter_table(
                Table::alter()
                    .table(Issues::Table)
                    .drop_column(Issues::VerifiedRequester)
                    .to_owned(),
            )
            .await?;

        for col in [
            TrustedRequesters::UserId,
            TrustedRequesters::Workspace,
            TrustedRequesters::ChannelKind,
        ] {
            manager
                .alter_table(
                    Table::alter()
                        .table(TrustedRequesters::Table)
                        .drop_column(col)
                        .to_owned(),
                )
                .await?;
        }

        manager
            .drop_table(Table::drop().table(ApprovalLinkNonces::Table).to_owned())
            .await?;
        manager
            .drop_table(Table::drop().table(ApprovalSlackPosts::Table).to_owned())
            .await
    }
}

#[derive(DeriveIden, Clone, Copy)]
enum ApprovalSlackPosts {
    Table,
    RequestId,
    ApproverId,
    Channel,
    Ts,
}

#[derive(DeriveIden, Clone, Copy)]
enum ApprovalLinkNonces {
    Table,
    NonceHash,
    RequestId,
    ApproverId,
}

#[derive(DeriveIden)]
enum ApprovalRequests {
    Table,
    Id,
}

#[derive(DeriveIden, Clone, Copy)]
enum TrustedRequesters {
    Table,
    ChannelKind,
    Workspace,
    UserId,
}

#[derive(DeriveIden)]
enum Issues {
    Table,
    VerifiedRequester,
}
