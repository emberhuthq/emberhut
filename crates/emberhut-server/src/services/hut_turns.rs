//! Running a room's turns on a pinned runner hut (ADR 0038).
//!
//! Instead of running the agent CLI on the server machine, [`HutAssistant`] opens or sends to
//! a `room` session on the chosen runner hut via [`RunnerApi`], streams `GET /sessions/{id}/live`
//! into the room's [`LiveSink`] and [`Activity`] (producing masked, sanitized traces), enforces
//! answer deduplication by runner turn id, recovers dropped mid-turn streams upon reconnect, and
//! stops sessions idle beyond [`IDLE`].

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError, Weak};
use std::time::Duration;

use emberhut_api::live::{StepDetail, TouchedFile};
use emberhut_api::runners::{McpEntry, Permission, SendToSession, SessionKind};
use emberhut_api::trace::MAX_DIFF;
use emberhut_api::wire::mcp::TOKEN_HEADER_VALUE;
use emberhut_core::message::{Author, HistoryQuery, Message, NewMessage};
use emberhut_core::room_target::{ResolvedTarget, dropped_mid_turn_line, handover_prompt};
use emberhut_core::trace::{mask_trace_text, truncate_head_bytes};
use emberhut_core::{Clock, RoomId};
use emberhut_db::{DbError, MessageStore, MessageTraceStore, SettingStore};
use futures_util::StreamExt as _;
use futures_util::future::BoxFuture;
use jiff::Timestamp;
use serde_json::{Value, json};

use crate::convert::room_to_api;
use crate::mcp::hut_tokens::HutTokens;
use crate::services::claude::{KeptSession, kept_key};
use crate::services::ember_model::EmberModels;
use crate::services::live::LiveHub;
use crate::services::live_steps::detail::{
    ToolOutcome, extract_call_detail, input_touches_private,
};
use crate::services::live_steps::{Activity, thought_heading, tool_kind, tool_label};
use crate::services::private::PrivatePaths;
use crate::services::room_target::RoomTargetService;
use crate::services::runner_api::{RunnerApi, RunnerError, Verb, by};
use crate::services::runners::SessionId;
use crate::services::talk::{Assistant, AssistantError, LiveSink, NO_REPLY, Turn};

/// Room sessions on a hut close after this long without a turn (30 minutes).
pub const IDLE: Duration = Duration::from_mins(30);

/// Dependencies for [`HutAssistant`].
#[derive(Clone, Debug)]
pub struct HutParts {
    /// Transport to configured and paired runners.
    pub api: Arc<dyn RunnerApi>,
    /// Room target resolver and flags (`serverOnce`, `handover`, `unattended`).
    pub targets: RoomTargetService,
    /// Model catalog & per-room selection.
    pub models: EmberModels,
    /// Per-(room, hut) `/mcp/hut` tokens.
    pub hut_tokens: HutTokens,
    /// Uploads pushed into runner sessions.
    pub transfer: crate::services::transfer::TransferService,
    /// Persisted `agentSession:<room>` state.
    pub settings: SettingStore,
    /// Chat messages for posting mid-turn drops & reconnect recovery.
    pub messages: MessageStore,
    /// Persisted traces for recovered turns.
    pub traces: MessageTraceStore,
    /// Live hub for recovered turn cleanups.
    pub live: LiveHub,
    /// Private paths stripped from recovered step details.
    pub private: PrivatePaths,
    /// Server clock.
    pub clock: Arc<dyn Clock>,
    /// Full URL of `/mcp/hut` as huts reach the server.
    pub mcp_url: String,
}

#[derive(Clone, Debug)]
struct ActiveSession {
    machine: String,
    session_id: String,
    used_at: Timestamp,
    dropped: Option<DroppedTurn>,
}

#[derive(Clone, Debug)]
struct DroppedTurn {
    session_id: String,
    turn_id: String,
}

/// Errors specific to hut turn execution.
#[derive(Debug, thiserror::Error)]
enum HutError {
    #[error("{0}")]
    Msg(String),
    #[error(transparent)]
    Runner(#[from] RunnerError),
    #[error(transparent)]
    Db(#[from] DbError),
    #[error("{0}")]
    Random(#[from] emberhut_core::RandomError),
}

/// Runs room turns on pinned runner huts.
pub struct HutAssistant {
    parts: HutParts,
    assistant: OnceLock<Weak<dyn Assistant>>,
    active: Mutex<HashMap<RoomId, ActiveSession>>,
    recovering: tokio::sync::Mutex<()>,
}

impl std::fmt::Debug for HutAssistant {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HutAssistant")
            .field("mcp_url", &self.parts.mcp_url)
            .finish_non_exhaustive()
    }
}

impl HutAssistant {
    /// Creates a new [`HutAssistant`].
    #[must_use]
    pub fn new(parts: HutParts) -> Self {
        Self {
            parts,
            assistant: OnceLock::new(),
            active: Mutex::default(),
            recovering: tokio::sync::Mutex::new(()),
        }
    }

    /// Binds a weak reference to the top-level assistant (for reading default room prompts without
    /// creating a strong reference cycle).
    pub fn use_assistant(&self, assistant: Weak<dyn Assistant>) {
        drop(self.assistant.set(assistant));
    }

    fn active(&self) -> MutexGuard<'_, HashMap<RoomId, ActiveSession>> {
        self.active.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Checks any rooms that dropped mid-stream when `machine` disconnected and posts completed
    /// answers that were not yet delivered.
    pub async fn recover_dropped(&self, machine: &str) {
        let _guard = self.recovering.lock().await;
        let pending: Vec<(RoomId, DroppedTurn)> = {
            let mut active = self.active();
            let rooms: Vec<RoomId> = active
                .iter()
                .filter(|(_, s)| s.machine == machine && s.dropped.is_some())
                .map(|(r, _)| *r)
                .collect();
            rooms
                .into_iter()
                .filter_map(|r| {
                    let entry = active.get_mut(&r)?;
                    let drop_info = entry.dropped.take()?;
                    Some((r, drop_info))
                })
                .collect()
        };
        for (room, dropped) in pending {
            if let Err(error) = self
                .recover_one(room, machine, &dropped.session_id, &dropped.turn_id)
                .await
            {
                tracing::warn!(%room, %machine, session = %dropped.session_id, %error, "failed to recover dropped hut turn");
            }
        }
    }

    async fn recover_one(
        &self,
        room: RoomId,
        machine: &str,
        session_id: &str,
        turn_id: &str,
    ) -> Result<(), HutError> {
        let state = self
            .parts
            .api
            .call(machine, Verb::Get, &format!("/sessions/{session_id}"), None)
            .await?;
        let Some(turn_obj) = state
            .get("turns")
            .and_then(Value::as_array)
            .and_then(|turns| {
                turns
                    .iter()
                    .find(|t| t.get("id").and_then(Value::as_str) == Some(turn_id))
            })
        else {
            return Ok(());
        };
        let outcome = turn_obj
            .get("outcome")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if outcome.is_empty() {
            // Still running on the hut; put dropped marker back so the next reconnect checks again.
            if let Some(entry) = self.active().get_mut(&room) {
                entry.dropped = Some(DroppedTurn {
                    session_id: session_id.to_owned(),
                    turn_id: turn_id.to_owned(),
                });
            }
            return Ok(());
        }
        if outcome != "completed" {
            return Ok(());
        }
        let mut kept = self
            .parts
            .settings
            .get(&kept_key(room))
            .await?
            .unwrap_or_default();
        if kept.last_turn.as_deref() == Some(turn_id) {
            return Ok(());
        }
        let answer = turn_obj
            .get("last")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        if answer.trim().is_empty() || answer.trim() == NO_REPLY {
            kept.last_turn = Some(turn_id.to_owned());
            self.parts.settings.set(&kept_key(room), &kept).await?;
            return Ok(());
        }

        let sink = self.recover_trace(room, machine, session_id, turn_id).await;
        // Do not overwrite live state for recovered answers.
        self.parts.live.set(room, None);

        kept.last_turn = Some(turn_id.to_owned());
        self.parts.settings.set(&kept_key(room), &kept).await?;
        let msg = self
            .parts
            .messages
            .append(
                NewMessage {
                    room,
                    author: Author::Assistant,
                    text: answer,
                    reply_to: None,
                },
                self.parts.clock.now(),
            )
            .await?;
        if let Some(trace) = sink.take_trace() {
            crate::services::traces::keep(&self.parts.traces, msg.id, trace).await?;
        }
        Ok(())
    }

    async fn recover_trace(
        &self,
        room: RoomId,
        machine: &str,
        session_id: &str,
        turn_id: &str,
    ) -> LiveSink {
        let sink =
            LiveSink::new(self.parts.live.clone(), room).with_private(self.parts.private.clone());
        let mut activity = Activity::new(sink.clone());
        activity.set_session(session_id);
        if let Ok(transcript) = self
            .parts
            .api
            .call(
                machine,
                Verb::Get,
                &format!("/sessions/{session_id}/transcript?limit=400"),
                None,
            )
            .await
            && let Some(events) = transcript.get("events").and_then(Value::as_array)
        {
            let mut delta_text = String::new();
            let mut last_text = String::new();
            let mut outcome_seen = None;
            for step in events {
                apply_step_json(
                    step,
                    turn_id,
                    &mut activity,
                    &mut delta_text,
                    &mut last_text,
                    &mut outcome_seen,
                );
            }
        }
        activity.finish();
        sink
    }

    async fn run_turn(&self, turn: Turn, live: LiveSink) -> Result<Option<String>, HutError> {
        let room = turn.room;
        let ResolvedTarget::Hut {
            pinned, hut_label, ..
        } = self.parts.targets.resolve_for(room).await?
        else {
            return Err(HutError::Msg("room is not targeting a hut".to_owned()));
        };
        let machine = pinned.machine;
        let mut kept: KeptSession = self
            .parts
            .settings
            .get(&kept_key(room))
            .await?
            .unwrap_or_default();
        let existing_id = kept.huts.get(&machine).cloned();
        let permission = self.turn_permission(&machine, turn.from_owner).await?;
        let token = self.parts.hut_tokens.issue(room, &machine)?;
        let prompt = self
            .build_turn_prompt(room, &turn, existing_id.is_some())
            .await?;
        let by_str = if turn.from_owner {
            by::PERSON
        } else {
            by::ASSISTANT
        };

        let (session_id, turn_id) = self
            .dispatch_turn(
                room,
                &machine,
                &pinned.cwd,
                pinned.worktree,
                existing_id.as_deref(),
                &prompt,
                by_str,
                &turn.files,
                token.as_str(),
                permission,
            )
            .await?;

        kept.machine = Some(machine.clone());
        kept.huts.insert(machine.clone(), session_id.clone());
        self.parts.settings.set(&kept_key(room), &kept).await?;
        self.active().insert(
            room,
            ActiveSession {
                machine: machine.clone(),
                session_id: session_id.clone(),
                used_at: self.parts.clock.now(),
                dropped: None,
            },
        );

        let stream_result = self
            .follow_live(&turn, &live, &machine, &hut_label, &session_id, &turn_id)
            .await;
        self.finish_turn_stream(room, kept, turn_id, stream_result)
            .await
    }

    async fn turn_permission(
        &self,
        machine: &str,
        from_owner: bool,
    ) -> Result<Option<Permission>, HutError> {
        if from_owner {
            Ok(Some(Permission::Ask))
        } else if self.parts.targets.unattended_allowed(machine).await? {
            Ok(None)
        } else {
            Ok(Some(Permission::DontAsk))
        }
    }

    async fn build_turn_prompt(
        &self,
        room: RoomId,
        turn: &Turn,
        has_existing: bool,
    ) -> Result<String, HutError> {
        if !self.parts.targets.take_handover(room) || has_existing {
            return Ok(turn.prompt.clone());
        }
        let prior: Vec<(String, String)> = self
            .parts
            .messages
            .page(room, HistoryQuery::default())
            .await?
            .into_iter()
            .filter(|m| m.id != turn.said.id)
            .map(speaker_line)
            .collect();
        let block = handover_prompt(&prior);
        if block.is_empty() {
            Ok(turn.prompt.clone())
        } else {
            Ok(format!("{block}\n\n{}", turn.prompt))
        }
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "dispatches to existing or new runner room session"
    )]
    async fn dispatch_turn(
        &self,
        room: RoomId,
        machine: &str,
        cwd: &str,
        worktree: bool,
        existing_id: Option<&str>,
        prompt: &str,
        by_str: &str,
        files: &[crate::services::uploads::Attachment],
        token: &str,
        permission: Option<Permission>,
    ) -> Result<(String, String), HutError> {
        let model = self
            .parts
            .models
            .of(room)
            .await?
            .map(|(choice, _)| choice.model);
        let system = self.room_system_prompt(room).await?;
        let Some(id) = existing_id else {
            return self
                .open_and_send(
                    room,
                    machine,
                    cwd,
                    worktree,
                    prompt,
                    by_str,
                    files,
                    model.as_deref(),
                    system.as_deref(),
                    token,
                    None,
                    permission,
                )
                .await;
        };
        match self
            .send_existing(
                machine,
                id,
                prompt,
                by_str,
                files,
                token,
                permission.clone(),
            )
            .await
        {
            Ok(tid) => Ok((id.to_owned(), tid)),
            Err(RunnerError::Refused(_)) => {
                self.open_and_send(
                    room,
                    machine,
                    cwd,
                    worktree,
                    prompt,
                    by_str,
                    files,
                    model.as_deref(),
                    system.as_deref(),
                    token,
                    None,
                    permission,
                )
                .await
            }
            Err(err) => Err(err.into()),
        }
    }

    async fn finish_turn_stream(
        &self,
        room: RoomId,
        kept: KeptSession,
        turn_id: String,
        stream_result: Result<Option<String>, HutError>,
    ) -> Result<Option<String>, HutError> {
        match stream_result {
            Ok(Some(text)) => {
                if let Some(entry) = self.active().get_mut(&room) {
                    entry.used_at = self.parts.clock.now();
                    entry.dropped = None;
                }
                let mut latest_kept = self
                    .parts
                    .settings
                    .get(&kept_key(room))
                    .await?
                    .unwrap_or(kept);
                if latest_kept.last_turn.as_deref() == Some(&turn_id) {
                    return Ok(None);
                }
                latest_kept.last_turn = Some(turn_id);
                self.parts
                    .settings
                    .set(&kept_key(room), &latest_kept)
                    .await?;
                Ok(Some(text))
            }
            Ok(None) => {
                if let Some(entry) = self.active().get_mut(&room) {
                    entry.used_at = self.parts.clock.now();
                }
                Ok(None)
            }
            Err(err) => Err(err),
        }
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "sending a turn passes room context, files, token, and permission together"
    )]
    async fn send_existing(
        &self,
        machine: &str,
        session_id: &str,
        prompt: &str,
        by_who: &str,
        files: &[crate::services::uploads::Attachment],
        token: &str,
        permission: Option<Permission>,
    ) -> Result<String, RunnerError> {
        if !files.is_empty()
            && let Ok(sid) = SessionId::parse(session_id)
        {
            for att in files {
                if let Err(error) = self
                    .parts
                    .transfer
                    .push(machine, &sid, &att.path.to_string_lossy(), by_who)
                    .await
                {
                    tracing::warn!(%machine, session = %session_id, %error, "failed pushing attachment to hut session");
                }
            }
        }
        let payload = SendToSession {
            text: Some(prompt.to_owned()),
            files: Vec::new(),
            token: Some(token.to_owned()),
            permission,
        };
        let mut body = serde_json::to_value(&payload)
            .map_err(|e| RunnerError::Local(format!("serialize send body: {e}")))?;
        if let Some(obj) = body.as_object_mut() {
            obj.insert("prompt".to_owned(), Value::String(prompt.to_owned()));
            obj.insert("by".to_owned(), Value::String(by_who.to_owned()));
        }
        let resp = self
            .parts
            .api
            .call(
                machine,
                Verb::Post,
                &format!("/sessions/{session_id}/send"),
                Some(body),
            )
            .await?;
        resp.get("turn")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .ok_or_else(|| RunnerError::Refused("runner did not return a turn id".to_owned()))
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "opening a room session maps NewSession fields cleanly"
    )]
    async fn open_and_send(
        &self,
        room: RoomId,
        machine: &str,
        cwd: &str,
        worktree: bool,
        prompt: &str,
        by_who: &str,
        files: &[crate::services::uploads::Attachment],
        model: Option<&str>,
        system: Option<&str>,
        token: &str,
        resume: Option<&str>,
        permission: Option<Permission>,
    ) -> Result<(String, String), HutError> {
        let mut headers = BTreeMap::new();
        headers.insert("Authorization".to_owned(), TOKEN_HEADER_VALUE.to_owned());
        let mcp = McpEntry {
            url: self.parts.mcp_url.clone(),
            headers,
        };
        let open_prompt = if files.is_empty() { prompt } else { "" };
        let mut obj = serde_json::Map::new();
        obj.insert(
            "kind".to_owned(),
            Value::String(SessionKind::Room.to_string()),
        );
        obj.insert("room".to_owned(), json!(room_to_api(room).get()));
        obj.insert("cwd".to_owned(), Value::String(cwd.to_owned()));
        if worktree {
            obj.insert("worktree".to_owned(), Value::Bool(true));
        }
        if !open_prompt.is_empty() {
            obj.insert("text".to_owned(), Value::String(open_prompt.to_owned()));
            obj.insert("prompt".to_owned(), Value::String(open_prompt.to_owned()));
            obj.insert("by".to_owned(), Value::String(by_who.to_owned()));
        }
        if let Some(m) = model {
            obj.insert("model".to_owned(), Value::String(m.to_owned()));
        }
        if let Some(s) = system.filter(|s| !s.trim().is_empty()) {
            obj.insert("system".to_owned(), Value::String(s.to_owned()));
        }
        obj.insert(
            "mcp".to_owned(),
            serde_json::to_value(mcp).unwrap_or(Value::Null),
        );
        obj.insert("token".to_owned(), Value::String(token.to_owned()));
        if let Some(r) = resume {
            obj.insert("resume".to_owned(), Value::String(r.to_owned()));
        }
        if let Some(p) = &permission {
            obj.insert("permission".to_owned(), Value::String(p.to_string()));
        }

        let resp = self
            .parts
            .api
            .call(machine, Verb::Post, "/sessions", Some(Value::Object(obj)))
            .await?;
        let session_id = resp
            .get("id")
            .and_then(Value::as_str)
            .or_else(|| resp.pointer("/session/id").and_then(Value::as_str))
            .map(str::to_owned)
            .ok_or_else(|| HutError::Msg("runner did not return a session id".to_owned()))?;
        if let Some(tid) = resp.get("turn").and_then(Value::as_str)
            && !tid.is_empty()
            && files.is_empty()
        {
            return Ok((session_id, tid.to_owned()));
        }
        let tid = self
            .send_existing(
                machine,
                &session_id,
                prompt,
                by_who,
                files,
                token,
                permission,
            )
            .await?;
        Ok((session_id, tid))
    }

    async fn follow_live(
        &self,
        turn: &Turn,
        live: &LiveSink,
        machine: &str,
        hut_label: &str,
        session_id: &str,
        turn_id: &str,
    ) -> Result<Option<String>, HutError> {
        let mut stream = match self
            .parts
            .api
            .stream(machine, &format!("/sessions/{session_id}/live?after=0"))
            .await
        {
            Ok(s) => s,
            Err(err) => {
                self.record_drop(turn.room, machine, hut_label, session_id, turn_id)
                    .await;
                tracing::warn!(%machine, session = %session_id, %err, "hut live stream failed to open mid-turn");
                return Ok(None);
            }
        };

        let mut activity = Activity::new(live.clone());
        activity.set_session(session_id);
        let mut buf: Vec<u8> = Vec::new();
        let mut delta_text = String::new();
        let mut last_text = String::new();
        let mut end_outcome: Option<String> = None;
        let mut interrupted = false;

        loop {
            let chunk = tokio::select! {
                biased;
                () = turn.interrupt.cancelled(), if !interrupted => {
                    interrupted = true;
                    drop(
                        self.parts
                            .api
                            .call(machine, Verb::Post, &format!("/sessions/{session_id}/interrupt"), None)
                            .await,
                    );
                    continue;
                }
                () = turn.stopping.cancelled(), if !interrupted => {
                    interrupted = true;
                    drop(
                        self.parts
                            .api
                            .call(machine, Verb::Post, &format!("/sessions/{session_id}/interrupt"), None)
                            .await,
                    );
                    continue;
                }
                next = stream.next() => next,
            };

            let Some(item) = chunk else {
                break;
            };
            let Ok(bytes) = item else {
                self.record_drop(turn.room, machine, hut_label, session_id, turn_id)
                    .await;
                return Ok(None);
            };
            buf.extend_from_slice(&bytes);
            drain_sse_buf(
                &mut buf,
                turn_id,
                &mut activity,
                &mut delta_text,
                &mut last_text,
                &mut end_outcome,
            );
            if end_outcome.is_some() {
                break;
            }
        }

        if interrupted {
            return Ok(None);
        }

        let Some(outcome) = end_outcome else {
            self.record_drop(turn.room, machine, hut_label, session_id, turn_id)
                .await;
            return Ok(None);
        };

        if outcome == "interrupted" || outcome == "cancelled" {
            return Ok(None);
        }

        let answer = self
            .finish_live_answer(
                machine, session_id, turn_id, last_text, delta_text, &outcome,
            )
            .await?;
        activity.finish();
        Ok(Some(answer))
    }

    async fn finish_live_answer(
        &self,
        machine: &str,
        session_id: &str,
        turn_id: &str,
        mut answer: String,
        delta_text: String,
        outcome: &str,
    ) -> Result<String, HutError> {
        if let Ok(state) = self
            .parts
            .api
            .call(machine, Verb::Get, &format!("/sessions/{session_id}"), None)
            .await
            && let Some(last) = state
                .get("turns")
                .and_then(Value::as_array)
                .and_then(|turns| {
                    turns
                        .iter()
                        .find(|t| t.get("id").and_then(Value::as_str) == Some(turn_id))
                })
                .and_then(|t| t.get("last"))
                .and_then(Value::as_str)
            && !last.is_empty()
        {
            answer = last.to_owned();
        }
        if answer.trim().is_empty() && !delta_text.trim().is_empty() {
            answer = delta_text;
        }
        if outcome == "failed" && answer.trim().is_empty() {
            return Err(HutError::Msg("the hut session turn failed".to_owned()));
        }
        Ok(answer)
    }

    async fn record_drop(
        &self,
        room: RoomId,
        machine: &str,
        hut_label: &str,
        session_id: &str,
        turn_id: &str,
    ) {
        {
            let mut active = self.active();
            if let Some(entry) = active.get_mut(&room) {
                entry.dropped = Some(DroppedTurn {
                    session_id: session_id.to_owned(),
                    turn_id: turn_id.to_owned(),
                });
            }
        }
        let line = dropped_mid_turn_line(hut_label);
        if let Err(error) = self
            .parts
            .messages
            .append(
                NewMessage {
                    room,
                    author: Author::Event,
                    text: line,
                    reply_to: None,
                },
                self.parts.clock.now(),
            )
            .await
        {
            tracing::warn!(%room, %machine, %error, "could not note mid-turn hut drop");
        }
    }

    async fn room_system_prompt(&self, room: RoomId) -> Result<Option<String>, DbError> {
        let Some(weak) = self.assistant.get() else {
            return Ok(None);
        };
        let Some(assistant) = weak.upgrade() else {
            return Ok(None);
        };
        assistant.room_prompt(room).await
    }
}

impl Assistant for HutAssistant {
    fn respond(
        &self,
        turn: Turn,
        live: LiveSink,
    ) -> BoxFuture<'_, Result<Option<String>, AssistantError>> {
        Box::pin(async move { self.run_turn(turn, live).await.map_err(AssistantError::new) })
    }

    fn close_idle(&self) {
        let now = self.parts.clock.now();
        let idle = jiff::SignedDuration::try_from(IDLE).unwrap_or_default();
        let stale: Vec<(RoomId, String, String)> = {
            let mut active = self.active();
            let rooms: Vec<RoomId> = active
                .iter()
                .filter(|(_, s)| s.dropped.is_none() && now.duration_since(s.used_at) >= idle)
                .map(|(r, _)| *r)
                .collect();
            rooms
                .into_iter()
                .filter_map(|r| active.remove(&r).map(|s| (r, s.machine, s.session_id)))
                .collect()
        };
        for (_, machine, session_id) in stale {
            let api = Arc::clone(&self.parts.api);
            tokio::spawn(async move {
                drop(
                    api.call(
                        &machine,
                        Verb::Post,
                        &format!("/sessions/{session_id}/stop"),
                        None,
                    )
                    .await,
                );
            });
        }
    }

    fn close_all(&self) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            let entries: Vec<(String, String)> = {
                let mut active = self.active();
                active
                    .drain()
                    .map(|(_, s)| (s.machine, s.session_id))
                    .collect()
            };
            for (machine, session_id) in entries {
                drop(
                    self.parts
                        .api
                        .call(
                            &machine,
                            Verb::Post,
                            &format!("/sessions/{session_id}/stop"),
                            None,
                        )
                        .await,
                );
            }
        })
    }
}

fn drain_sse_buf(
    buf: &mut Vec<u8>,
    turn_id: &str,
    activity: &mut Activity,
    delta_text: &mut String,
    last_text: &mut String,
    end_outcome: &mut Option<String>,
) {
    while let Some(pos) = buf.iter().position(|b| *b == b'\n') {
        let line_bytes: Vec<u8> = buf.drain(..=pos).collect();
        let sse_line = String::from_utf8_lossy(&line_bytes);
        let Some(data) = sse_line.trim().strip_prefix("data:") else {
            continue;
        };
        let Ok(event) = serde_json::from_str::<Value>(data.trim()) else {
            continue;
        };
        apply_live_event(
            event_ref(&event),
            turn_id,
            activity,
            delta_text,
            last_text,
            end_outcome,
        );
        if end_outcome.is_some() {
            break;
        }
    }
}

const fn event_ref(v: &Value) -> &Value {
    v
}

fn apply_live_event(
    event: &Value,
    turn_id: &str,
    activity: &mut Activity,
    delta_text: &mut String,
    last_text: &mut String,
    end_outcome: &mut Option<String>,
) {
    match event.get("type").and_then(Value::as_str) {
        Some("step") => {
            if let Some(step) = event.get("step") {
                apply_step_json(step, turn_id, activity, delta_text, last_text, end_outcome);
            }
        }
        Some("delta") => {
            if let Some(ev_turn) = event.get("turn").and_then(Value::as_str)
                && ev_turn != turn_id
            {
                return;
            }
            if event.get("start").and_then(Value::as_bool) == Some(true) {
                delta_text.clear();
            } else if let Some(t) = event.get("text").and_then(Value::as_str) {
                delta_text.push_str(t);
            }
            if !delta_text.trim().is_empty() {
                activity.writing(delta_text.clone());
            }
        }
        Some("think") => {
            if let Some(ev_turn) = event.get("turn").and_then(Value::as_str)
                && ev_turn != turn_id
            {
                return;
            }
            let text = event
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or_default();
            activity.thinking(thought_heading(text));
        }
        _ => {}
    }
}

fn apply_step_json(
    step: &Value,
    turn_id: &str,
    activity: &mut Activity,
    _delta_text: &mut String,
    last_text: &mut String,
    end_outcome: &mut Option<String>,
) {
    if let Some(step_turn) = step.get("turn").and_then(Value::as_str)
        && step_turn != turn_id
    {
        return;
    }
    if step.get("parent").is_some_and(|p| !p.is_null())
        && matches!(
            step.get("kind").and_then(Value::as_str),
            Some("tool" | "result" | "thinking" | "text")
        )
    {
        return;
    }
    match step.get("kind").and_then(Value::as_str) {
        Some("tool") => apply_tool_step(step, activity),
        Some("result") => {
            let id = step
                .get("id")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or("tool");
            let failed = step.get("error").and_then(Value::as_bool).unwrap_or(false);
            let output = step
                .get("text")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .map(str::to_owned);
            let outcome = ToolOutcome {
                output,
                exit: None,
                patch: None,
            };
            activity.call_ended_with(id, failed, Some(&outcome));
        }
        Some("thinking") => {
            let text = step.get("text").and_then(Value::as_str).unwrap_or_default();
            activity.thinking(thought_heading(text));
        }
        Some("text") => {
            let text = step.get("text").and_then(Value::as_str).unwrap_or_default();
            if !text.trim().is_empty() {
                text.clone_into(last_text);
                activity.writing(last_text.clone());
            }
        }
        Some("end") => {
            *end_outcome = Some(
                step.get("outcome")
                    .and_then(Value::as_str)
                    .unwrap_or("completed")
                    .to_owned(),
            );
        }
        _ => {}
    }
}

fn apply_tool_step(step: &Value, activity: &mut Activity) {
    let id = step
        .get("id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or("tool");
    let name = step.get("name").and_then(Value::as_str).unwrap_or_default();
    let input_val: Value = match step.get("input") {
        Some(Value::String(s)) => serde_json::from_str(s).unwrap_or(Value::Null),
        Some(v) => v.clone(),
        None => Value::Null,
    };
    let label = if !name.is_empty() && !input_val.is_null() {
        tool_label(name, &input_val, None)
    } else {
        step.get("doing")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map_or_else(|| "Running a tool".to_owned(), mask_trace_text)
    };
    let priv_hit = input_touches_private(&input_val, activity.private());
    let mut step_detail = if priv_hit {
        None
    } else {
        extract_call_detail(name, &input_val, activity.private())
    };
    if !priv_hit
        && let Some(raw_diff) = step.get("diff").and_then(Value::as_str)
        && !raw_diff.is_empty()
        && step_detail.as_ref().is_none_or(|d| d.diff.is_none())
    {
        let masked = mask_trace_text(raw_diff);
        let (head, cut) = truncate_head_bytes(&masked, MAX_DIFF);
        let d = step_detail.get_or_insert_with(StepDetail::default);
        d.cut |= cut;
        d.diff = Some(head);
        if let Some(path) = input_val
            .get("file_path")
            .or_else(|| input_val.get("Path"))
            .or_else(|| input_val.get("path"))
            .and_then(Value::as_str)
            && d.files.is_empty()
        {
            d.files.push(TouchedFile {
                path: path.to_owned(),
                edited: true,
                added: 0,
                removed: 0,
            });
        }
    }
    if priv_hit {
        activity.mark_private(id);
    }
    activity.call_started_with(id, label, tool_kind(name), step_detail);
}

fn speaker_line(msg: Message) -> (String, String) {
    let speaker = match msg.author {
        Author::User => "Owner",
        Author::Assistant => "Assistant",
        Author::Event => "Event",
    };
    (speaker.to_owned(), msg.text)
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    use axum::body::Bytes;
    use emberhut_api::ember_model::Provider;
    use emberhut_api::room_target::{PinnedTarget, RoomTarget, RoomTargetChange};
    use emberhut_core::agents::AgentId;
    use emberhut_core::{OsRandom, RandomSource};
    use emberhut_db::Database;
    use futures_util::stream;
    use tokio_util::sync::CancellationToken;

    use super::*;
    use crate::services::activity::ActivityLog;
    use crate::services::coding_app::NoCodingApp;
    use crate::services::ember_model::{Catalog, CatalogModel};
    use crate::services::machines::MachineService;
    use crate::services::room_target::RoomTargetParts;
    use crate::services::runner_links::RunnerLinks;
    use crate::services::runners::{RunnerParts, RunnerService};
    use crate::services::tasks::{ArtifactFiles, NoWorkers, TaskParts, TaskService, Thumbnailer};
    use crate::services::tasks_model::TasksDefault;
    use crate::services::threads::ThreadService;
    use crate::services::transfer::{Roots, TransferParts, TransferService};

    #[derive(Debug)]
    struct MutableClock(Mutex<Timestamp>);
    impl Clock for MutableClock {
        fn now(&self) -> Timestamp {
            *self.0.lock().unwrap()
        }
    }

    #[derive(Debug)]
    struct NoThumbs;
    impl Thumbnailer for NoThumbs {
        fn make<'a>(
            &'a self,
            _: &'a Path,
            _: &'a Path,
            _: bool,
        ) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async { Err("none".to_owned()) })
        }
    }

    #[derive(Debug)]
    struct FakeHutRunner {
        calls: Mutex<Vec<(String, String, Option<Value>)>>,
        drop_stream: AtomicBool,
        turn_seq: AtomicUsize,
    }

    impl FakeHutRunner {
        fn new(drop_stream: bool) -> Self {
            Self {
                calls: Mutex::default(),
                drop_stream: AtomicBool::new(drop_stream),
                turn_seq: AtomicUsize::new(0),
            }
        }
    }

    impl RunnerApi for FakeHutRunner {
        fn machines(&self) -> Vec<String> {
            vec!["workstation".to_owned()]
        }
        fn place(&self, _machine: &str) -> String {
            "workstation".to_owned()
        }
        fn address(&self, _machine: &str) -> Option<String> {
            Some("http://127.0.0.1:9999".to_owned())
        }
        fn tokens(&self) -> BoxFuture<'_, BTreeMap<String, String>> {
            Box::pin(async { BTreeMap::new() })
        }
        fn call<'a>(
            &'a self,
            _machine: &'a str,
            verb: Verb,
            path: &'a str,
            body: Option<Value>,
        ) -> BoxFuture<'a, Result<Value, RunnerError>> {
            let method = match verb {
                Verb::Get => "GET",
                Verb::Post => "POST",
            }
            .to_owned();
            let path = path.to_owned();
            self.calls
                .lock()
                .unwrap()
                .push((method.clone(), path.clone(), body.clone()));
            Box::pin(async move {
                match (method.as_str(), path.as_str()) {
                    ("GET", "/accounts") => Ok(json!({
                        "accounts": [{ "id": "a1", "name": "Primary", "enabled": true, "loggedIn": true }],
                        "engines": [{ "kind": "claude", "available": true }]
                    })),
                    ("POST", "/sessions") => {
                        let n = self.turn_seq.fetch_add(1, Ordering::Relaxed) + 1;
                        Ok(json!({ "id": "sess-demo-1", "turn": format!("sess-demo-1:{n}") }))
                    }
                    ("POST", "/sessions/sess-demo-1/send") => {
                        let n = self.turn_seq.fetch_add(1, Ordering::Relaxed) + 1;
                        Ok(
                            json!({ "ok": true, "turn": format!("sess-demo-1:{n}"), "queued": false }),
                        )
                    }
                    ("GET", "/sessions/sess-demo-1") => Ok(json!({
                        "id": "sess-demo-1",
                        "turns": [{ "id": "sess-demo-1:1", "outcome": "completed", "last": "All fixed on workstation!" }]
                    })),
                    ("GET", p) if p.starts_with("/sessions/sess-demo-1/transcript") => Ok(json!({
                        "events": [
                            { "seq": 1, "turn": "sess-demo-1:1", "kind": "tool", "id": "c-1", "name": "Read", "input": { "file_path": "src/lib.rs" } },
                            { "seq": 2, "turn": "sess-demo-1:1", "kind": "result", "id": "c-1", "error": false, "text": "ok" },
                            { "seq": 3, "turn": "sess-demo-1:1", "kind": "text", "text": "All fixed on workstation!" },
                            { "seq": 4, "turn": "sess-demo-1:1", "kind": "end", "outcome": "completed" }
                        ]
                    })),
                    _ => Ok(json!({ "ok": true })),
                }
            })
        }
        fn stream<'a>(
            &'a self,
            _machine: &'a str,
            _path: &'a str,
        ) -> BoxFuture<'a, Result<crate::services::runner_api::ByteStream, RunnerError>> {
            let drop_mid = self.drop_stream.swap(false, Ordering::Relaxed);
            Box::pin(async move {
                if drop_mid {
                    let s = stream::iter(vec![
                        Ok(Bytes::from(
                            "data: {\"type\":\"step\",\"step\":{\"turn\":\"sess-demo-1:1\",\"kind\":\"tool\",\"id\":\"c-1\",\"name\":\"Read\",\"input\":{\"file_path\":\"src/lib.rs\"}}}\n\n",
                        )),
                        Err(RunnerError::Unreachable {
                            machine: "workstation".to_owned(),
                            cause: "closed".to_owned(),
                        }),
                    ]);
                    return Ok(Box::pin(s) as _);
                }
                let secret = ["sk-", "1234567890abcdefghijklmnop"].concat();
                let frames = vec![
                    Ok(Bytes::from(format!(
                        "data: {{\"type\":\"step\",\"step\":{{\"turn\":\"sess-demo-1:1\",\"kind\":\"tool\",\"id\":\"c-1\",\"name\":\"Bash\",\"input\":{{\"command\":\"echo {secret}\"}}}}}}\n\n"
                    ))),
                    Ok(Bytes::from(
                        "data: {\"type\":\"step\",\"step\":{\"turn\":\"sess-demo-1:1\",\"kind\":\"result\",\"id\":\"c-1\",\"error\":false,\"text\":\"done\"}}\n\n",
                    )),
                    Ok(Bytes::from(
                        "data: {\"type\":\"step\",\"step\":{\"turn\":\"sess-demo-1:1\",\"kind\":\"text\",\"text\":\"All fixed on workstation!\"}}\n\n",
                    )),
                    Ok(Bytes::from(
                        "data: {\"type\":\"step\",\"step\":{\"turn\":\"sess-demo-1:1\",\"kind\":\"end\",\"outcome\":\"completed\"}}\n\n",
                    )),
                ];
                Ok(Box::pin(stream::iter(frames)) as _)
            })
        }
        fn upload<'a>(
            &'a self,
            _machine: &'a str,
            _path: &'a str,
            _file: &'a Path,
        ) -> BoxFuture<'a, Result<Value, RunnerError>> {
            Box::pin(async { Ok(json!({})) })
        }
        fn download<'a>(
            &'a self,
            _machine: &'a str,
            _path: &'a str,
            _file: &'a Path,
            _limit: u64,
        ) -> BoxFuture<'a, Result<u64, RunnerError>> {
            Box::pin(async { Ok(0) })
        }
        fn health<'a>(&'a self, _machine: &'a str) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async { Ok(()) })
        }
    }

    fn setup_tasks(db: &Database, dyn_clock: Arc<dyn Clock>) -> (ActivityLog, TaskService) {
        let activity = ActivityLog::new(db.clone(), Arc::clone(&dyn_clock));
        let plan = crate::services::plan::PlanService::new(
            db.settings(),
            db.log(),
            Arc::clone(&dyn_clock),
        );
        let tasks = TaskService::new(TaskParts {
            db: db.clone(),
            clock: dyn_clock,
            zone: jiff::tz::TimeZone::UTC,
            plan,
            activity: activity.clone(),
            files: ArtifactFiles::new(
                None,
                Path::new("/tmp"),
                std::path::PathBuf::from("/tmp/thumbs"),
                Arc::new(NoThumbs),
            ),
            workers: Arc::new(NoWorkers),
            task_plans: false,
            stall_after: jiff::SignedDuration::from_hours(1),
        });
        (activity, tasks)
    }

    async fn setup_huts(
        db: &Database,
        runner: Arc<FakeHutRunner>,
        clock: Arc<MutableClock>,
    ) -> (HutAssistant, RoomTargetService, RoomId, LiveHub) {
        let dyn_clock: Arc<dyn Clock> = clock;
        let random: Arc<dyn RandomSource> = Arc::new(OsRandom);
        let api: Arc<dyn RunnerApi> = runner;
        let (activity, tasks) = setup_tasks(db, Arc::clone(&dyn_clock));
        let threads =
            ThreadService::new(db.threads(), Arc::clone(&dyn_clock), Arc::new(NoCodingApp));
        let transfer = TransferService::new(TransferParts {
            api: Arc::clone(&api),
            pulls: db.pulls(),
            activity: activity.clone(),
            roots: Roots {
                uploads: std::path::PathBuf::from("/tmp"),
                home: None,
                private: PrivatePaths::default(),
            },
            clock: Arc::clone(&dyn_clock),
            random: Arc::clone(&random),
        });
        let runners = RunnerService::new(RunnerParts {
            api: Arc::clone(&api),
            threads,
            store: db.threads(),
            usage: db.usage(),
            activity,
            transfer: transfer.clone(),
            clock: Arc::clone(&dyn_clock),
            tasks,
            models: TasksDefault::new(db.settings()),
        });
        runners.tick_one("workstation").await;
        let machines = MachineService::new(
            db.machines(),
            db.threads(),
            db.usage(),
            runners.clone(),
            Arc::clone(&dyn_clock),
        );
        let mut catalog = Catalog::default();
        catalog.models.push(CatalogModel {
            provider: Provider::Claude,
            model: "claude-sonnet-4-6".to_owned(),
            label: "Sonnet 4.6".to_owned(),
        });
        let models = EmberModels::new(
            db.settings(),
            db.rooms(),
            db.messages(),
            Arc::clone(&dyn_clock),
            catalog,
            None,
        );
        let hut_tokens = HutTokens::new(random);
        let targets = RoomTargetService::new(RoomTargetParts {
            settings: db.settings(),
            rooms: db.rooms(),
            messages: db.messages(),
            agents: db.agents(),
            family: db.family(),
            runners,
            links: RunnerLinks::new(),
            machines,
            models: models.clone(),
            hut_tokens: hut_tokens.clone(),
            clock: Arc::clone(&dyn_clock),
        });
        let room = db.rooms().create("api", dyn_clock.now()).await.unwrap().id;
        targets
            .change(
                room,
                RoomTargetChange {
                    target: Some(RoomTarget::Pinned(PinnedTarget {
                        machine: "workstation".into(),
                        cwd: "~/api".to_owned(),
                        worktree: true,
                    })),
                    server_once: false,
                },
            )
            .await
            .unwrap();
        let live = LiveHub::default();
        let huts = HutAssistant::new(HutParts {
            api,
            targets: targets.clone(),
            models,
            hut_tokens,
            transfer,
            settings: db.settings(),
            messages: db.messages(),
            traces: db.message_traces(),
            live: live.clone(),
            private: PrivatePaths::default(),
            clock: dyn_clock,
            mcp_url: format!("http://127.0.0.1:8080{}", emberhut_api::paths::MCP_HUT),
        });
        (huts, targets, room, live)
    }

    #[tokio::test]
    async fn runs_turn_on_hut_streams_masked_trace_and_closes_idle() {
        let dir = tempfile::tempdir().unwrap();
        let url = emberhut_db::DatabaseUrl::from_path(&dir.path().join("emberhut.db")).unwrap();
        let db = Database::connect(&url).await.unwrap();
        let now = Timestamp::from_second(1_770_000_000).unwrap();
        let clock = Arc::new(MutableClock(Mutex::new(now)));
        let runner = Arc::new(FakeHutRunner::new(false));
        let (huts, _targets, room, live) = setup_huts(&db, runner.clone(), clock.clone()).await;

        let msg = db
            .messages()
            .append(
                NewMessage {
                    room,
                    author: Author::User,
                    text: "Run tests".to_owned(),
                    reply_to: None,
                },
                now,
            )
            .await
            .unwrap();
        let sink = LiveSink::new(live.clone(), room);
        let turn = Turn {
            room,
            said: msg,
            history: Vec::new(),
            files: Vec::new(),
            stopping: CancellationToken::new(),
            prompt: "Run tests".to_owned(),
            from_owner: true,
            interrupt: CancellationToken::new(),
            agent_token: None,
        };
        let reply = huts.respond(turn.clone(), sink.clone()).await.unwrap();
        assert_eq!(reply.as_deref(), Some("All fixed on workstation!"));
        let trace = sink.take_trace().unwrap();
        assert_eq!(trace.session.as_deref(), Some("sess-demo-1"));
        assert!(
            !trace.steps[0]
                .detail
                .as_ref()
                .unwrap()
                .command
                .as_deref()
                .unwrap()
                .contains(&["sk-", "123456"].concat())
        );

        let calls = runner.calls.lock().unwrap().clone();
        let open_body = calls
            .iter()
            .find(|(m, p, _)| m == "POST" && p == "/sessions")
            .unwrap()
            .2
            .clone()
            .unwrap();
        assert_eq!(open_body["kind"], "room");
        assert_eq!(open_body["permission"], "ask");
        assert_eq!(
            open_body["mcp"]["headers"]["Authorization"],
            TOKEN_HEADER_VALUE
        );
        assert!(open_body["token"].as_str().is_some_and(|s| !s.is_empty()));

        // Advance past IDLE (30m) and trigger close_idle -> calls POST /sessions/sess-demo-1/stop.
        *clock.0.lock().unwrap() = now
            .checked_add(jiff::SignedDuration::from_mins(31))
            .unwrap();
        huts.close_idle();
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(
            runner
                .calls
                .lock()
                .unwrap()
                .iter()
                .any(|(m, p, _)| m == "POST" && p == "/sessions/sess-demo-1/stop")
        );

        // Make sure unused helper types in tests aren't flagged.
        let _ = AgentId::MAIN;
    }

    #[tokio::test]
    async fn handles_mid_turn_drop_and_recovers_without_duplicate_answers() {
        let dir = tempfile::tempdir().unwrap();
        let url = emberhut_db::DatabaseUrl::from_path(&dir.path().join("emberhut.db")).unwrap();
        let db = Database::connect(&url).await.unwrap();
        let now = Timestamp::from_second(1_770_000_000).unwrap();
        let clock = Arc::new(MutableClock(Mutex::new(now)));
        let runner = Arc::new(FakeHutRunner::new(true));
        let (huts, _targets, room, live) = setup_huts(&db, runner, clock).await;

        let msg = db
            .messages()
            .append(
                NewMessage {
                    room,
                    author: Author::User,
                    text: "Fix bug".to_owned(),
                    reply_to: None,
                },
                now,
            )
            .await
            .unwrap();
        let turn = Turn {
            room,
            said: msg,
            history: Vec::new(),
            files: Vec::new(),
            stopping: CancellationToken::new(),
            prompt: "Fix bug".to_owned(),
            from_owner: true,
            interrupt: CancellationToken::new(),
            agent_token: None,
        };
        let reply = huts.respond(turn, LiveSink::new(live, room)).await.unwrap();
        assert_eq!(reply, None);

        // Event posted noting hut dropped off mid-turn.
        let history = db
            .messages()
            .page(room, HistoryQuery::default())
            .await
            .unwrap();
        assert!(
            history
                .iter()
                .any(|m| m.author == Author::Event && m.text.contains("dropped off"))
        );

        // Reconnect recovers the answer once and dedupes a second call.
        huts.recover_dropped("workstation").await;
        huts.recover_dropped("workstation").await;
        let after = db
            .messages()
            .page(room, HistoryQuery::default())
            .await
            .unwrap();
        let answers: Vec<_> = after
            .iter()
            .filter(|m| m.author == Author::Assistant && m.text == "All fixed on workstation!")
            .collect();
        assert_eq!(answers.len(), 1);
        assert!(
            db.message_traces()
                .get(answers[0].id)
                .await
                .unwrap()
                .is_some()
        );
    }
}
