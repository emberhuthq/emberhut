//! The person's saved views of the Tasks list: a name, a filter and an order. The filter is kept
//! as the API writes it; this store doesn't read it.

use jiff::Timestamp;
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, DatabaseConnection, EntityTrait, IntoActiveModel,
    QueryOrder,
};

use crate::DbError;
use crate::entity::task_view;
use crate::time::{instant, millis};

/// A saved view as it is kept.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StoredView {
    /// Its id.
    pub id: i64,
    /// Its name.
    pub name: String,
    /// Its filter, as the API writes it.
    pub filter: String,
    /// Its order's word; none for the board's.
    pub sort: Option<String>,
    /// Shown at the top of Tasks.
    pub pinned: bool,
    /// Its place among the pinned ones.
    pub position: i32,
    /// When it last changed.
    pub updated: Timestamp,
}

/// What a change to a saved view sets; `None` leaves a field as it is.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ViewChange {
    /// A new name.
    pub name: Option<String>,
    /// A new filter.
    pub filter: Option<String>,
    /// A new order (`Some(None)`: the board's).
    pub sort: Option<Option<String>>,
    /// Pinned or not.
    pub pinned: Option<bool>,
    /// A new place.
    pub position: Option<i32>,
}

/// Reads and writes saved views.
#[derive(Clone, Debug)]
pub struct TaskViewStore {
    conn: DatabaseConnection,
}

fn stored(row: task_view::Model) -> Result<StoredView, DbError> {
    Ok(StoredView {
        id: row.id,
        name: row.name,
        filter: row.filter,
        sort: row.sort,
        pinned: row.pinned != 0,
        position: row.position,
        updated: instant(row.updated)?,
    })
}

impl TaskViewStore {
    pub(crate) fn new(conn: DatabaseConnection) -> Self {
        Self { conn }
    }

    /// Every saved view: by place, then oldest first.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn list(&self) -> Result<Vec<StoredView>, DbError> {
        task_view::Entity::find()
            .order_by_asc(task_view::Column::Position)
            .order_by_asc(task_view::Column::Id)
            .all(&self.conn)
            .await?
            .into_iter()
            .map(stored)
            .collect()
    }

    /// Saves a view, after the others.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn create(
        &self,
        name: &str,
        filter: &str,
        sort: Option<&str>,
        pinned: bool,
        now: Timestamp,
    ) -> Result<StoredView, DbError> {
        let last = task_view::Entity::find()
            .order_by_desc(task_view::Column::Position)
            .one(&self.conn)
            .await?
            .map_or(0, |row| row.position.saturating_add(1));
        let row = task_view::ActiveModel {
            name: Set(name.to_owned()),
            filter: Set(filter.to_owned()),
            sort: Set(sort.map(str::to_owned)),
            pinned: Set(i32::from(pinned)),
            position: Set(last),
            created: Set(millis(now)),
            updated: Set(millis(now)),
            ..Default::default()
        }
        .insert(&self.conn)
        .await?;
        stored(row)
    }

    /// Changes view `id`; `None` when there is no such view.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn update(
        &self,
        id: i64,
        change: ViewChange,
        now: Timestamp,
    ) -> Result<Option<StoredView>, DbError> {
        let Some(row) = task_view::Entity::find_by_id(id).one(&self.conn).await? else {
            return Ok(None);
        };
        let mut row = row.into_active_model();
        if let Some(name) = change.name {
            row.name = Set(name);
        }
        if let Some(filter) = change.filter {
            row.filter = Set(filter);
        }
        if let Some(sort) = change.sort {
            row.sort = Set(sort);
        }
        if let Some(pinned) = change.pinned {
            row.pinned = Set(i32::from(pinned));
        }
        if let Some(position) = change.position {
            row.position = Set(position);
        }
        row.updated = Set(millis(now));
        stored(row.update(&self.conn).await?).map(Some)
    }

    /// Drops view `id`; whether there was one.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn delete(&self, id: i64) -> Result<bool, DbError> {
        let gone = task_view::Entity::delete_by_id(id).exec(&self.conn).await?;
        Ok(gone.rows_affected > 0)
    }
}
