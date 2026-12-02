//! A program's own ask on a task, with the server's program key as the bearer, never a device's
//! session:
//!
//! - `POST /api/tasks/{id}/ask` ([`ProgramAskRequest`] → [`ProgramAskReply`]) puts the decision
//!   card in front of the person, as the assistant's `task_ask` does, and can alert their phone;
//! - `GET /api/tasks/{id}/answers` ([`TaskAnswers`]) reads the person's answers to the task's
//!   latest ask;
//! - `POST /api/tasks/{id}/ask/withdraw` ([`WithdrawAskRequest`] → [`WithdrawAskReply`]) takes
//!   an open ask down without an answer, when the program settled it some other way.
//!
//! A program that owns a decision (a posting queue, say) puts its card up and reads the answer
//! without waking the assistant. A refusal is an [`ErrorBody`](crate::error::ErrorBody): 401
//! without the program key, 404 for no such task, 400 with the rule's words otherwise.

use serde::{Deserialize, Serialize};

use crate::ids::AskId;
use crate::tasks::{AskKind, TaskStatus};
use crate::time::Timestamp;

/// The longest question, in characters: an alert's text takes it whole.
pub const QUESTION_MAX: usize = 4000;

/// The longest action line, in characters: the card's headline and the alert's title.
pub const ACTION_MAX: usize = 300;

/// The longest context line, in characters.
pub const CONTEXT_MAX: usize = 400;

/// The most bullets in a brief.
pub const BRIEF_MAX: usize = 4;

/// The longest bullet of a brief, in characters.
pub const BRIEF_LINE_MAX: usize = 160;

/// The longest note a withdrawal writes, in characters.
pub const NOTE_MAX: usize = 2000;

/// The ask a program puts to the person on one of the tasks. Its text is the program's own,
/// shown as it is sent.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct ProgramAskRequest {
    /// The question, in full: not blank, at most [`QUESTION_MAX`] characters.
    #[cfg_attr(
        feature = "validate",
        garde(custom(crate::rules::not_blank), length(chars, max = QUESTION_MAX))
    )]
    pub question: String,
    /// The answers, as their buttons say them: at least one; the server takes four plain
    /// answers at most, each different and not blank.
    #[cfg_attr(feature = "validate", garde(length(min = 1)))]
    pub options: Vec<String>,
    /// What the person should do, one short line (the card's headline and the alert's title):
    /// at most [`ACTION_MAX`] characters; made from the question when left out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(length(chars, max = ACTION_MAX)))]
    pub action: Option<String>,
    /// Why now, a line: at most [`CONTEXT_MAX`] characters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(length(chars, max = CONTEXT_MAX)))]
    pub context: Option<String>,
    /// What the answer costs the person: `approve` (only a signed-in device may answer it),
    /// `choose` or `do`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(custom(crate::rules::known_ask_kind)))]
    pub kind: Option<AskKind>,
    /// What the person needs to know to decide: at most [`BRIEF_MAX`] bullets of
    /// [`BRIEF_LINE_MAX`] characters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(custom(crate::rules::ask_brief)))]
    pub brief: Option<Vec<String>>,
    /// The day to decide by, `YYYY-MM-DD`; the task's own when left out, else a week out when it
    /// has no deadline.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub decide_by: Option<String>,
    /// The ask the person already has, checked again: it keeps the time it was first asked.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub same: bool,
    /// Alert the person's phone too, in the task's room.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub alert: bool,
}

/// `POST /api/tasks/{id}/ask`'s answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ProgramAskReply {
    /// Always `true`: a refusal is an `ErrorBody`.
    pub ok: bool,
    /// The ask put: the person's answers to it name it.
    pub ask: AskId,
    /// Whether the person's phone was alerted: `false` when no alert was asked for, or push
    /// isn't set up on the server.
    pub alerted: bool,
}

/// One of the person's answers to an ask, as the task's history says it (`Chose: <answer>`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct TaskAnswer {
    /// When they answered.
    pub at: Timestamp,
    /// The history's line.
    pub text: String,
}

/// `GET /api/tasks/{id}/answers`: the person's answers to the task's latest ask.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct TaskAnswers {
    /// The task's latest ask; `null` when it was never asked anything.
    pub ask: Option<AskId>,
    /// Where the task is now: `waiting` while its ask is open.
    pub status: TaskStatus,
    /// The answers to that ask, oldest first; empty while none came.
    pub answers: Vec<TaskAnswer>,
}

/// `POST /api/tasks/{id}/ask/withdraw`'s body, which may be left out.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct WithdrawAskRequest {
    /// Why it was withdrawn, for the task's history: at most [`NOTE_MAX`] characters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(length(chars, max = NOTE_MAX)))]
    pub note: Option<String>,
}

/// `POST /api/tasks/{id}/ask/withdraw`'s answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct WithdrawAskReply {
    /// Always `true`: a refusal is an `ErrorBody`.
    pub ok: bool,
    /// Whether an open ask was taken down; `false` when the task had none.
    pub withdrawn: bool,
}
