//! The room a task was made in (`NewTask::room`, written with the task in one insert), when
//! that isn't its project's: an agent's tasks are the tasks made in its room, and only those
//! are its own.

use opensecond_core::RoomId;
use opensecond_core::task::{Task, TaskId};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect};

use super::{TaskStore, rows};
use crate::DbError;
use crate::entity::issue;

impl TaskStore {
    /// The room the task `id` was made in, when one was recorded.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn room_of(&self, id: TaskId) -> Result<Option<RoomId>, DbError> {
        Ok(issue::Entity::find_by_id(id.get())
            .one(&self.conn)
            .await?
            .and_then(|row| row.room)
            .map(RoomId::new))
    }

    /// The tasks made in any of `rooms`, each with the room it was made in.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn made_in(
        &self,
        rooms: &[RoomId],
    ) -> Result<std::collections::BTreeMap<TaskId, RoomId>, DbError> {
        if rooms.is_empty() {
            return Ok(std::collections::BTreeMap::new());
        }
        let found: Vec<(i64, Option<i64>)> = issue::Entity::find()
            .select_only()
            .column(issue::Column::Id)
            .column(issue::Column::Room)
            .filter(issue::Column::Room.is_in(rooms.iter().map(|room| room.get())))
            .into_tuple()
            .all(&self.conn)
            .await?;
        Ok(found
            .into_iter()
            .filter_map(|(id, room)| Some((TaskId::new(id), RoomId::new(room?))))
            .collect())
    }

    /// The tasks made in `room`, the most recently changed first, at most `limit`.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn in_room(&self, room: RoomId, limit: u64) -> Result<Vec<Task>, DbError> {
        rows(
            issue::Entity::find()
                .filter(issue::Column::Room.eq(room.get()))
                .order_by_desc(issue::Column::Updated)
                .order_by_desc(issue::Column::Id)
                .limit(limit)
                .all(&self.conn)
                .await?,
        )
    }
}
