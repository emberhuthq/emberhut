//! Capability-gated read-only kernel reader traits (`TaskReader`, `RoomReader`, `TurnReader`).

use std::fmt;

use emberhut_core::task::{ProjectId, Status, TaskId};
use emberhut_core::{MessageId, RoomId};
use futures_util::future::BoxFuture;
use jiff::Timestamp;

use crate::error::PluginError;

/// Read-only task summary exposed to plugins holding `Capability::ReadTasks`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TaskSummary {
    /// Task identifier.
    pub id: TaskId,
    /// Task title.
    pub title: String,
    /// Current workflow status.
    pub status: Status,
    /// Last modification timestamp.
    pub updated_at: Timestamp,
    /// Parent task identifier for subtasks.
    pub parent: Option<TaskId>,
    /// Associated project identifier, if any.
    pub project: Option<ProjectId>,
}

/// Read-only room summary exposed to plugins holding `Capability::ReadRooms`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RoomSummary {
    /// Room identifier.
    pub id: RoomId,
    /// Room display name.
    pub name: String,
    /// Linked task identifier when this room is a task thread.
    pub task: Option<TaskId>,
    /// Whether the room is archived.
    pub archived: bool,
}

/// Read-only turn message summary exposed to plugins holding `Capability::ReadTurns`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TurnMessageSummary {
    /// Message identifier.
    pub id: MessageId,
    /// Room containing the message.
    pub room: RoomId,
    /// Canonical author label (`"owner"`, `"assistant"`, `"event"`, ...).
    pub author: String,
    /// Message text content.
    pub text: String,
    /// Message creation timestamp.
    pub created_at: Timestamp,
}

/// Read-only access to tasks, injected on `PluginContext` for `Capability::ReadTasks`.
pub trait TaskReader: Send + Sync + fmt::Debug {
    /// Fetches a single task summary by identifier.
    fn get_task(&self, id: TaskId) -> BoxFuture<'_, Result<Option<TaskSummary>, PluginError>>;

    /// Lists open tasks (newest updated first), bounded by `limit`.
    fn list_open_tasks(&self, limit: usize)
    -> BoxFuture<'_, Result<Vec<TaskSummary>, PluginError>>;
}

/// Read-only access to rooms, injected on `PluginContext` for `Capability::ReadRooms`.
pub trait RoomReader: Send + Sync + fmt::Debug {
    /// Fetches a single room summary by identifier.
    fn get_room(&self, id: RoomId) -> BoxFuture<'_, Result<Option<RoomSummary>, PluginError>>;

    /// Lists all active and archived rooms.
    fn list_rooms(&self) -> BoxFuture<'_, Result<Vec<RoomSummary>, PluginError>>;
}

/// Read-only access to room turns, injected on `PluginContext` for `Capability::ReadTurns`.
pub trait TurnReader: Send + Sync + fmt::Debug {
    /// Fetches recent messages in `room` in chronological order, bounded by `limit`.
    fn recent_messages(
        &self,
        room: RoomId,
        limit: usize,
    ) -> BoxFuture<'_, Result<Vec<TurnMessageSummary>, PluginError>>;
}
