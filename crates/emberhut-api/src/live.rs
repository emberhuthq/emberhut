//! The reply as it is being written: `GET /api/live?room=`, a stream of server-sent events.
//!
//! The stream is `text/event-stream`. Each event is one line, `data: <json>`, then a blank line,
//! and its JSON is a [`LiveEvent`]: a [`Live`] object while the assistant works
//! ([`LiveEvent::Working`]), and `null` when nothing is being written ([`LiveEvent::Idle`]: its
//! turn has ended and the answer is in the chat now, so fetch the state). The first event, sent
//! at once, is the room as it is. A comment line `: ping` comes every [`PING_INTERVAL_SECS`]
//! seconds so proxies keep a quiet stream open. The events carry no `event:` or `id:` field.

use serde::{Deserialize, Serialize};

use crate::ids::RoomId;
use crate::open_enum::open_enum;

/// How often the server writes a `: ping` comment on a quiet stream, in seconds.
pub const PING_INTERVAL_SECS: u64 = 15;

/// The most steps a [`Live`] carries: the latest ones of its turn.
pub const MAX_STEPS: usize = 20;

/// What the assistant is doing while it works in a room.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct Live {
    /// The answer so far. May stay empty until the final answer reaches the chat.
    pub text: String,
    /// Its current step, one plain line; none at the very start.
    pub doing: Option<String>,
    /// The turn's steps so far, oldest first, at most [`MAX_STEPS`] (the latest): its thinking,
    /// tool calls, helper agents and the agent's own work (compaction). Left out when there are
    /// none, so a client that only reads `doing` sees the same object as before.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steps: Vec<LiveStep>,
}

/// One step of a turn, as the assistant's activity trail shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct LiveStep {
    /// Its id, unique within the turn: a tool call's own id, or one the server gives.
    pub id: String,
    /// What kind of step it is.
    pub kind: LiveStepKind,
    /// What it does, one plain line (`Reading main.rs`, `Thinking…`).
    pub label: String,
    /// Where it is.
    pub status: LiveStepStatus,
    /// What it did, when the server knows: the files it touched, its command and exit code, an
    /// edit's diff. The live stream leaves out diffs and outputs (a trace keeps them,
    /// [`crate::trace`]); a step on a private path has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<StepDetail>,
}

impl LiveStep {
    /// The step as the live stream sends it: its detail without diff or output.
    #[must_use]
    pub fn light(&self) -> Self {
        Self {
            detail: self.detail.as_ref().map(StepDetail::light),
            ..self.clone()
        }
    }
}

/// What a step did: the files it touched, its command and how it ended, an edit's diff.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct StepDetail {
    /// The files it read or changed.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<TouchedFile>,
    /// The command it ran, masked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    /// The command's exit code, once it ended.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit: Option<i32>,
    /// The last of the command's output ([`crate::trace::OUTPUT_TAIL`] bytes), masked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output: Option<String>,
    /// An edit's diff, unified (`-` old lines, `+` new ones), masked; at most
    /// [`crate::trace::MAX_DIFF`] bytes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diff: Option<String>,
    /// Its diff or output was cut to fit.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub cut: bool,
}

impl StepDetail {
    /// Without its diff and output, as the live stream sends it.
    #[must_use]
    pub fn light(&self) -> Self {
        Self {
            files: self.files.clone(),
            command: self.command.clone(),
            exit: self.exit,
            output: None,
            diff: None,
            cut: self.cut,
        }
    }

    /// Whether it says nothing.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.files.is_empty()
            && self.command.is_none()
            && self.exit.is_none()
            && self.output.is_none()
            && self.diff.is_none()
    }
}

/// A file a step touched.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct TouchedFile {
    /// Its path, as the agent named it.
    pub path: String,
    /// The step changed it (otherwise it read it).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub edited: bool,
    /// Lines added.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub added: u32,
    /// Lines removed.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub removed: u32,
}

#[expect(
    clippy::trivially_copy_pass_by_ref,
    reason = "serde's skip_serializing_if takes a reference"
)]
const fn is_zero(n: &u32) -> bool {
    *n == 0
}

open_enum! {
    /// What kind of step a [`LiveStep`] is.
    pub enum LiveStepKind {
        /// The model reasoning between other steps.
        Thinking = "thinking",
        /// A tool call.
        Tool = "tool",
        /// A helper agent the assistant started.
        Subagent = "subagent",
        /// The agent's own work, such as compacting its conversation.
        System = "system",
    }
}

open_enum! {
    /// Where a [`LiveStep`] is.
    pub enum LiveStepStatus {
        /// Still going.
        Running = "running",
        /// Finished.
        Done = "done",
        /// Ended with an error.
        Failed = "failed",
    }
}

/// One event of the live stream: the JSON of its `data:` line.
///
/// | `data:`                          | event                       |
/// |----------------------------------|-----------------------------|
/// | `{"text":"","doing":"Reading"}`  | `Working(Live { .. })`      |
/// | `{"text":"","doing":null}`       | `Working(Live { doing: None, .. })`: started, no step yet |
/// | `null`                           | `Idle`                      |
///
/// ```
/// use emberhut_api::live::LiveEvent;
///
/// let idle: LiveEvent = serde_json::from_str("null").unwrap();
/// assert_eq!(idle, LiveEvent::Idle);
/// let working: LiveEvent = serde_json::from_str(r#"{"text":"","doing":"Reading"}"#).unwrap();
/// assert_eq!(working.doing(), Some("Reading"));
/// ```
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(from = "Option<Live>", into = "Option<Live>")]
pub enum LiveEvent {
    /// The assistant is working: what it is doing.
    Working(Live),
    /// Nothing is being written: the turn has ended (the answer is in the chat) or none runs.
    Idle,
}

impl LiveEvent {
    /// What the assistant is doing, while it works.
    #[must_use]
    pub fn live(&self) -> Option<&Live> {
        match self {
            Self::Working(live) => Some(live),
            Self::Idle => None,
        }
    }

    /// Its current step, while it works and has one.
    #[must_use]
    pub fn doing(&self) -> Option<&str> {
        self.live().and_then(|live| live.doing.as_deref())
    }
}

impl From<Option<Live>> for LiveEvent {
    fn from(live: Option<Live>) -> Self {
        live.map_or(Self::Idle, Self::Working)
    }
}

impl From<LiveEvent> for Option<Live> {
    fn from(event: LiveEvent) -> Self {
        match event {
            LiveEvent::Working(live) => Some(live),
            LiveEvent::Idle => None,
        }
    }
}

#[cfg(feature = "openapi")]
impl utoipa::PartialSchema for LiveEvent {
    /// A [`Live`] object, or `null`.
    fn schema() -> utoipa::openapi::RefOr<utoipa::openapi::schema::Schema> {
        <Option<Live> as utoipa::PartialSchema>::schema()
    }
}

#[cfg(feature = "openapi")]
impl utoipa::ToSchema for LiveEvent {
    fn schemas(
        schemas: &mut Vec<(
            String,
            utoipa::openapi::RefOr<utoipa::openapi::schema::Schema>,
        )>,
    ) {
        schemas.push((
            <Live as utoipa::ToSchema>::name().into_owned(),
            <Live as utoipa::PartialSchema>::schema(),
        ));
        <Live as utoipa::ToSchema>::schemas(schemas);
    }
}

/// The query of `GET /api/state` and `GET /api/live`: the room.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema, utoipa::IntoParams), into_params(parameter_in = Query))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct RoomQuery {
    /// The room; none, or one the server doesn't know: Main.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(dive))]
    pub room: Option<RoomId>,
}

impl RoomQuery {
    /// The query for a room.
    #[must_use]
    pub fn new(room: RoomId) -> Self {
        Self { room: Some(room) }
    }

    /// The query string, without the `?`: `room=2`, or empty for Main by default.
    #[must_use]
    pub fn to_query(&self) -> String {
        self.room
            .map_or_else(String::new, |room| format!("room={room}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn events_convert_to_and_from_options() {
        let live = Live {
            text: String::new(),
            doing: Some("Reading".to_owned()),
            steps: Vec::new(),
        };
        assert_eq!(
            LiveEvent::from(Some(live.clone())),
            LiveEvent::Working(live.clone())
        );
        assert_eq!(
            Option::<Live>::from(LiveEvent::Working(live.clone())),
            Some(live)
        );
        assert_eq!(Option::<Live>::from(LiveEvent::Idle), None);
        assert_eq!(LiveEvent::Idle.doing(), None);
        assert_eq!(LiveEvent::Idle.live(), None);
    }

    #[test]
    fn room_queries() {
        assert_eq!(RoomQuery::new(RoomId::new(3)).to_query(), "room=3");
        assert_eq!(RoomQuery::default().to_query(), "");
    }
}
