//! The runners on the person's machines: their sessions (`r-<hex>`), the person's own sessions
//! opened from the app, the folder and branch pickers, and what the runners report to the server.
//!
//! A runner is a program on one of the person's machines that runs coding-agent sessions. The
//! server reaches each runner's own HTTP API; the runner reports its sessions' events
//! (`POST /api/runner/events`) and its machine's sample (`POST /api/runner/machine`) back.
//! Much of what a runner answers (a transcript's steps, a folder listing) is passed through as
//! the runner wrote it: those parts are JSON objects here.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::chat::ChatFile;
use crate::work::RunnerSession;

/// `GET /api/runner/sessions`: the runner sessions, newest first.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct SessionsPage {
    /// The sessions (50 at most).
    pub sessions: Vec<RunnerSession>,
}

/// `GET /api/runner/sessions`'s query.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema, utoipa::IntoParams))]
#[cfg_attr(feature = "openapi", into_params(parameter_in = Query))]
pub struct SessionsQuery {
    /// Only the sessions linked to this task.
    #[serde(default)]
    pub task: Option<String>,
    /// Only this room's sessions (Main: every room's).
    #[serde(default)]
    pub room: Option<String>,
    /// Present: only the person's own sessions.
    #[serde(default)]
    pub direct: Option<String>,
}

/// `POST /api/runner/sessions`: one of the person's own sessions, on the machine and in the
/// folder they picked, with their first message.
///
/// The server relays it as the runner sends it; [`crate::runner::new_session::OpenSession`] describes the same wire.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct NewSession {
    /// The runner machine (default `runner`).
    #[serde(default)]
    pub machine: Option<String>,
    /// The folder there.
    #[serde(default)]
    pub cwd: Option<String>,
    /// The first message.
    #[serde(default)]
    pub text: Option<String>,
    /// Files sent with it (uploads of the chat).
    #[serde(default)]
    pub files: Vec<ChatFile>,
    /// The account to run on (the runner picks when none is given).
    #[serde(default)]
    pub account: Option<String>,
    /// The model.
    #[serde(default)]
    pub model: Option<String>,
    /// The reasoning effort.
    #[serde(default)]
    pub effort: Option<String>,
    /// `true` or `{ branch?, base? }` for a worktree of its own, passed to the runner as is.
    #[serde(default)]
    #[cfg_attr(feature = "openapi", schema(value_type = Object))]
    pub worktree: Option<Value>,
    /// Its title (default: the runner's).
    #[serde(default)]
    pub title: Option<String>,
    /// What kind of session: `room` for a room's session on a hut (ADR 0038); none: one of
    /// the person's or the assistant's sessions, as before. Only the server opens a room's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<SessionKind>,
    /// A room session's room.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "openapi", schema(value_type = Option<i64>))]
    pub room: Option<crate::ids::RoomId>,
    /// A room session's system prompt, appended to the agent's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub system: Option<String>,
    /// A room session's `mcpServers` map (`{ name: { type, url, headers } }`) for the server's
    /// MCP endpoint: headers name [`crate::wire::mcp::TOKEN_VAR`] and
    /// [`crate::wire::mcp::SESSION_VAR`], never holding the token.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mcp: Option<std::collections::BTreeMap<String, McpEntry>>,
    /// A room session's token for that endpoint: the runner sets it in the agent's environment
    /// as [`crate::wire::mcp::TOKEN_VAR`], never on its command line or in a file it writes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
    /// The room's session on that hut to carry on with (its id), when it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resume: Option<String>,
    /// How a room session's agent asks for permission: `ask` for the owner's turns (its
    /// questions go to the app), `dontAsk` for unattended ones.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission: Option<Permission>,
    /// Who the first message is from, in the runners' words (`owner`, `assistant`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<String>,
}

crate::open_enum::open_enum! {
    /// What kind of session a runner runs.
    pub enum SessionKind {
        /// A room's session on a hut: the room's conversation, run there (ADR 0038). It is
        /// shown in its room, not among the sessions.
        Room = "room",
    }
}

crate::open_enum::open_enum! {
    /// How a room session's agent asks for permission.
    pub enum Permission {
        /// Anything its mode would ask about comes to the app as a card: the owner's turns.
        Ask = "ask",
        /// Nothing is asked; what would be is refused: unattended turns.
        DontAsk = "dontAsk",
    }
}

/// The server's MCP endpoint, as a room session's agent is configured to reach it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct McpEntry {
    /// Transport kind (`"http"` for the server's streamable HTTP endpoint).
    #[serde(rename = "type", default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// Its address (the server's own, [`crate::wire::mcp::HUT_PATH`]).
    pub url: String,
    /// The headers each call sends, by name; a value may name an environment variable
    /// (`${OPENSECOND_MCP_TOKEN}`, `${OPENSECOND_SESSION}`), which the agent fills in.
    #[serde(default)]
    pub headers: std::collections::BTreeMap<String, String>,
}

/// `POST /api/runner/sessions`'s answer: the runner's session, its id and the first turn's id.
///
/// The server relays it as the runner sends it; [`crate::runner::new_session::OpenedSession`] describes the same wire.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct NewSessionReply {
    /// `true`.
    pub ok: bool,
    /// The session's id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// Its first turn's id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn: Option<String>,
    /// The session, as the runner answered.
    #[cfg_attr(feature = "openapi", schema(value_type = Object))]
    pub session: Map<String, Value>,
}

/// `POST /api/runner/sessions/{id}/send`: the person's next message in a session.
///
/// The server relays it as the runner sends it; [`crate::runner::actions::SendToSession`] describes the same wire.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct SendToSession {
    /// The message.
    #[serde(default)]
    pub text: Option<String>,
    /// Files sent with it.
    #[serde(default)]
    pub files: Vec<ChatFile>,
    /// A room session's token, sent with each of its turns: one that differs from the one its
    /// agent started with (a server restart made a new one) restarts the agent on the same
    /// conversation with it. Only the server sends it; an app's is ignored.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
    /// A room session's permission mode for this turn (`ask` for the owner's turns, `dontAsk`
    /// for unattended ones). When it differs from the running process's mode, the runner
    /// restarts the agent on the same conversation with it. Only the server sends it; an app's
    /// is ignored.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permission: Option<Permission>,
}

/// A runner's answer passed through with `ok: true` in front (a send's `{ turn, queued }`, a
/// stop's `{ running }`), or a worker's.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RunnerReply {
    /// `true`.
    pub ok: bool,
    /// The rest of the answer, as the runner wrote it.
    #[serde(flatten)]
    #[cfg_attr(feature = "openapi", schema(value_type = Object))]
    pub rest: Map<String, Value>,
}

/// `POST /api/runner/sessions/{id}/settings`'s answer: the session's new head.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct SessionSettingsReply {
    /// `true`.
    pub ok: bool,
    /// The session, as the runner answered.
    #[cfg_attr(feature = "openapi", schema(value_type = Object))]
    pub session: Value,
}

/// A transcript (`GET /api/runner/sessions/{id}/transcript`): the session's head and its steps.
///
/// The server relays it as the runner sends it; [`crate::runner::transcript::Transcript`] describes the same wire.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct Transcript {
    /// The session's head, with what the server knows of it (`place`, `accountName`, `tasks`).
    #[cfg_attr(feature = "openapi", schema(value_type = Object))]
    pub session: Map<String, Value>,
    /// Its steps, oldest first.
    #[cfg_attr(feature = "openapi", schema(value_type = Vec<Object>))]
    pub events: Vec<Value>,
    /// Older steps exist.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub earlier: Option<bool>,
    /// The rest of the runner's answer.
    #[serde(flatten)]
    #[cfg_attr(feature = "openapi", schema(value_type = Object))]
    pub rest: Map<String, Value>,
}

/// A transcript's or a live stream's query.
///
/// The server relays it as the runner sends it; [`crate::runner::transcript::StepsQuery`] describes the same wire.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema, utoipa::IntoParams))]
#[cfg_attr(feature = "openapi", into_params(parameter_in = Query))]
pub struct StepsQuery {
    /// Only the steps after this one.
    #[serde(default)]
    pub after: Option<String>,
    /// How many (400 by default, 1000 at most).
    #[serde(default)]
    pub limit: Option<String>,
    /// A worker's: only this sub-agent call's steps.
    #[serde(default)]
    pub agent: Option<String>,
}

/// `GET /api/runner/folders`'s and `GET /api/runner/branches`' query.
///
/// The server relays it as the runner sends it; [`crate::runner::new_session::FolderQuery`] describes the same wire.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema, utoipa::IntoParams))]
#[cfg_attr(feature = "openapi", into_params(parameter_in = Query))]
pub struct PickerQuery {
    /// The runner machine (default `runner`).
    #[serde(default)]
    pub machine: Option<String>,
    /// Folders: the folder to list (none: where to start).
    #[serde(default)]
    pub path: Option<String>,
    /// Branches: the folder whose repository's branches to list.
    #[serde(default)]
    pub cwd: Option<String>,
}

/// A runner's listing passed through (folders: `{ machine, home, recent, documents, projects }`
/// or `{ machine, home, path, git, folders }`; branches: `{ repo, current, branches }`).
///
/// The server relays it as the runner sends it; [`crate::runner::new_session::FolderList`] describes the same wire.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct Listing {
    /// The runner's answer.
    #[serde(flatten)]
    #[cfg_attr(feature = "openapi", schema(value_type = Object))]
    pub fields: Map<String, Value>,
}

/// `GET /api/runner/mcp`: the MCP servers the runners' sessions get too, as the server's
/// operator listed them (`{ name: { type, url, headers, ... } }`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct SharedMcp {
    /// The servers, by name.
    #[cfg_attr(feature = "openapi", schema(value_type = Object))]
    pub mcp_servers: Map<String, Value>,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::ids::RoomId;
    use crate::wire::mcp;

    #[test]
    fn room_session_and_send_fields_round_trip() {
        let mut headers = std::collections::BTreeMap::new();
        headers.insert(
            "Authorization".to_owned(),
            mcp::TOKEN_HEADER_VALUE.to_owned(),
        );
        headers.insert(
            mcp::SESSION_HEADER.to_owned(),
            mcp::SESSION_HEADER_VALUE.to_owned(),
        );
        let mcp_servers = std::collections::BTreeMap::from([(
            mcp::SERVER_NAME.to_owned(),
            McpEntry {
                kind: Some("http".to_owned()),
                url: format!("http://127.0.0.1:8080{}", mcp::HUT_PATH),
                headers,
            },
        )]);
        let new = NewSession {
            machine: Some("workstation".to_owned()),
            cwd: Some("~/src/api".to_owned()),
            text: Some("Check the tests".to_owned()),
            kind: Some(SessionKind::Room),
            room: Some(RoomId::new(3)),
            system: Some("You are in the API room.".to_owned()),
            mcp: Some(mcp_servers),
            token: Some("hut-token-1".to_owned()),
            resume: Some("r-prev".to_owned()),
            permission: Some(Permission::Ask),
            by: Some("owner".to_owned()),
            ..NewSession::default()
        };
        let encoded = serde_json::to_value(&new).unwrap_or_default();
        assert_eq!(encoded["kind"], "room");
        assert_eq!(encoded["room"], 3);
        assert_eq!(encoded["permission"], "ask");
        assert_eq!(encoded["mcp"][mcp::SERVER_NAME]["type"], "http");
        assert_eq!(
            encoded["mcp"][mcp::SERVER_NAME]["headers"]["Authorization"],
            "Bearer ${OPENSECOND_MCP_TOKEN}"
        );
        assert_eq!(
            encoded["mcp"][mcp::SERVER_NAME]["headers"][mcp::SESSION_HEADER],
            mcp::SESSION_HEADER_VALUE
        );
        let decoded: NewSession = serde_json::from_value(encoded).unwrap_or_default();
        assert_eq!(decoded, new);

        let send = SendToSession {
            text: Some("Run cargo test".to_owned()),
            token: Some("hut-token-2".to_owned()),
            permission: Some(Permission::DontAsk),
            ..SendToSession::default()
        };
        let send_json = serde_json::to_value(&send).unwrap_or_default();
        assert_eq!(send_json["token"], "hut-token-2");
        assert_eq!(send_json["permission"], "dontAsk");
        let send_back: SendToSession = serde_json::from_value(send_json).unwrap_or_default();
        assert_eq!(send_back, send);
    }

    #[test]
    fn plain_new_session_omits_room_fields() {
        let plain = NewSession {
            machine: Some("workstation".to_owned()),
            cwd: Some("/tmp".to_owned()),
            ..NewSession::default()
        };
        let v = serde_json::to_value(&plain).unwrap_or_default();
        assert!(v.get("kind").is_none());
        assert!(v.get("room").is_none());
        assert!(v.get("token").is_none());
        assert!(v.get("permission").is_none());
        assert!(json!(SendToSession::default()).get("token").is_none());
        assert!(json!(SendToSession::default()).get("permission").is_none());
    }
}
