//! What the agent answers, read into plain types: its capabilities, a session, a prompt's end.
//!
//! Every type keeps the agent's whole answer (`raw`) beside what it reads from it, so a caller
//! can use what an agent sends beyond the protocol (its `_meta`, a field this client doesn't
//! read yet).

use std::path::PathBuf;

use serde_json::{Map, Value, json};

use crate::Error;

/// The version of the protocol this client offers: the newest it speaks.
pub const LATEST_VERSION: u16 = 2;
/// The oldest version of the protocol this client takes.
pub const OLDEST_VERSION: u16 = 1;

/// The version of the protocol the agent answered `initialize` with.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum ProtocolVersion {
    /// Version 1.
    V1,
    /// Version 2.
    V2,
}

impl ProtocolVersion {
    /// The version's number on the wire.
    #[must_use]
    pub const fn number(self) -> u16 {
        match self {
            Self::V1 => 1,
            Self::V2 => 2,
        }
    }
}

/// What an agent's prompt takes besides text.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[non_exhaustive]
pub struct PromptCapabilities {
    /// Images.
    pub image: bool,
    /// Audio.
    pub audio: bool,
    /// Resources embedded in the prompt (a file's contents, not only its link).
    pub embedded_context: bool,
}

/// The kinds of MCP server an agent connects to besides a command (which every agent takes).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
#[non_exhaustive]
pub struct McpCapabilities {
    /// Over HTTP.
    pub http: bool,
    /// Over server-sent events.
    pub sse: bool,
}

/// A way the agent offers to sign in.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct AuthMethod {
    /// Its id, which `authenticate` takes.
    pub id: String,
    /// Its name, for people.
    pub name: String,
    /// What it does, when the agent says.
    pub description: Option<String>,
    /// Its kind, when the agent says (`agent`, `env_var`, `terminal`); none is the agent's own.
    pub kind: Option<String>,
}

/// A program's name and version, as the agent gives its own.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct Implementation {
    /// Its name.
    pub name: String,
    /// Its name for people, when it gives one.
    pub title: Option<String>,
    /// Its version, when it gives one.
    pub version: Option<String>,
}

/// The agent's answer to `initialize`: the version both sides speak and what the agent can do.
#[derive(Debug, Clone, PartialEq)]
#[non_exhaustive]
pub struct Initialized {
    /// The version the agent answered with (1 or 2; any other is refused).
    pub version: ProtocolVersion,
    /// Whether the answer is in version 2's own shape (it names the agent in `info`). Some
    /// agents answer version 2 in version 1's shape, so this client reads both.
    pub v2_reply: bool,
    /// Whether the agent loads a past session (`session/load`), replaying it as updates.
    pub load_session: bool,
    /// Whether the agent says it resumes a past session (`session/resume`) without replaying it.
    pub resume: bool,
    /// What its prompts take besides text.
    pub prompt: PromptCapabilities,
    /// The kinds of MCP server it connects to.
    pub mcp: McpCapabilities,
    /// The ways it offers to sign in.
    pub auth_methods: Vec<AuthMethod>,
    /// The agent's name and version, when it gives them.
    pub agent: Option<Implementation>,
    /// The whole answer.
    pub raw: Value,
}

fn flag(v: Option<&Value>) -> bool {
    v.and_then(Value::as_bool).unwrap_or(false)
}

fn text(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).map(str::to_owned)
}

impl Initialized {
    /// Reads the agent's answer to `initialize`, refusing a version this client doesn't speak.
    ///
    /// # Errors
    ///
    /// [`Error::Protocol`] when the answer has no version, [`Error::UnsupportedVersion`] when it
    /// is neither 1 nor 2.
    pub fn read(raw: Value) -> Result<Self, Error> {
        let answered = raw
            .get("protocolVersion")
            .and_then(Value::as_u64)
            .ok_or_else(|| Error::Protocol("initialize gave no protocol version".to_owned()))?;
        let version = match answered {
            1 => ProtocolVersion::V1,
            2 => ProtocolVersion::V2,
            answered => return Err(Error::UnsupportedVersion { answered }),
        };
        let v2_reply = version == ProtocolVersion::V2 && raw.get("info").is_some();
        let caps = raw
            .get("agentCapabilities")
            .or_else(|| raw.get("capabilities"))
            .cloned()
            .unwrap_or(Value::Null);
        let resume = caps
            .pointer("/sessionCapabilities/resume")
            .is_some_and(|r| !r.is_null() && r != &Value::Bool(false));
        let prompt = caps
            .get("promptCapabilities")
            .map_or_else(PromptCapabilities::default, |p| PromptCapabilities {
                image: flag(p.get("image")),
                audio: flag(p.get("audio")),
                embedded_context: flag(p.get("embeddedContext")),
            });
        let mcp = caps
            .get("mcpCapabilities")
            .map_or_else(McpCapabilities::default, |m| McpCapabilities {
                http: flag(m.get("http")),
                sse: flag(m.get("sse")),
            });
        let auth_methods = raw
            .get("authMethods")
            .and_then(Value::as_array)
            .map_or_else(Vec::new, |methods| {
                methods
                    .iter()
                    .filter_map(|m| {
                        let id = text(m, "id")?;
                        Some(AuthMethod {
                            name: text(m, "name").unwrap_or_else(|| id.clone()),
                            id,
                            description: text(m, "description"),
                            kind: text(m, "type"),
                        })
                    })
                    .collect()
            });
        let agent = raw
            .get("info")
            .or_else(|| raw.get("agentInfo"))
            .and_then(|i| {
                Some(Implementation {
                    name: text(i, "name")?,
                    title: text(i, "title"),
                    version: text(i, "version"),
                })
            });
        Ok(Self {
            version,
            v2_reply,
            load_session: flag(caps.get("loadSession")),
            resume,
            prompt,
            mcp,
            auth_methods,
            agent,
            raw,
        })
    }
}

/// What a session is opened with: its folder, its MCP servers and the agent's own extras.
#[derive(Debug, Clone, Default, PartialEq)]
#[non_exhaustive]
pub struct SessionParams {
    /// The folder the session works in.
    pub cwd: PathBuf,
    /// Its MCP servers, as ACP's list (`[{ "type": "http", "name", "url", "headers" }, …]`).
    pub mcp_servers: Vec<Value>,
    /// Extras for this agent alone (`_meta`), when there are any.
    pub meta: Option<Value>,
}

impl SessionParams {
    /// A session in `cwd`, with no MCP servers and no extras.
    #[must_use]
    pub fn new(cwd: impl Into<PathBuf>) -> Self {
        Self {
            cwd: cwd.into(),
            ..Self::default()
        }
    }

    /// The same, with these MCP servers.
    #[must_use]
    pub fn mcp_servers(mut self, servers: Vec<Value>) -> Self {
        self.mcp_servers = servers;
        self
    }

    /// The same, with these extras (`_meta`).
    #[must_use]
    pub fn meta(mut self, meta: Value) -> Self {
        self.meta = Some(meta);
        self
    }

    /// The parameters on the wire, with `sessionId` first when there is one.
    pub(crate) fn to_params(&self, session_id: Option<&str>) -> Value {
        let mut p = Map::new();
        if let Some(id) = session_id {
            p.insert("sessionId".to_owned(), json!(id));
        }
        p.insert("cwd".to_owned(), json!(self.cwd.to_string_lossy()));
        p.insert(
            "mcpServers".to_owned(),
            Value::Array(self.mcp_servers.clone()),
        );
        if let Some(meta) = &self.meta {
            p.insert("_meta".to_owned(), meta.clone());
        }
        Value::Object(p)
    }
}

/// A session the agent opened (`session/new`), loaded or resumed.
#[derive(Debug, Clone, PartialEq)]
#[non_exhaustive]
pub struct SessionAnswer {
    /// The session's id.
    pub id: String,
    /// The agent's whole answer.
    pub raw: Value,
}

impl SessionAnswer {
    /// The models the agent offers in this session (`models.availableModels[].modelId`).
    #[must_use]
    pub fn available_models(&self) -> Vec<String> {
        ids(&self.raw, "/models/availableModels", "modelId")
    }

    /// The session's model, when the agent says (`models.currentModelId`).
    #[must_use]
    pub fn current_model(&self) -> Option<&str> {
        self.raw
            .pointer("/models/currentModelId")
            .and_then(Value::as_str)
    }

    /// The modes the agent offers in this session (`modes.availableModes[].id`).
    #[must_use]
    pub fn available_modes(&self) -> Vec<String> {
        ids(&self.raw, "/modes/availableModes", "id")
    }

    /// The session's mode, when the agent says (`modes.currentModeId`).
    #[must_use]
    pub fn current_mode(&self) -> Option<&str> {
        self.raw
            .pointer("/modes/currentModeId")
            .and_then(Value::as_str)
    }
}

fn ids(raw: &Value, list: &str, key: &str) -> Vec<String> {
    raw.pointer(list)
        .and_then(Value::as_array)
        .map_or_else(Vec::new, |a| {
            a.iter()
                .filter_map(|m| m.get(key).and_then(Value::as_str))
                .map(str::to_owned)
                .collect()
        })
}

/// A session loaded with `session/load`: the session, and the updates the agent replayed of
/// its past conversation before answering.
#[derive(Debug, Clone, PartialEq)]
#[non_exhaustive]
pub struct LoadedSession {
    /// The session.
    pub session: SessionAnswer,
    /// The replayed updates (each a `session/update`'s `update`), in order.
    pub replay: Vec<Value>,
}

/// Why a prompt's turn ended.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum StopReason {
    /// The agent finished its turn.
    EndTurn,
    /// The model reached its most tokens.
    MaxTokens,
    /// The turn reached the most model requests it may make.
    MaxTurnRequests,
    /// The model refused to go on.
    Refusal,
    /// The client cancelled the turn (`session/cancel`).
    Cancelled,
    /// A reason this client doesn't know, as the agent said it.
    Other(String),
}

impl StopReason {
    /// The reason as the agent says it; a missing one is `end_turn`.
    #[must_use]
    pub fn parse(s: Option<&str>) -> Self {
        match s.unwrap_or("end_turn") {
            "end_turn" => Self::EndTurn,
            "max_tokens" => Self::MaxTokens,
            "max_turn_requests" => Self::MaxTurnRequests,
            "refusal" => Self::Refusal,
            "cancelled" => Self::Cancelled,
            other => Self::Other(other.to_owned()),
        }
    }

    /// The reason on the wire.
    #[must_use]
    pub fn as_str(&self) -> &str {
        match self {
            Self::EndTurn => "end_turn",
            Self::MaxTokens => "max_tokens",
            Self::MaxTurnRequests => "max_turn_requests",
            Self::Refusal => "refusal",
            Self::Cancelled => "cancelled",
            Self::Other(s) => s,
        }
    }
}

/// The agent's answer to a prompt: why its turn ended, and the whole answer (its usage, its
/// `_meta`).
#[derive(Debug, Clone, PartialEq)]
#[non_exhaustive]
pub struct PromptAnswer {
    /// Why the turn ended.
    pub stop_reason: StopReason,
    /// The whole answer.
    pub raw: Value,
}

impl PromptAnswer {
    pub(crate) fn read(raw: Value) -> Self {
        Self {
            stop_reason: StopReason::parse(raw.get("stopReason").and_then(Value::as_str)),
            raw,
        }
    }
}

/// A text block for a prompt.
#[must_use]
pub fn text_block(text: &str) -> Value {
    json!({ "type": "text", "text": text })
}
