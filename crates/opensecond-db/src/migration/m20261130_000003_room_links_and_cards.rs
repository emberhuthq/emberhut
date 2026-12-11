//! Sideways node links (`room_links`) and distilled node cards (`room_cards`) for ADR 0038 Phase 3.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{big_integer, big_pk_auto, text, text_null};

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
                    .table(RoomCards::Table)
                    .col(big_integer(RoomCards::RoomId).primary_key())
                    .col(text(RoomCards::Body))
                    .col(big_integer(RoomCards::UpdatedAt))
                    .col(text(RoomCards::UpdatedBy))
                    .foreign_key(
                        ForeignKey::create()
                            .from(RoomCards::Table, RoomCards::RoomId)
                            .to(Rooms::Table, Rooms::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("room_cards_updated_at")
                    .table(RoomCards::Table)
                    .col(RoomCards::UpdatedAt)
                    .to_owned(),
            )
            .await?;

        manager
            .create_table(
                Table::create()
                    .table(RoomLinks::Table)
                    .col(big_pk_auto(RoomLinks::Id))
                    .col(big_integer(RoomLinks::FromRoomId))
                    .col(big_integer(RoomLinks::ToRoomId))
                    .col(text(RoomLinks::Kind))
                    .col(text_null(RoomLinks::Note))
                    .col(big_integer(RoomLinks::CreatedAt))
                    .col(text(RoomLinks::CreatedBy))
                    .foreign_key(
                        ForeignKey::create()
                            .from(RoomLinks::Table, RoomLinks::FromRoomId)
                            .to(Rooms::Table, Rooms::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .foreign_key(
                        ForeignKey::create()
                            .from(RoomLinks::Table, RoomLinks::ToRoomId)
                            .to(Rooms::Table, Rooms::Id)
                            .on_delete(ForeignKeyAction::Cascade),
                    )
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("room_links_unique")
                    .table(RoomLinks::Table)
                    .col(RoomLinks::FromRoomId)
                    .col(RoomLinks::ToRoomId)
                    .col(RoomLinks::Kind)
                    .unique()
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("room_links_from")
                    .table(RoomLinks::Table)
                    .col(RoomLinks::FromRoomId)
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("room_links_to")
                    .table(RoomLinks::Table)
                    .col(RoomLinks::ToRoomId)
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        for (index, table) in [
            ("room_links_to", RoomLinks::Table),
            ("room_links_from", RoomLinks::Table),
            ("room_links_unique", RoomLinks::Table),
        ] {
            manager
                .drop_index(Index::drop().name(index).table(table).to_owned())
                .await?;
        }
        manager
            .drop_table(Table::drop().table(RoomLinks::Table).to_owned())
            .await?;
        manager
            .drop_index(
                Index::drop()
                    .name("room_cards_updated_at")
                    .table(RoomCards::Table)
                    .to_owned(),
            )
            .await?;
        manager
            .drop_table(Table::drop().table(RoomCards::Table).to_owned())
            .await
    }
}

#[derive(DeriveIden)]
enum RoomCards {
    Table,
    RoomId,
    Body,
    UpdatedAt,
    UpdatedBy,
}

#[derive(DeriveIden)]
enum RoomLinks {
    Table,
    Id,
    FromRoomId,
    ToRoomId,
    Kind,
    Note,
    CreatedAt,
    CreatedBy,
}

#[derive(DeriveIden)]
enum Rooms {
    Table,
    Id,
}
