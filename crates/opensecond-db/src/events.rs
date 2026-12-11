//! Events: what programs and the server tell the assistant, per room.

use jiff::Timestamp;
use opensecond_core::event::{Event, NewEvent};
use opensecond_core::{EventId, RoomId};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, DatabaseConnection, EntityTrait, PaginatorTrait, QueryFilter,
    QueryOrder, QuerySelect, TryInsertResult,
};

use crate::entity::event;
use crate::time::{instant, millis};
use crate::{DbError, begin_write};

/// Writes and reads events.
#[derive(Clone, Debug)]
pub struct EventStore {
    conn: DatabaseConnection,
}

impl EventStore {
    pub(crate) fn new(conn: DatabaseConnection) -> Self {
        Self { conn }
    }

    /// Stores `new` as told at `at`; none when its key was used already (the event happened).
    ///
    /// # Errors
    ///
    /// [`DbError::Query`], also when its room does not exist.
    pub async fn add(&self, new: NewEvent, at: Timestamp) -> Result<Option<Event>, DbError> {
        let row = event::ActiveModel {
            room_id: Set(new.room.get()),
            kind: Set(new.kind),
            text: Set(new.text),
            at: Set(millis(at)),
            key: Set(new.key),
            handled: Set(new.handled),
            ..Default::default()
        };
        let inserted = event::Entity::insert(row)
            .on_conflict_do_nothing_on([event::Column::Key])
            .exec(&self.conn)
            .await?;
        let TryInsertResult::Inserted(inserted) = inserted else {
            return Ok(None);
        };
        event::Entity::find_by_id(inserted.last_insert_id)
            .one(&self.conn)
            .await?
            .map(from_row)
            .transpose()
    }

    /// Whether an event with this key happened.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn exists(&self, key: &str) -> Result<bool, DbError> {
        Ok(event::Entity::find()
            .filter(event::Column::Key.eq(key))
            .count(&self.conn)
            .await?
            > 0)
    }

    /// When each event of `kind` with one of `keys` was told, for those there are.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`], or [`DbError::InstantOutOfRange`] for a corrupt row.
    pub async fn told_at(
        &self,
        kind: &str,
        keys: &[String],
    ) -> Result<std::collections::BTreeMap<String, Timestamp>, DbError> {
        if keys.is_empty() {
            return Ok(std::collections::BTreeMap::new());
        }
        event::Entity::find()
            .select_only()
            .column(event::Column::Key)
            .column(event::Column::At)
            .filter(event::Column::Kind.eq(kind))
            .filter(event::Column::Key.is_in(keys.iter().map(String::as_str)))
            .into_tuple::<(Option<String>, i64)>()
            .all(&self.conn)
            .await?
            .into_iter()
            .filter_map(|(key, at)| key.map(|key| (key, at)))
            .map(|(key, at)| Ok((key, instant(at)?)))
            .collect()
    }

    /// `room`'s events not read yet, oldest first: the `limit` oldest of them.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`], or [`DbError::InstantOutOfRange`] for a corrupt row.
    pub async fn waiting(&self, room: RoomId, limit: u64) -> Result<Vec<Event>, DbError> {
        event::Entity::find()
            .filter(event::Column::RoomId.eq(room.get()))
            .filter(event::Column::Handled.eq(false))
            .order_by_asc(event::Column::Id)
            .limit(limit)
            .all(&self.conn)
            .await?
            .into_iter()
            .map(from_row)
            .collect()
    }

    /// Each room with events not read yet and its oldest waiting event's id, the room whose news
    /// waits longest first.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn waiting_rooms(&self) -> Result<Vec<(RoomId, EventId)>, DbError> {
        let mut rooms: Vec<(RoomId, EventId)> = event::Entity::find()
            .select_only()
            .column(event::Column::RoomId)
            .column_as(event::Column::Id.min(), "oldest")
            .filter(event::Column::Handled.eq(false))
            .group_by(event::Column::RoomId)
            .into_tuple::<(i64, i64)>()
            .all(&self.conn)
            .await?
            .into_iter()
            .map(|(room, oldest)| (RoomId::new(room), EventId::new(oldest)))
            .collect();
        rooms.sort_by_key(|(_, oldest)| *oldest);
        Ok(rooms)
    }

    /// Marks the events `ids` of `room` not read again (a wake that read them could not start);
    /// how many were.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn unhandle(&self, room: RoomId, ids: &[EventId]) -> Result<u64, DbError> {
        if ids.is_empty() {
            return Ok(0);
        }
        let updated = event::Entity::update_many()
            .col_expr(event::Column::Handled, Expr::value(false))
            .filter(event::Column::RoomId.eq(room.get()))
            .filter(event::Column::Id.is_in(ids.iter().map(|id| id.get())))
            .filter(event::Column::Handled.eq(true))
            .exec(&self.conn)
            .await?;
        Ok(updated.rows_affected)
    }

    /// Takes `room`'s events not read yet, oldest first, `limit` at most: marks them read and
    /// answers them, in one write transaction, so two readers (a wake and the owner's turn
    /// starting) never both take the same event.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`], or [`DbError::InstantOutOfRange`] for a corrupt row.
    pub async fn take_waiting(&self, room: RoomId, limit: u64) -> Result<Vec<Event>, DbError> {
        let txn = begin_write(&self.conn).await?;
        let rows = event::Entity::find()
            .filter(event::Column::RoomId.eq(room.get()))
            .filter(event::Column::Handled.eq(false))
            .order_by_asc(event::Column::Id)
            .limit(limit)
            .all(&txn)
            .await?;
        if !rows.is_empty() {
            event::Entity::update_many()
                .col_expr(event::Column::Handled, Expr::value(true))
                .filter(event::Column::Id.is_in(rows.iter().map(|row| row.id)))
                .exec(&txn)
                .await?;
        }
        txn.commit().await?;
        rows.into_iter()
            .map(|row| {
                from_row(event::Model {
                    handled: true,
                    ..row
                })
            })
            .collect()
    }

    /// How many events, in every room, are not read yet.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn count_waiting(&self) -> Result<u64, DbError> {
        Ok(event::Entity::find()
            .filter(event::Column::Handled.eq(false))
            .count(&self.conn)
            .await?)
    }

    /// Marks `room`'s events up to and including `through` read; how many were waiting.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn handle_through(&self, room: RoomId, through: EventId) -> Result<u64, DbError> {
        let updated = event::Entity::update_many()
            .col_expr(event::Column::Handled, Expr::value(true))
            .filter(event::Column::RoomId.eq(room.get()))
            .filter(event::Column::Id.lte(through.get()))
            .filter(event::Column::Handled.eq(false))
            .exec(&self.conn)
            .await?;
        Ok(updated.rows_affected)
    }

    /// Marks every waiting event of `kind`, in every room, read; how many there were.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn handle_kind(&self, kind: &str) -> Result<u64, DbError> {
        let updated = event::Entity::update_many()
            .col_expr(event::Column::Handled, Expr::value(true))
            .filter(event::Column::Kind.eq(kind))
            .filter(event::Column::Handled.eq(false))
            .exec(&self.conn)
            .await?;
        Ok(updated.rows_affected)
    }
}

fn from_row(row: event::Model) -> Result<Event, DbError> {
    Ok(Event {
        id: EventId::new(row.id),
        room: RoomId::new(row.room_id),
        kind: row.kind,
        text: row.text,
        at: instant(row.at)?,
        key: row.key,
        handled: row.handled,
    })
}
