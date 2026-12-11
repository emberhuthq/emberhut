//! Latest per-room conversation context window usage (`room_context_usage`).

use opensecond_core::RoomId;
use opensecond_core::room_context::RoomContextSnapshot;
use sea_orm::sea_query::OnConflict;
use sea_orm::{ActiveValue::Set, DatabaseConnection, EntityTrait};

use crate::DbError;
use crate::entity::room_context_usage;
use crate::time::{instant, millis};

/// Reads and writes per-room conversation context window snapshots (`room_context_usage`).
#[derive(Clone, Debug)]
pub struct RoomContextStore {
    conn: DatabaseConnection,
}

impl RoomContextStore {
    pub(crate) fn new(conn: DatabaseConnection) -> Self {
        Self { conn }
    }

    /// Returns `room`'s latest persisted context snapshot, or `None` when none exists yet.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`] or [`DbError::InstantOutOfRange`].
    pub async fn get(&self, room: RoomId) -> Result<Option<RoomContextSnapshot>, DbError> {
        room_context_usage::Entity::find_by_id(room.get())
            .one(&self.conn)
            .await?
            .map(from_row)
            .transpose()
    }

    /// Inserts or updates `snapshot` atomically for `snapshot.room`.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`] (including foreign-key failures when `snapshot.room` does not exist).
    pub async fn upsert(&self, snapshot: &RoomContextSnapshot) -> Result<(), DbError> {
        let model = room_context_usage::ActiveModel {
            room_id: Set(snapshot.room.get()),
            used_tokens: Set(to_db_u64(snapshot.used_tokens)),
            max_tokens: Set(to_db_u64(snapshot.max_tokens)),
            percent: Set(i32::from(snapshot.percent.min(100))),
            input_tokens: Set(snapshot.input_tokens.map(to_db_u64)),
            cache_read_tokens: Set(snapshot.cache_read_tokens.map(to_db_u64)),
            cache_write_tokens: Set(snapshot.cache_write_tokens.map(to_db_u64)),
            model: Set(snapshot.model.clone()),
            estimated: Set(snapshot.estimated),
            compacted_at: Set(snapshot.compacted_at.map(millis)),
            updated_at: Set(millis(snapshot.updated_at)),
        };
        room_context_usage::Entity::insert(model)
            .on_conflict(
                OnConflict::column(room_context_usage::Column::RoomId)
                    .update_columns([
                        room_context_usage::Column::UsedTokens,
                        room_context_usage::Column::MaxTokens,
                        room_context_usage::Column::Percent,
                        room_context_usage::Column::InputTokens,
                        room_context_usage::Column::CacheReadTokens,
                        room_context_usage::Column::CacheWriteTokens,
                        room_context_usage::Column::Model,
                        room_context_usage::Column::Estimated,
                        room_context_usage::Column::CompactedAt,
                        room_context_usage::Column::UpdatedAt,
                    ])
                    .to_owned(),
            )
            .exec_without_returning(&self.conn)
            .await?;
        Ok(())
    }

    /// Deletes `room`'s context snapshot, returning `true` when a row was removed.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn clear(&self, room: RoomId) -> Result<bool, DbError> {
        let deleted = room_context_usage::Entity::delete_by_id(room.get())
            .exec(&self.conn)
            .await?
            .rows_affected;
        Ok(deleted > 0)
    }
}

fn to_db_u64(value: u64) -> i64 {
    i64::try_from(value).unwrap_or(i64::MAX)
}

fn from_db_u64(value: i64) -> u64 {
    u64::try_from(value).unwrap_or(0)
}

fn from_row(row: room_context_usage::Model) -> Result<RoomContextSnapshot, DbError> {
    Ok(RoomContextSnapshot {
        room: RoomId::new(row.room_id),
        used_tokens: from_db_u64(row.used_tokens),
        max_tokens: from_db_u64(row.max_tokens),
        percent: u8::try_from(row.percent.clamp(0, 100)).unwrap_or(0),
        input_tokens: row.input_tokens.map(from_db_u64),
        cache_read_tokens: row.cache_read_tokens.map(from_db_u64),
        cache_write_tokens: row.cache_write_tokens.map(from_db_u64),
        model: row.model,
        estimated: row.estimated,
        compacted_at: row.compacted_at.map(instant).transpose()?,
        updated_at: instant(row.updated_at)?,
    })
}

#[cfg(test)]
mod tests {
    use sea_orm::EntityTrait;

    use super::*;
    use crate::{Database, DatabaseUrl, entity::room};

    #[tokio::test]
    async fn deleting_room_cascades_to_context_usage() {
        let dir = tempfile::tempdir().unwrap();
        let url = DatabaseUrl::from_path(&dir.path().join("ctx.db")).unwrap();
        let db = Database::connect(&url).await.unwrap();
        let now = jiff::Timestamp::from_second(1_800_000_000).unwrap();
        let created = db.rooms().create("Scratch", now).await.unwrap();
        let store = db.room_context();
        store
            .upsert(&RoomContextSnapshot {
                room: created.id,
                used_tokens: 12_345,
                max_tokens: 200_000,
                percent: 6,
                input_tokens: Some(45),
                cache_read_tokens: Some(12_000),
                cache_write_tokens: Some(300),
                model: Some("claude-opus-5-5".to_owned()),
                estimated: false,
                compacted_at: None,
                updated_at: now,
            })
            .await
            .unwrap();
        assert!(store.get(created.id).await.unwrap().is_some());

        room::Entity::delete_by_id(created.id.get())
            .exec(&store.conn)
            .await
            .unwrap();

        assert_eq!(store.get(created.id).await.unwrap(), None);
    }
}
