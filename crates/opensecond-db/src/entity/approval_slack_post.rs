//! `approval_slack_posts`: every Slack DM posted for an approval request (one per external
//! approver), so every approver's buttons count and every card updates when it closes.
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes loaders that await nothing for a table without relations"
)]

use sea_orm::entity::prelude::*;

/// One Slack post for an approval request and external approver.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "approval_slack_posts")]
pub(crate) struct Model {
    /// Its approval request.
    #[sea_orm(primary_key, auto_increment = false)]
    pub(crate) request_id: i64,
    /// The external approver who received the DM.
    #[sea_orm(primary_key, auto_increment = false)]
    pub(crate) approver_id: String,
    /// Slack DM channel id.
    pub(crate) channel: String,
    /// Slack message timestamp.
    pub(crate) ts: String,
}

impl ActiveModelBehavior for ActiveModel {}
