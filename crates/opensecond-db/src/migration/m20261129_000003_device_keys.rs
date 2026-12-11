//! A device's identity key and its live relay ticket, on its row:
//!
//! - `devices.identity_key`: the device's Ed25519 public key, once it has proved it holds it
//!   (at a direct pairing with its signature, or as the key of the sealed session it paired
//!   in). A key is on at most one row: the unique index refuses a second, and a pairing that
//!   proves a key already on a row replaces that row first. Signing a row out clears it.
//! - `devices.relay_ticket`: the id of the relay ticket the machine gave the row last, so a
//!   newer one, or signing the row out, retires it at the relay.
//!
//! Both are empty for every existing row.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::blob_null;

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
                    .table(Devices::Table)
                    .add_column(blob_null(Devices::IdentityKey))
                    .to_owned(),
            )
            .await?;
        manager
            .alter_table(
                Table::alter()
                    .table(Devices::Table)
                    .add_column(blob_null(Devices::RelayTicket))
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("devices_identity_key")
                    .table(Devices::Table)
                    .col(Devices::IdentityKey)
                    .unique()
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_index(
                Index::drop()
                    .name("devices_identity_key")
                    .table(Devices::Table)
                    .to_owned(),
            )
            .await?;
        for column in [Devices::RelayTicket, Devices::IdentityKey] {
            manager
                .alter_table(
                    Table::alter()
                        .table(Devices::Table)
                        .drop_column(column)
                        .to_owned(),
                )
                .await?;
        }
        Ok(())
    }
}

#[derive(DeriveIden)]
enum Devices {
    Table,
    IdentityKey,
    RelayTicket,
}
