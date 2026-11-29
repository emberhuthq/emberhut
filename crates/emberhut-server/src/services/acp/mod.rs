//! A room's assistant on an agent that speaks the Agent Client Protocol (ACP) over its
//! standard input and output, in place of the agent CLI: [`AcpAssistant`]. Which one answers a
//! room is the owner's choice, for every room or one at a time ([`engine`]).
//!
//! - **The same assistant.** A session gets the system prompt the agent CLI's would (the
//!   server's rules, the ember's name, the room, the configured prompt, the owner's rules),
//!   appended to the agent's own (`_meta.<agent>.systemPrompt.append` on `session/new`), and the
//!   server's MCP endpoint with the room's token, sent over the protocol (never on a command
//!   line or in a file).
//! - **A session per room**, started with its first turn and kept for the next ones; its id is
//!   kept (a setting per room), so after a restart, or when it was closed to make room or for
//!   sitting idle ([`IDLE`]), the next turn resumes the same conversation. A session whose
//!   room's prompt or token changed is closed and resumed with the new one.
//! - **A turn** is one `session/prompt`: its text chunks show as the answer is written, its
//!   tool calls as what the assistant is doing, and the reply is the last text it wrote. A
//!   stopped turn sends `session/cancel` and ends without a reply.
//! - **Nothing unattended asks.** The agent runs with its own permission prompts off (its
//!   arguments); a permission request that comes anyway is answered with its first allowing
//!   option, and requests for the client's files or terminal (which it is told it hasn't) are
//!   refused.

pub mod engine;
mod protocol;

use std::collections::{HashMap, HashSet};
use std::fmt;
use std::hash::{Hash as _, Hasher as _};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use emberhut_core::upload::FileKind;
use emberhut_core::{Clock, RoomId};
use emberhut_db::{DbError, SettingKey, SettingStore};
use jiff::Timestamp;
use serde_json::{Value, json};

use crate::services::claude::{CliPipes, CliSpawner, Launch, SpawnError, doing};
use crate::services::talk::{LiveSink, Turn};

use self::protocol::{Incoming, Rpc};

/// A room's session closes after this long without a turn.
pub const IDLE: Duration = Duration::from_mins(30);

/// How long a stopped turn waits for the agent to end it before its session is closed.
const CANCEL_GRACE: Duration = Duration::from_secs(20);

/// How long the agent gets to start a session (initialize, then new or resume).
const START_WITHIN: Duration = Duration::from_secs(120);

/// The largest picture sent with a prompt; a larger one is only named in it.
const IMAGE_BYTES: u64 = 8 * 1024 * 1024;

/// How to run the ACP agent.
#[derive(Clone, Debug)]
pub struct AcpConfig {
    /// Its program (`agy`, or a path).
    pub command: PathBuf,
    /// Its arguments (`acp --dangerously-skip-permissions`).
    pub args: Vec<String>,
    /// The model its sessions use (`session/set_model`); the agent's default when none.
    pub model: Option<String>,
    /// The directory its sessions work in; the server's when none.
    pub workdir: Option<PathBuf>,
    /// The server's MCP endpoint, as the agent reaches it.
    pub mcp_url: String,
    /// Sessions open at once.
    pub max_sessions: usize,
}

/// Why a turn on the ACP agent failed.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum AcpError {
    /// It could not start.
    #[error(transparent)]
    Spawn(#[from] SpawnError),
    /// It ended (or stopped answering) before the turn's end.
    #[error("the ACP agent ended before answering")]
    Ended,
    /// It answered a request with an error.
    #[error("the ACP agent refused {method}: {message}")]
    Refused {
        /// The request.
        method: &'static str,
        /// What it said.
        message: String,
    },
    /// The session's id could not be kept.
    #[error("could not keep the session's id")]
    Database(#[from] DbError),
}

/// How a turn on the ACP agent failed, and whether anything happened before it did: a turn
/// that did nothing yet can be answered by the agent CLI instead.
#[derive(Debug, thiserror::Error)]
#[error("{error}")]
pub struct Failed {
    /// Why.
    #[source]
    pub error: AcpError,
    /// The agent did something in the turn (a tool call, or text).
    pub acted: bool,
}

impl Failed {
    const fn before(error: AcpError) -> Self {
        Self {
            error,
            acted: false,
        }
    }
}

/// Where a room's session id is kept.
fn kept_key(room: RoomId) -> SettingKey<String> {
    SettingKey::named(format!("acpSession:{room}"))
}

/// A running session.
struct Session {
    pipes: CliPipes,
    rpc: Rpc,
    id: String,
    /// The prompt and token it started with (a hash), to tell when either changed.
    made_with: u64,
    /// The model it runs on now (none: the agent's default).
    model: Option<String>,
    used_at: Timestamp,
}

impl fmt::Debug for Session {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Session")
            .field("id", &self.id)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Default)]
struct Rooms {
    open: HashMap<RoomId, Session>,
    busy: HashSet<RoomId>,
}

/// The room assistant on an ACP agent: a session per room.
pub struct AcpAssistant {
    config: AcpConfig,
    spawner: Arc<dyn CliSpawner>,
    settings: SettingStore,
    clock: Arc<dyn Clock>,
    state: Mutex<Rooms>,
}

impl fmt::Debug for AcpAssistant {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AcpAssistant")
            .field("config", &self.config)
            .finish_non_exhaustive()
    }
}

/// What a turn's reading came to.
struct Reading {
    /// The text it wrote, one piece per stretch between tool calls.
    pieces: Vec<String>,
    acted: bool,
}

impl Reading {
    /// The reply: the last piece with words in it.
    fn reply(&self) -> Option<String> {
        self.pieces
            .iter()
            .rev()
            .map(|piece| piece.trim())
            .find(|piece| !piece.is_empty())
            .map(str::to_owned)
    }
}

impl AcpAssistant {
    /// The assistant for `config`, starting sessions with `spawner`, keeping their ids in
    /// `settings`.
    #[must_use]
    pub fn new(
        config: AcpConfig,
        spawner: Arc<dyn CliSpawner>,
        settings: SettingStore,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            config,
            spawner,
            settings,
            clock,
            state: Mutex::default(),
        }
    }

    fn state(&self) -> MutexGuard<'_, Rooms> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Answers `turn` with `prompt` as its session's system prompt, saying on `live` what it
    /// is doing meanwhile.
    ///
    /// # Errors
    ///
    /// [`Failed`] when the agent could not start or answer; [`Failed::acted`] says whether it
    /// did something first.
    pub async fn respond(
        &self,
        turn: &Turn,
        live: &LiveSink,
        prompt: &str,
        model: Option<&str>,
    ) -> Result<Option<String>, Failed> {
        let room = turn.room;
        let token = turn
            .agent_token
            .as_ref()
            .map(|token| token.as_str().to_owned());
        let made_with = fingerprint(prompt, token.as_deref());
        let kept = {
            let mut state = self.state();
            state.busy.insert(room);
            state.open.remove(&room)
        };
        let _busy = Busy {
            assistant: self,
            room,
        };
        let mut session = match kept {
            Some(session)
                if session.made_with == made_with && !session.pipes.exited.is_cancelled() =>
            {
                session
            }
            other => {
                if let Some(old) = other {
                    old.pipes.close().await;
                }
                self.make_room().await;
                self.start(room, prompt, token.as_deref(), made_with)
                    .await
                    .map_err(Failed::before)?
            }
        };
        let wanted = model
            .map(str::to_owned)
            .or_else(|| self.config.model.clone());
        if session.model != wanted
            && let Some(model) = &wanted
        {
            let params = json!({ "sessionId": session.id, "modelId": model });
            if let Err(error) = session
                .rpc
                .call(&mut session.pipes, "session/set_model", params)
                .await
            {
                session.pipes.close().await;
                return Err(Failed::before(error));
            }
            session.model = wanted;
        }
        let blocks = prompt_blocks(turn).await;
        let read = self.read_turn(&mut session, turn, live, blocks).await;
        match read {
            Ok(Some(reading)) => {
                session.used_at = self.clock.now();
                self.state().open.insert(room, session);
                Ok(reading.reply())
            }
            // Stopped: the turn ends without a reply.
            Ok(None) => {
                if session.pipes.exited.is_cancelled() {
                    session.pipes.close().await;
                } else {
                    session.used_at = self.clock.now();
                    self.state().open.insert(room, session);
                }
                Ok(None)
            }
            Err(failed) => {
                session.pipes.close().await;
                Err(failed)
            }
        }
    }

    /// Starts `room`'s session: the agent, then the conversation kept for the room resumed
    /// (or a new one), with `prompt` and the server's MCP endpoint on `token`.
    async fn start(
        &self,
        room: RoomId,
        prompt: &str,
        token: Option<&str>,
        made_with: u64,
    ) -> Result<Session, AcpError> {
        let launch = Launch {
            program: self.config.command.clone(),
            args: self.config.args.clone(),
            env: Vec::new(),
            env_remove: vec!["CLAUDECODE".to_owned()],
            env_remove_prefixed: Vec::new(),
            cwd: self.config.workdir.clone(),
            bridge: None,
        };
        let mut pipes = self.spawner.spawn(&launch)?;
        let mut rpc = Rpc::default();
        let started = tokio::time::timeout(START_WITHIN, async {
            rpc.call(&mut pipes, "initialize", protocol::initialize())
                .await?;
            let cwd = self
                .config
                .workdir
                .as_ref()
                .map_or_else(|| ".".to_owned(), |dir| dir.display().to_string());
            let servers = protocol::mcp_servers(&self.config.mcp_url, token);
            let meta = protocol::system_prompt(prompt);
            let kept = self.settings.get(&kept_key(room)).await?;
            let mut id = None;
            if let Some(kept) = kept {
                let params = json!({
                    "sessionId": kept, "cwd": cwd, "mcpServers": servers, "_meta": meta,
                });
                match rpc.call(&mut pipes, "session/resume", params).await {
                    Ok(_) => id = Some(kept),
                    Err(AcpError::Refused { message, .. }) => {
                        tracing::info!(%room, %message, "the kept ACP session wasn't resumed: a new one");
                    }
                    Err(error) => return Err(error),
                }
            }
            let id = if let Some(id) = id {
                id
            } else {
                let params = json!({ "cwd": cwd, "mcpServers": servers, "_meta": meta });
                let made = rpc.call(&mut pipes, "session/new", params).await?;
                let id = made
                    .get("sessionId")
                    .and_then(Value::as_str)
                    .ok_or(AcpError::Refused {
                        method: "session/new",
                        message: "no session id".to_owned(),
                    })?
                    .to_owned();
                self.settings.set(&kept_key(room), &id).await?;
                id
            };
            Ok::<_, AcpError>(id)
        })
        .await;
        let id = match started {
            Ok(Ok(id)) => id,
            Ok(Err(error)) => {
                pipes.close().await;
                return Err(error);
            }
            Err(_) => {
                pipes.close().await;
                return Err(AcpError::Ended);
            }
        };
        tracing::info!(%room, session = %id, "the room's ACP session started");
        Ok(Session {
            pipes,
            rpc,
            id,
            made_with,
            model: None,
            used_at: self.clock.now(),
        })
    }

    /// Sends the turn's prompt and reads the session until its end: what it wrote, or none
    /// when the turn was stopped.
    async fn read_turn(
        &self,
        session: &mut Session,
        turn: &Turn,
        live: &LiveSink,
        blocks: Vec<Value>,
    ) -> Result<Option<Reading>, Failed> {
        let request = session.rpc.request(
            &session.pipes,
            "session/prompt",
            &json!({ "sessionId": session.id, "prompt": blocks }),
        );
        let Some(request) = request else {
            return Err(Failed::before(AcpError::Ended));
        };
        let mut reading = Reading {
            pieces: vec![String::new()],
            acted: false,
        };
        let mut cancelled_at: Option<tokio::time::Instant> = None;
        loop {
            let heard = if let Some(at) = cancelled_at {
                let Ok(heard) =
                    tokio::time::timeout_at(at + CANCEL_GRACE, session.pipes.output.recv()).await
                else {
                    tracing::warn!(room = %turn.room, "the ACP agent didn't end a stopped turn: closing its session");
                    session.pipes.stop.cancel();
                    return Ok(None);
                };
                heard
            } else {
                tokio::select! {
                    heard = session.pipes.output.recv() => heard,
                    () = stopped(turn) => {
                        if !session.pipes.send(protocol::cancel(&session.id)) {
                            tracing::info!(room = %turn.room, "the ACP agent was gone when its turn was stopped");
                        }
                        cancelled_at = Some(tokio::time::Instant::now());
                        continue;
                    }
                }
            };
            let Some(said) = heard else {
                return Err(Failed {
                    error: AcpError::Ended,
                    acted: reading.acted,
                });
            };
            match Rpc::read(&session.pipes, &said) {
                Incoming::Response { id, result } if id == request => {
                    return match result {
                        Ok(done) => {
                            let stop = done.get("stopReason").and_then(Value::as_str);
                            if stop == Some("cancelled") || cancelled_at.is_some() {
                                Ok(None)
                            } else {
                                Ok(Some(reading))
                            }
                        }
                        Err(message) => Err(Failed {
                            error: AcpError::Refused {
                                method: "session/prompt",
                                message,
                            },
                            acted: reading.acted,
                        }),
                    };
                }
                Incoming::Update(update) => on_update(&update, &mut reading, live),
                Incoming::Response { .. } | Incoming::Other => {}
            }
        }
    }

    /// Closes the session idle longest while as many as allowed are open, so one more fits.
    async fn make_room(&self) {
        let closing = {
            let mut state = self.state();
            let open = state.open.len() + state.busy.len();
            if open < self.config.max_sessions.max(1) {
                None
            } else {
                let oldest = state
                    .open
                    .iter()
                    .min_by_key(|(_, session)| session.used_at)
                    .map(|(room, _)| *room);
                oldest.and_then(|room| state.open.remove(&room))
            }
        };
        if let Some(session) = closing {
            session.pipes.close().await;
        }
    }

    /// Closes the sessions idle for [`IDLE`].
    pub fn close_idle(&self) {
        let now = self.clock.now();
        let idle = jiff::SignedDuration::try_from(IDLE).unwrap_or_default();
        let mut state = self.state();
        let rooms: Vec<RoomId> = state
            .open
            .iter()
            .filter(|(_, session)| now.duration_since(session.used_at) >= idle)
            .map(|(room, _)| *room)
            .collect();
        for room in rooms {
            if let Some(session) = state.open.remove(&room) {
                tracing::info!(%room, "an idle ACP session closed");
                drop(session);
            }
        }
    }

    /// Closes every session, and resolves once they have ended.
    pub async fn close_all(&self) {
        let sessions: Vec<Session> = self.state().open.drain().map(|(_, s)| s).collect();
        for session in sessions {
            session.pipes.close().await;
        }
    }
}

/// Marks a room in a turn while it lives.
struct Busy<'a> {
    assistant: &'a AcpAssistant,
    room: RoomId,
}

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.assistant.state().busy.remove(&self.room);
    }
}

/// Resolves when `turn` is to stop: the owner stopped it, or the server is shutting down.
async fn stopped(turn: &Turn) {
    tokio::select! {
        () = turn.interrupt.cancelled() => {}
        () = turn.stopping.cancelled() => {}
    }
}

/// A hash of what a session starts with, so a change to either starts it again.
fn fingerprint(prompt: &str, token: Option<&str>) -> u64 {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    prompt.hash(&mut hasher);
    token.hash(&mut hasher);
    hasher.finish()
}

/// The turn's prompt as content blocks: its text, then the pictures attached to it.
async fn prompt_blocks(turn: &Turn) -> Vec<Value> {
    let mut blocks = vec![json!({ "type": "text", "text": turn.prompt })];
    for file in &turn.files {
        if file.file.kind != FileKind::Image || file.file.size > IMAGE_BYTES {
            continue;
        }
        let Some(mime) = image_type(&file.file.stored_name) else {
            continue;
        };
        match tokio::fs::read(&file.path).await {
            Ok(bytes) => {
                use base64::Engine as _;
                let data = base64::engine::general_purpose::STANDARD.encode(bytes);
                blocks.push(json!({ "type": "image", "mimeType": mime, "data": data }));
            }
            Err(error) => {
                tracing::warn!(%error, "an attached picture wasn't read for the ACP agent");
            }
        }
    }
    blocks
}

/// The type of a picture called `name`, when the agent takes it.
fn image_type(name: &str) -> Option<&'static str> {
    let extension = name.rsplit('.').next()?.to_ascii_lowercase();
    match extension.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "heic" => Some("image/heic"),
        _ => None,
    }
}

/// Takes one `session/update` into the turn's reading, and says on `live` what it shows.
fn on_update(update: &Value, reading: &mut Reading, live: &LiveSink) {
    match update.get("sessionUpdate").and_then(Value::as_str) {
        Some("agent_message_chunk") => {
            let text = update
                .get("content")
                .filter(|content| content.get("type").and_then(Value::as_str) == Some("text"))
                .and_then(|content| content.get("text"))
                .and_then(Value::as_str)
                .unwrap_or_default();
            if text.is_empty() {
                return;
            }
            reading.acted = true;
            if let Some(piece) = reading.pieces.last_mut() {
                piece.push_str(text);
                live.writing(piece.trim_start().to_owned());
            }
        }
        Some("tool_call") => {
            reading.acted = true;
            let name = update
                .get("name")
                .and_then(Value::as_str)
                .or_else(|| update.get("title").and_then(Value::as_str))
                .unwrap_or("a tool");
            let input = update.get("rawInput").cloned().unwrap_or(Value::Null);
            live.doing(doing(&tool_name(name), &input));
            if reading
                .pieces
                .last()
                .is_some_and(|piece| !piece.trim().is_empty())
            {
                reading.pieces.push(String::new());
            }
        }
        _ => {}
    }
}

/// A tool's name as the agent CLI's would read: `mcp_emberhut_task` is `mcp__emberhut__task`.
fn tool_name(name: &str) -> String {
    let server = emberhut_api::mcp::SERVER_NAME;
    name.strip_prefix(&format!("mcp_{server}_"))
        .map_or_else(|| name.to_owned(), |tool| format!("mcp__{server}__{tool}"))
}
