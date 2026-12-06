//! Capability-gated read-only kernel reader traits (`TaskReader`, `RoomReader`, `TurnReader`,
//! `CalendarReader`, `MemoryReader`).

use std::fmt;

use emberhut_core::memory::facts::Fact;
use emberhut_core::memory::forget::Tombstone;
use emberhut_core::memory::learning::{Correction, Lesson, Trial};
use emberhut_core::memory::recall::{Filter, Found};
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

/// Read-only upcoming calendar event summary exposed to plugins holding `Capability::ReadCalendar`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CalendarEventSummary {
    /// Event title.
    pub title: String,
    /// RFC 3339 or local start string.
    pub start: String,
    /// Optional end timestamp string.
    pub end: Option<String>,
    /// Optional calendar event kind (e.g., `"focus"`).
    pub kind: Option<String>,
    /// Optional event location.
    pub location: Option<String>,
    /// Optional attendee count.
    pub people: Option<u32>,
    /// Optional meeting notes.
    pub notes: Option<String>,
    /// Whether this event spans the whole day.
    pub all_day: bool,
}

/// Read-only access to upcoming calendar events, injected on `PluginContext` for
/// `Capability::ReadCalendar`.
pub trait CalendarReader: Send + Sync + fmt::Debug {
    /// Lists timed events starting strictly between `from` and `to`.
    fn events_starting(
        &self,
        from: Timestamp,
        to: Timestamp,
    ) -> BoxFuture<'_, Result<Vec<CalendarEventSummary>, PluginError>>;
}

/// Read-only memory state snapshot exposed to plugins holding `Capability::ReadMemory`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct MemorySnapshot {
    /// Active rules on trial, oldest first.
    pub trials: Vec<Trial>,
    /// Corrections logged within the trial review lookback window.
    pub recent_corrections: Vec<Correction>,
    /// Noticed correction candidates awaiting triage.
    pub untriaged_candidates: Vec<Correction>,
    /// Facts awaiting owner confirmation.
    pub pending_facts: Vec<Fact>,
}

/// Read-only recall index telemetry exposed via [`MemoryReader::recall_stats`].
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RecallIndexStats {
    /// Total indexed document pieces in the recall index.
    pub indexed_docs: u64,
    /// Number of pieces currently holding an embedding vector.
    pub embedded_docs: usize,
    /// Whether an external embedding model is configured and active.
    pub has_embedder: bool,
    /// Recorded embedding model mark (`<model> <dim>`), if known.
    pub embed_model: Option<String>,
}

/// Read-only access to memory facts, rules, tombstones, and recall, injected on `PluginContext`
/// for `Capability::ReadMemory`.
pub trait MemoryReader: Send + Sync + fmt::Debug {
    /// Captures the current read-only memory snapshot used by review and digest plugins.
    fn snapshot(&self) -> BoxFuture<'_, Result<MemorySnapshot, PluginError>>;

    /// Lists facts (optionally filtered to `category`), newest updated first.
    fn list_facts<'a>(
        &'a self,
        _category: Option<&'a str>,
    ) -> BoxFuture<'a, Result<Vec<Fact>, PluginError>> {
        Box::pin(async { Ok(Vec::new()) })
    }

    /// Lists owner-approved standing rules (`lessons`), ordered by id.
    fn list_lessons(&self) -> BoxFuture<'_, Result<Vec<Lesson>, PluginError>> {
        Box::pin(async { Ok(Vec::new()) })
    }

    /// Lists recorded forget tombstones.
    fn list_tombstones(&self) -> BoxFuture<'_, Result<Vec<Tombstone>, PluginError>> {
        Box::pin(async { Ok(Vec::new()) })
    }

    /// Executes a read-only hybrid search against the recall index.
    fn search_recall<'a>(
        &'a self,
        _query: &'a str,
        _limit: usize,
        _filter: &'a Filter,
    ) -> BoxFuture<'a, Result<Found, PluginError>> {
        Box::pin(async {
            Ok(Found {
                hits: Vec::new(),
                meaning: false,
                indexed: 0,
                embedded: 0,
            })
        })
    }

    /// Reads current recall index counts and embedding model metadata.
    fn recall_stats(&self) -> BoxFuture<'_, Result<RecallIndexStats, PluginError>> {
        Box::pin(async { Ok(RecallIndexStats::default()) })
    }

    /// Resolves a project's display name by identifier.
    fn project_name(&self, _id: ProjectId) -> BoxFuture<'_, Result<Option<String>, PluginError>> {
        Box::pin(async { Ok(None) })
    }
}
