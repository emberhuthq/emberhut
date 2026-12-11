//! `lab_labels`: the owner's verdict on a gate's receipt, one per receipt.
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes loaders that await nothing for a table without relations"
)]

use sea_orm::entity::prelude::*;

/// One label.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "lab_labels")]
pub(crate) struct Model {
    /// The receipt labeled (`perceive:<decision>`, `focus:<event>`, `beliefs:<event>`).
    #[sea_orm(primary_key, auto_increment = false)]
    pub(crate) receipt_id: String,
    /// The verdict (`right`, `wrong_should_wake`, `wrong_stay_quiet`, `wrong_cluster`,
    /// `wrong_revision`).
    pub(crate) verdict: String,
    /// A short note, if any.
    pub(crate) note: Option<String>,
    /// When it was labeled (epoch millis).
    pub(crate) labeled_at: i64,
}

impl ActiveModelBehavior for ActiveModel {}
