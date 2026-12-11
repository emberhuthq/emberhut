//! `approval_link_nonces`: active one-time signed link nonces per external approver on a
//! request, cleared atomically when the request is decided, withdrawn, or expired.
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes loaders that await nothing for a table without relations"
)]

use sea_orm::entity::prelude::*;

/// An active signed link nonce for a request and external approver.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "approval_link_nonces")]
pub(crate) struct Model {
    /// The SHA-256 hash of the signed link's nonce.
    #[sea_orm(primary_key, auto_increment = false)]
    pub(crate) nonce_hash: Vec<u8>,
    /// The approval request it opens.
    pub(crate) request_id: i64,
    /// The external approver this link was issued to.
    pub(crate) approver_id: String,
}

impl ActiveModelBehavior for ActiveModel {}
