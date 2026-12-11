//! Tasks the assistant proposes in the chat: a small card under one of its answers that the
//! person starts or sets aside in place.
//!
//! The assistant proposes with its `propose_task` tool; the proposal goes out with its answer
//! ([`crate::chat::ChatMessage::proposals`]). Nothing is made until the person taps Start
//! ([`crate::paths::ROOM_PROPOSAL_START`]): then the server branches a task thread from the
//! answer and the card points at it. Not now ([`crate::paths::ROOM_PROPOSAL_DISMISS`]) sets it
//! aside. Neither asks anything of the person elsewhere.

use serde::{Deserialize, Serialize};

use crate::ids::{ProposalId, RoomId, TaskId};
use crate::open_enum::open_enum;

open_enum! {
    /// What a proposal would start.
    pub enum ProposalKind {
        /// A piece of work, done once in its own thread.
        Task = "task",
        /// Something done again on a schedule: its thread sets the routine up.
        Routine = "routine",
    }
}

open_enum! {
    /// Where a proposal is.
    pub enum ProposalState {
        /// Offered; the person hasn't picked yet.
        Proposed = "proposed",
        /// Started: `taskId` and `threadRoom` say where it runs.
        Started = "started",
        /// Set aside with Not now.
        Dismissed = "dismissed",
    }
}

/// A task the assistant proposed under an answer, as the card shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct TaskProposal {
    /// Its id: the start and dismiss routes name it.
    pub id: ProposalId,
    /// A task or a routine.
    pub kind: ProposalKind,
    /// A few words: the card's title.
    pub title: String,
    /// What it would do, a sentence or two.
    pub summary: String,
    /// What it covers, on one line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
    /// About how long it would take (`about an hour`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub eta: Option<String>,
    /// Proposed, started or dismissed.
    pub state: ProposalState,
    /// The task it started. Sent once started.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_id: Option<TaskId>,
    /// That task's key (`E-42`). Sent once started.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_key: Option<String>,
    /// The thread room it runs in. Sent once started.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_room: Option<RoomId>,
}

/// `POST /api/rooms/{id}/proposals/{proposal_id}/start` and `.../dismiss`'s answer: the
/// proposal as it is now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ProposalReply {
    /// Always `true`; refusals return [`crate::error::ErrorBody`].
    pub ok: bool,
    /// The proposal after the change.
    pub proposal: TaskProposal,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_proposal_reads_and_writes_camel_case_and_leaves_out_what_it_lacks() {
        let proposal = TaskProposal {
            id: ProposalId::new(3),
            kind: ProposalKind::Task,
            title: "Tidy the release notes".to_owned(),
            summary: "Group the fixes and cut the repeats.".to_owned(),
            scope: Some("docs only".to_owned()),
            eta: None,
            state: ProposalState::Started,
            task_id: Some(TaskId::new(42)),
            task_key: Some("E-42".to_owned()),
            thread_room: Some(RoomId::new(9)),
        };
        let json = serde_json::to_value(&proposal).unwrap();
        assert_eq!(json["kind"], "task");
        assert_eq!(json["state"], "started");
        assert_eq!(json["taskId"], 42);
        assert_eq!(json["threadRoom"], 9);
        assert!(json.get("eta").is_none());
        assert_eq!(
            serde_json::from_value::<TaskProposal>(json).unwrap(),
            proposal
        );
        let newer: TaskProposal = serde_json::from_value(serde_json::json!({
            "id": 1, "kind": "errand", "title": "t", "summary": "s", "state": "parked"
        }))
        .unwrap();
        assert_eq!(newer.kind, ProposalKind::from("errand"));
        assert!(!newer.state.is_known());
    }
}
