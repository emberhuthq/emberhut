//! The Lab's ground truth: `lab_labels` keeps the owner's one-click verdict on a gate's
//! receipt (a Perceive decision, a Focus routing, a Beliefs withdrawal), keyed by the
//! receipt's id, so the labeled cases feed calibration and evals. One label per receipt; a
//! new verdict replaces the old.

use sea_orm_migration::async_trait::async_trait;
use sea_orm_migration::prelude::*;
use sea_orm_migration::schema::{big_integer, string, text, text_null};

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
                    .table(LabLabels::Table)
                    .col(string(LabLabels::ReceiptId).primary_key())
                    .col(text(LabLabels::Verdict))
                    .col(text_null(LabLabels::Note))
                    .col(big_integer(LabLabels::LabeledAt))
                    .to_owned(),
            )
            .await?;
        manager
            .create_index(
                Index::create()
                    .name("lab_labels_labeled_at")
                    .table(LabLabels::Table)
                    .col(LabLabels::LabeledAt)
                    .to_owned(),
            )
            .await
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_index(
                Index::drop()
                    .name("lab_labels_labeled_at")
                    .table(LabLabels::Table)
                    .to_owned(),
            )
            .await?;
        manager
            .drop_table(Table::drop().table(LabLabels::Table).to_owned())
            .await
    }
}

#[derive(DeriveIden)]
enum LabLabels {
    Table,
    ReceiptId,
    Verdict,
    Note,
    LabeledAt,
}
