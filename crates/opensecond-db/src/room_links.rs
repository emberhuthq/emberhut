//! Typed sideways links (`room_links`) across conversation tree nodes (ADR 0038).

use jiff::Timestamp;
use opensecond_core::RoomId;
use sea_orm::sea_query::OnConflict;
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, Condition, DatabaseConnection, EntityTrait,
    QueryFilter, QueryOrder,
};

use crate::entity::room_link;
use crate::time::{instant, millis};
use crate::{DbError, begin_write};

/// A stored sideways link between two conversation tree nodes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StoredRoomLink {
    /// Link id.
    pub id: i64,
    /// Source node.
    pub from: RoomId,
    /// Target node.
    pub to: RoomId,
    /// Link kind (`depends_on`, `informs`, `relates_to`).
    pub kind: String,
    /// Optional note explaining the link.
    pub note: Option<String>,
    /// When the link was created.
    pub created_at: Timestamp,
    /// Who created the link (`assistant`, `worker`, `person`).
    pub created_by: String,
}

/// Reads and writes typed sideways links (`room_links`).
#[derive(Clone, Debug)]
pub struct RoomLinkStore {
    conn: DatabaseConnection,
}

impl RoomLinkStore {
    pub(crate) fn new(conn: DatabaseConnection) -> Self {
        Self { conn }
    }

    /// Looks up a single link by id.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`] or [`DbError::InstantOutOfRange`].
    pub async fn get(&self, id: i64) -> Result<Option<StoredRoomLink>, DbError> {
        room_link::Entity::find_by_id(id)
            .one(&self.conn)
            .await?
            .map(from_row)
            .transpose()
    }

    /// Lists all sideways links ordered by id ascending.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`] or [`DbError::InstantOutOfRange`].
    pub async fn all(&self) -> Result<Vec<StoredRoomLink>, DbError> {
        room_link::Entity::find()
            .order_by_asc(room_link::Column::Id)
            .all(&self.conn)
            .await?
            .into_iter()
            .map(from_row)
            .collect()
    }

    /// Lists every link touching `room` (as `from` or `to`), ordered by id ascending.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`] or [`DbError::InstantOutOfRange`].
    pub async fn touching(&self, room: RoomId) -> Result<Vec<StoredRoomLink>, DbError> {
        room_link::Entity::find()
            .filter(
                Condition::any()
                    .add(room_link::Column::FromRoomId.eq(room.get()))
                    .add(room_link::Column::ToRoomId.eq(room.get())),
            )
            .order_by_asc(room_link::Column::Id)
            .all(&self.conn)
            .await?
            .into_iter()
            .map(from_row)
            .collect()
    }

    /// Inserts or updates a sideways link on `(from, to, kind)`, returning `(row, created)` where
    /// `created` is `true` only if a new row was inserted.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`] (including foreign-key failures) or [`DbError::InstantOutOfRange`].
    pub async fn upsert(
        &self,
        from: RoomId,
        to: RoomId,
        kind: &str,
        note: Option<&str>,
        created_by: &str,
        now: Timestamp,
    ) -> Result<(StoredRoomLink, bool), DbError> {
        let txn = begin_write(&self.conn).await?;
        let existing = room_link::Entity::find()
            .filter(room_link::Column::FromRoomId.eq(from.get()))
            .filter(room_link::Column::ToRoomId.eq(to.get()))
            .filter(room_link::Column::Kind.eq(kind))
            .one(&txn)
            .await?;
        let (row, created) = if let Some(found) = existing {
            let mut active: room_link::ActiveModel = found.into();
            active.note = Set(note.map(str::to_owned));
            let updated = active.update(&txn).await?;
            (from_row(updated)?, false)
        } else {
            let ts = millis(now);
            room_link::Entity::insert(room_link::ActiveModel {
                from_room_id: Set(from.get()),
                to_room_id: Set(to.get()),
                kind: Set(kind.to_owned()),
                note: Set(note.map(str::to_owned)),
                created_at: Set(ts),
                created_by: Set(created_by.to_owned()),
                ..Default::default()
            })
            .on_conflict(
                OnConflict::columns([
                    room_link::Column::FromRoomId,
                    room_link::Column::ToRoomId,
                    room_link::Column::Kind,
                ])
                .update_column(room_link::Column::Note)
                .to_owned(),
            )
            .exec_without_returning(&txn)
            .await?;
            let inserted = room_link::Entity::find()
                .filter(room_link::Column::FromRoomId.eq(from.get()))
                .filter(room_link::Column::ToRoomId.eq(to.get()))
                .filter(room_link::Column::Kind.eq(kind))
                .one(&txn)
                .await?
                .ok_or_else(|| {
                    DbError::Query(sea_orm::DbErr::RecordNotFound(
                        "inserted room_link missing".to_owned(),
                    ))
                })?;
            (from_row(inserted)?, true)
        };
        txn.commit().await?;
        Ok((row, created))
    }

    /// Removes a single link by id; returns `true` if a row was deleted.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn drop_by_id(&self, id: i64) -> Result<bool, DbError> {
        let deleted = room_link::Entity::delete_by_id(id)
            .exec(&self.conn)
            .await?
            .rows_affected;
        Ok(deleted > 0)
    }

    /// Removes links between `from` and `to`.
    ///
    /// - When `kind` is `Some("relates_to")`, matches either `(from, to)` or `(to, from)`.
    /// - When `kind` is `Some(directed)`, matches `(from, to, directed)`.
    /// - When `kind` is `None`, matches any link between `from` and `to` in either direction.
    ///
    /// Returns the number of rows removed.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn drop_between(
        &self,
        from: RoomId,
        to: RoomId,
        kind: Option<&str>,
    ) -> Result<u64, DbError> {
        let either_direction = || {
            Condition::any()
                .add(
                    Condition::all()
                        .add(room_link::Column::FromRoomId.eq(from.get()))
                        .add(room_link::Column::ToRoomId.eq(to.get())),
                )
                .add(
                    Condition::all()
                        .add(room_link::Column::FromRoomId.eq(to.get()))
                        .add(room_link::Column::ToRoomId.eq(from.get())),
                )
        };
        let query = match kind {
            Some("relates_to") => room_link::Entity::delete_many()
                .filter(room_link::Column::Kind.eq("relates_to"))
                .filter(either_direction()),
            Some(directed) => room_link::Entity::delete_many()
                .filter(room_link::Column::FromRoomId.eq(from.get()))
                .filter(room_link::Column::ToRoomId.eq(to.get()))
                .filter(room_link::Column::Kind.eq(directed)),
            None => room_link::Entity::delete_many().filter(either_direction()),
        };
        Ok(query.exec(&self.conn).await?.rows_affected)
    }
}

fn from_row(row: room_link::Model) -> Result<StoredRoomLink, DbError> {
    Ok(StoredRoomLink {
        id: row.id,
        from: RoomId::new(row.from_room_id),
        to: RoomId::new(row.to_room_id),
        kind: row.kind,
        note: row.note,
        created_at: instant(row.created_at)?,
        created_by: row.created_by,
    })
}
