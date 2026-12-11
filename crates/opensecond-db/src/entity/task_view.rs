//! `task_views`: the person's saved views of the Tasks list.
#![expect(
    clippy::unused_async_trait_impl,
    reason = "sea-orm's model macro writes async methods with nothing to await for an entity \
              without relations"
)]

use sea_orm::entity::prelude::*;

/// A saved view.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "task_views")]
pub(crate) struct Model {
    /// Its id.
    #[sea_orm(primary_key)]
    pub(crate) id: i64,
    /// Its name.
    pub(crate) name: String,
    /// Its filter, as the API writes it (JSON).
    pub(crate) filter: String,
    /// Its order's word; NULL for the board's.
    pub(crate) sort: Option<String>,
    /// 1 when it shows at the top of Tasks.
    pub(crate) pinned: i32,
    /// Its place among the pinned ones.
    pub(crate) position: i32,
    /// When it was saved (ms).
    pub(crate) created: i64,
    /// When it last changed (ms).
    pub(crate) updated: i64,
}

impl ActiveModelBehavior for ActiveModel {}
