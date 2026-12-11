//! The one kernel command a plugin may run on tasks' asks, for `Capability::ResolveAsks`: read
//! the asks waiting on the person, and take one down that something else settled, with a note
//! that says what. The kernel writes the note to the task's history and sends the task back
//! to work, exactly as when a program withdraws an ask.

use std::fmt;

use futures_util::future::BoxFuture;
use jiff::Timestamp;
use opensecond_core::task::{Status, TaskId};

use crate::error::PluginError;

/// An ask waiting on the person.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WaitingAsk {
    /// The task asking.
    pub task_id: TaskId,
    /// The task's title.
    pub title: String,
    /// The ask's question.
    pub question: String,
    /// The ask's short action line, when it has one.
    pub action: Option<String>,
    /// The ask's brief lines.
    pub brief: Vec<String>,
    /// When it was first asked.
    pub asked_at: Timestamp,
}

/// Where a task ended up, and when, once it is closed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TaskClosed {
    /// `Done` or `Canceled`.
    pub status: Status,
    /// When it was closed (done), else when it last changed.
    pub at: Timestamp,
}

/// Reads waiting asks and withdraws settled ones, injected on `PluginContext` for
/// `Capability::ResolveAsks`.
pub trait AskResolver: Send + Sync + fmt::Debug {
    /// Every ask waiting on the person now.
    fn waiting_asks(&self) -> BoxFuture<'_, Result<Vec<WaitingAsk>, PluginError>>;

    /// Whether, and when, a task was closed; none while it is open or when there is no such
    /// task.
    fn closed(&self, id: TaskId) -> BoxFuture<'_, Result<Option<TaskClosed>, PluginError>>;

    /// Takes the task's open ask down, its history saying `Ask withdrawn: <note>`; whether
    /// there was an open ask to take down.
    fn withdraw_ask(&self, id: TaskId, note: String) -> BoxFuture<'_, Result<bool, PluginError>>;
}
