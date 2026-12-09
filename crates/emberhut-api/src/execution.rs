//! The work going on, as one list (the state's `executions`, ADR 0044): each task with
//! something live on it (a worker's run, a runner session's turn, an ask for the person, a plan
//! just finished) and each live session no such task covers. A session linked to a task is
//! folded into that task's entry, so the sidebar's live pill and a room's island read the same
//! list and show each piece of work once.

use serde::{Deserialize, Serialize};

use crate::ids::{MachineId, RoomId, SessionId, TaskId};
use crate::open_enum::open_enum;
use crate::time::Timestamp;

open_enum! {
    /// The rules a session runs under.
    pub enum ExecutionPolicy {
        /// An unattended worker for one of the assistant's tasks: its shell commands through the
        /// gate, outward steps held until the person's words cover them.
        Guarded = "guarded",
        /// A coding session the assistant opened for a task on a runner.
        Coding = "coding",
        /// The person's own session.
        Direct = "direct",
    }
}

open_enum! {
    /// Where a piece of work stands.
    pub enum ExecutionState {
        /// A turn runs now.
        Running = "running",
        /// Sent, waiting to start.
        Queued = "queued",
        /// It waits on the person.
        Waiting = "waiting",
        /// Just finished: its plan is all done (ready for review), or it was closed a short
        /// while ago.
        Finished = "finished",
    }
}

/// One piece of work going on, waiting on the person, or just finished.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct Execution {
    /// Its id in the list: `task:<id>`, or `session:<id>` for a session no listed task covers.
    pub id: String,
    /// The rules it runs under.
    pub policy: ExecutionPolicy,
    /// Where it stands.
    pub state: ExecutionState,
    /// Its task (for a session, the first it works on).
    #[serde(default)]
    pub task: Option<TaskId>,
    /// Its task's key (`T-12`).
    #[serde(default)]
    pub key: Option<String>,
    /// The session doing it (`r-…`, or `w-<task>` for a worker), when one is.
    #[serde(default)]
    pub session: Option<SessionId>,
    /// The room it belongs to: the room its task's thread sits in, else its project's room,
    /// else Main; a session's own room otherwise.
    pub room: RoomId,
    /// Its title.
    pub title: String,
    /// What it is on now: its plan's current step, else its session's live line.
    #[serde(default)]
    pub step: Option<String>,
    /// The machine it runs on.
    #[serde(default)]
    pub machine: Option<MachineId>,
    /// That machine in words.
    #[serde(default)]
    pub place: Option<String>,
    /// Its plan's steps done.
    #[serde(default)]
    pub plan_done: Option<u32>,
    /// Its plan's steps counted (none: no plan).
    #[serde(default)]
    pub plan_total: Option<u32>,
    /// Since when its state holds.
    #[serde(default)]
    pub since: Option<Timestamp>,
    /// When it last changed.
    pub updated: Timestamp,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_execution_reads_and_writes_in_camel_case() {
        let json = r#"{"id":"task:5","policy":"coding","state":"running","task":5,"key":"T-5",
            "session":"r-ab","room":4,"title":"Fix the lexer","step":"Run the tests",
            "machine":"pc","place":"Linux PC","planDone":2,"planTotal":7,
            "since":"2026-12-09T10:00:00Z","updated":"2026-12-09T10:05:00Z"}"#;
        let e: Execution = serde_json::from_str(json).unwrap();
        assert_eq!(e.policy, ExecutionPolicy::Coding);
        assert_eq!(e.state, ExecutionState::Running);
        assert_eq!(e.plan_total, Some(7));
        let back = serde_json::to_value(&e).unwrap();
        assert_eq!(back["planDone"], 2);
        assert_eq!(back["room"], 4);
    }

    #[test]
    fn a_word_it_does_not_know_still_reads() {
        let e: Execution = serde_json::from_str(
            r#"{"id":"session:r-1","policy":"remote","state":"paused","room":1,"title":"x",
                "updated":"2026-12-09T10:05:00Z"}"#,
        )
        .unwrap();
        assert_eq!(e.task, None);
        assert_ne!(e.policy, ExecutionPolicy::Direct);
        assert_ne!(e.state, ExecutionState::Running);
    }
}
