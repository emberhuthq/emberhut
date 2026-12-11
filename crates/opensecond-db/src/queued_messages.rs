//! The person's messages held back behind a running turn. Each waits here, out of the chat, until
//! its own turn starts: then it is written to the room's messages (after whatever the earlier
//! turn said, so the chat keeps the order things were answered in) and leaves this table in the
//! same transaction. One dropped before then leaves nothing in the chat.

use std::collections::BTreeSet;

use jiff::Timestamp;
use opensecond_core::message::{Author, Message, NewMessage, ReplyQuote};
use opensecond_core::{FileId, MessageId, QueuedId, RoomId};
use sea_orm::sea_query::Expr;
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, ConnectionTrait, DatabaseConnection,
    EntityTrait, QueryFilter, QueryOrder, QuerySelect,
};
use serde::{Deserialize, Serialize};

use crate::entity::{file, message, queued_message};
use crate::messages::{self, TurnMark};
use crate::time::{instant, millis};
use crate::{DbError, begin_write};

/// A held message.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HeldMessage {
    /// Its own id (the message it becomes gets a [`MessageId`] of its own).
    pub id: QueuedId,
    /// The room it waits in.
    pub room: RoomId,
    /// What it says, whole.
    pub text: String,
    /// What it quotes, in order.
    pub quotes: Vec<ReplyQuote>,
    /// Its files, in order.
    pub files: Vec<FileId>,
    /// When it was sent.
    pub created_at: Timestamp,
}

/// A quote as the table keeps it.
#[derive(Serialize, Deserialize)]
struct StoredQuote {
    target: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    excerpt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    comment: Option<String>,
}

/// Holds, edits, drops and promotes the held messages.
#[derive(Clone, Debug)]
pub struct QueuedMessageStore {
    conn: DatabaseConnection,
}

impl QueuedMessageStore {
    pub(crate) fn new(conn: DatabaseConnection) -> Self {
        Self { conn }
    }

    /// Holds what the person said in `room` at `now`, with its `quotes` and `files`, until its
    /// turn starts.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`], also when the room does not exist.
    pub async fn hold(
        &self,
        room: RoomId,
        text: String,
        quotes: &[ReplyQuote],
        files: &[FileId],
        now: Timestamp,
    ) -> Result<HeldMessage, DbError> {
        let row = queued_message::ActiveModel {
            room_id: Set(room.get()),
            text: Set(text),
            quotes: Set(quotes_json(quotes)),
            files: Set(files_json(files)),
            created_at: Set(millis(now)),
            ..Default::default()
        }
        .insert(&self.conn)
        .await?;
        from_row(row)
    }

    /// The held message with this id, if it still waits.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`], or [`DbError::InstantOutOfRange`] for a corrupt row.
    pub async fn get(&self, id: QueuedId) -> Result<Option<HeldMessage>, DbError> {
        queued_message::Entity::find_by_id(id.get())
            .one(&self.conn)
            .await?
            .map(from_row)
            .transpose()
    }

    /// Every held message, in every room, oldest first.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`], or [`DbError::InstantOutOfRange`] for a corrupt row.
    pub async fn all(&self) -> Result<Vec<HeldMessage>, DbError> {
        queued_message::Entity::find()
            .order_by_asc(queued_message::Column::Id)
            .all(&self.conn)
            .await?
            .into_iter()
            .map(from_row)
            .collect()
    }

    /// Puts `text` in place of what the held message `id` says; its quotes and files stay. The
    /// message as it now is, or `None` when it no longer waits.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`], or [`DbError::InstantOutOfRange`] for a corrupt row.
    pub async fn edit(&self, id: QueuedId, text: String) -> Result<Option<HeldMessage>, DbError> {
        let txn = begin_write(&self.conn).await?;
        let Some(row) = queued_message::Entity::find_by_id(id.get())
            .one(&txn)
            .await?
        else {
            return Ok(None);
        };
        let mut row: queued_message::ActiveModel = row.into();
        row.text = Set(text);
        let row = row.update(&txn).await?;
        txn.commit().await?;
        from_row(row).map(Some)
    }

    /// Drops the held message `id`; whether it still waited.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn remove(&self, id: QueuedId) -> Result<bool, DbError> {
        let gone = queued_message::Entity::delete_by_id(id.get())
            .exec(&self.conn)
            .await?;
        Ok(gone.rows_affected > 0)
    }

    /// Its turn starts: writes the held message `id` to its room's messages, said at `now` and
    /// its turn marked `mark`, and drops it from here, in one transaction. Quotes of messages
    /// and files that no longer exist are left out. The message, or `None` when it no longer
    /// waits.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`], or [`DbError::InstantOutOfRange`] for a corrupt row; then nothing
    /// changes.
    pub async fn promote(
        &self,
        id: QueuedId,
        now: Timestamp,
        mark: Option<TurnMark>,
    ) -> Result<Option<Message>, DbError> {
        let txn = begin_write(&self.conn).await?;
        let Some(row) = queued_message::Entity::find_by_id(id.get())
            .one(&txn)
            .await?
        else {
            return Ok(None);
        };
        let held = from_row(row)?;
        queued_message::Entity::delete_by_id(id.get())
            .exec(&txn)
            .await?;
        let quotes = existing_quotes(&txn, held.quotes).await?;
        let files = existing_files(&txn, held.files).await?;
        let row = messages::insert(
            &txn,
            NewMessage {
                room: held.room,
                author: Author::User,
                text: held.text,
                reply_to: quotes.first().map(|quote| quote.target),
            },
            &files,
            &quotes,
            now,
        )
        .await?;
        if let Some(mark) = mark {
            message::Entity::update_many()
                .col_expr(
                    message::Column::Turn,
                    Expr::value(sea_orm::ActiveEnum::to_value(&message::Turn::from(mark))),
                )
                .filter(message::Column::Id.eq(row.id))
                .exec(&txn)
                .await?;
        }
        txn.commit().await?;
        let mut said = messages::from_row(row)?;
        said.reply_to = quotes.first().map(|quote| quote.target);
        Ok(Some(said))
    }
}

/// The `quotes` whose quoted message still exists, in order.
async fn existing_quotes(
    conn: &impl ConnectionTrait,
    quotes: Vec<ReplyQuote>,
) -> Result<Vec<ReplyQuote>, DbError> {
    if quotes.is_empty() {
        return Ok(quotes);
    }
    let found: BTreeSet<i64> = message::Entity::find()
        .select_only()
        .column(message::Column::Id)
        .filter(message::Column::Id.is_in(quotes.iter().map(|quote| quote.target.get())))
        .into_tuple::<i64>()
        .all(conn)
        .await?
        .into_iter()
        .collect();
    Ok(quotes
        .into_iter()
        .filter(|quote| found.contains(&quote.target.get()))
        .collect())
}

/// The `files` that still exist, in order.
async fn existing_files(
    conn: &impl ConnectionTrait,
    files: Vec<FileId>,
) -> Result<Vec<FileId>, DbError> {
    if files.is_empty() {
        return Ok(files);
    }
    let found: BTreeSet<i64> = file::Entity::find()
        .select_only()
        .column(file::Column::Id)
        .filter(file::Column::Id.is_in(files.iter().map(|file| file.get())))
        .into_tuple::<i64>()
        .all(conn)
        .await?
        .into_iter()
        .collect();
    Ok(files
        .into_iter()
        .filter(|file| found.contains(&file.get()))
        .collect())
}

fn quotes_json(quotes: &[ReplyQuote]) -> String {
    let stored: Vec<StoredQuote> = quotes
        .iter()
        .map(|quote| StoredQuote {
            target: quote.target.get(),
            excerpt: quote.excerpt.clone(),
            comment: quote.comment.clone(),
        })
        .collect();
    serde_json::to_string(&stored).unwrap_or_else(|_| "[]".to_owned())
}

fn files_json(files: &[FileId]) -> String {
    let ids: Vec<i64> = files.iter().map(|file| file.get()).collect();
    serde_json::to_string(&ids).unwrap_or_else(|_| "[]".to_owned())
}

fn from_row(row: queued_message::Model) -> Result<HeldMessage, DbError> {
    // A corrupt list reads as none: the message still goes, with what it says.
    let quotes: Vec<StoredQuote> = serde_json::from_str(&row.quotes).unwrap_or_default();
    let files: Vec<i64> = serde_json::from_str(&row.files).unwrap_or_default();
    Ok(HeldMessage {
        id: QueuedId::new(row.id),
        room: RoomId::new(row.room_id),
        text: row.text,
        quotes: quotes
            .into_iter()
            .map(|quote| ReplyQuote {
                target: MessageId::new(quote.target),
                excerpt: quote.excerpt,
                comment: quote.comment,
            })
            .collect(),
        files: files.into_iter().map(FileId::new).collect(),
        created_at: instant(row.created_at)?,
    })
}
