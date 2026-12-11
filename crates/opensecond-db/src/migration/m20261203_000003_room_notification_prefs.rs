//! Per-room notification preferences (`room_notification_prefs`) keyed by `room_id` with
//! cascade delete when a room is removed.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{big_integer, big_integer_null, text, text_null};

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
                    .table(RoomNotificationPrefs::Table)
                    .col(big_integer(RoomNotificationPrefs::RoomId).primary_key())
                    .col(text(RoomNotificationPrefs::Mode))
                    .col(big_integer_null(RoomNotificationPrefs::MutedUntil))
                    .col(text(RoomNotificationPrefs::Priority))
                    .col(text(RoomNotificationPrefs::Sound))
                    .col(text(RoomNotificationPrefs::Preview))
                    .col(text_null(RoomNotificationPrefs::CustomTitle))
                    .col(text_null(RoomNotificationPrefs::IconKind))
                    .col(text_null(RoomNotificationPrefs::IconGlyph))
                    .col(text_null(RoomNotificationPrefs::IconColor))
                    .col(text_null(RoomNotificationPrefs::IconPath))
                    .col(big_integer(RoomNotificationPrefs::UpdatedAt))
                    .foreign_key(
                        ForeignKey::create()
                            .from(RoomNotificationPrefs::Table, RoomNotificationPrefs::RoomId)
                            .to(Rooms::Table, Rooms::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(Table::drop().table(RoomNotificationPrefs::Table).to_owned())
            .await
    }
}

#[derive(DeriveIden)]
enum RoomNotificationPrefs {
    Table,
    RoomId,
    Mode,
    MutedUntil,
    Priority,
    Sound,
    Preview,
    CustomTitle,
    IconKind,
    IconGlyph,
    IconColor,
    IconPath,
    UpdatedAt,
}

#[derive(DeriveIden)]
enum Rooms {
    Table,
    Id,
}
