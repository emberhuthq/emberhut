//! Typed lifecycle hook payloads, traits, and capability-checked `HookRegistrar`.

use std::borrow::Cow;
use std::fmt;
use std::sync::Arc;

use emberhut_core::task::{ProjectId, Status, TaskId};
use emberhut_core::{MessageId, RoomId};
use futures_util::future::BoxFuture;
use jiff::Timestamp;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::PluginError;
use crate::manifest::{Capability, HookKind, PluginManifest};

/// Input passed to `before_turn_context` hooks prior to prompt dispatch.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TurnContextInput {
    /// Target room receiving the turn.
    pub room: RoomId,
    /// Triggering message identifier.
    pub message_id: MessageId,
    /// Bounded preview of the incoming prompt text.
    pub prompt_preview: String,
    /// Linked task when the room is a task thread.
    pub active_task_id: Option<TaskId>,
    /// The project whose room it is, if any (`MemoryReader::project_name` names it).
    pub project: Option<ProjectId>,
    /// Remaining prompt token budget reserved for plugin context frames.
    pub remaining_token_budget: u32,
}

/// Prompt context contribution returned by a `before_turn_context` hook.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ContextFrame {
    /// Plugin-unique frame identifier used for deterministic tie-breaking.
    pub id: String,
    /// Contributing plugin identifier.
    pub source_plugin: Cow<'static, str>,
    /// Priority score (higher packs earlier into `remaining_token_budget`).
    pub priority: u16,
    /// Estimated token cost checked against `remaining_token_budget`.
    pub estimated_tokens: u32,
    /// Plain/markdown context text injected into the turn prompt.
    pub content: String,
    /// Hint describing how many turns the frame remains relevant.
    pub ttl_turns: u8,
}

/// Coarse completion outcome of a room turn.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TurnOutcome {
    /// Assistant committed a reply message.
    Replied,
    /// Assistant returned `NO_REPLY` / empty reply.
    NoReply,
    /// Turn was cancelled by the user or shutdown drain.
    Stopped,
    /// Assistant returned an error or panicked.
    Failed,
}

/// Event delivered asynchronously to `after_turn` observers.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TurnCompletedEvent {
    /// Room where the turn ran.
    pub room: RoomId,
    /// Triggering user or event message identifier.
    pub prompt_message_id: MessageId,
    /// Committed assistant message identifier when [`TurnOutcome::Replied`].
    pub reply_message_id: Option<MessageId>,
    /// Final turn outcome.
    pub outcome: TurnOutcome,
    /// Bounded preview of the assistant reply when present.
    pub reply_preview: Option<String>,
    /// Number of tool uses observed during the turn.
    pub tool_count: u32,
    /// Timestamp when the turn settled.
    pub completed_at: Timestamp,
}

/// Task lifecycle mutation kind dispatched strictly after database commit.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskLifecycleKind {
    /// New task created.
    Created,
    /// Task metadata changed without changing status.
    Updated,
    /// Task workflow status transitioned.
    StatusChanged,
    /// Full task plan replaced (`plan_set`).
    PlanSet,
    /// Individual task plan step modified or added (`plan_step`).
    PlanStepUpdated,
    /// Task ask posted to the owner.
    Asked,
    /// Owner answered or messaged a task ask.
    Answered,
    /// Task marked done (`task_done`).
    Done,
}

/// Post-commit task lifecycle event dispatched to `on_task_event` hooks.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TaskLifecycleEvent {
    /// Affected task identifier.
    pub task_id: TaskId,
    /// Kind of mutation that committed.
    pub kind: TaskLifecycleKind,
    /// Current task status, if loaded.
    pub status: Option<Status>,
    /// Prior task status on status transitions.
    pub previous_status: Option<Status>,
    /// Current task title, if available.
    pub title: Option<String>,
    /// Optional concise summary or note.
    pub summary: Option<String>,
    /// Commit timestamp.
    pub occurred_at: Timestamp,
}

/// Normalized urgency level of an inbound [`SignalEvent`].
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SignalUrgency {
    /// Background informational signal.
    Low,
    /// Routine actionable signal.
    Normal,
    /// Time-sensitive or important signal.
    High,
    /// Immediate attention required.
    Critical,
}

/// Normalized inbound signal dispatched to `on_signal_event` hooks.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SignalEvent {
    /// Signal identifier.
    pub id: String,
    /// Originating producer (e.g., `"wake"`, `"messaging:important"`).
    pub source: String,
    /// Producer-defined signal kind.
    pub kind: String,
    /// Target room when scoped to a room.
    pub room: Option<RoomId>,
    /// External actor or sender label, if known.
    pub actor: Option<String>,
    /// Ingestion timestamp.
    pub timestamp: Timestamp,
    /// Normalized urgency.
    pub urgency: SignalUrgency,
    /// Human-readable summary of the signal.
    pub summary: String,
    /// Structured producer metadata.
    pub payload: Value,
}

/// Concurrent pre-turn context hook (`before_turn_context`).
pub trait BeforeTurnContextHook: Send + Sync + fmt::Debug + 'static {
    /// Computes bounded `ContextFrame` entries for an upcoming turn.
    fn before_turn_context<'a>(
        &'a self,
        input: &'a TurnContextInput,
    ) -> BoxFuture<'a, Result<Vec<ContextFrame>, PluginError>>;
}

/// Asynchronous post-turn observer hook (`after_turn`).
pub trait AfterTurnHook: Send + Sync + fmt::Debug + 'static {
    /// Observes a completed turn off the critical reply path.
    fn after_turn<'a>(
        &'a self,
        event: &'a TurnCompletedEvent,
    ) -> BoxFuture<'a, Result<(), PluginError>>;
}

/// Post-commit task lifecycle observer hook (`on_task_event`).
pub trait OnTaskEventHook: Send + Sync + fmt::Debug + 'static {
    /// Reacts to a committed task change (never invoked inside a write transaction).
    fn on_task_event<'a>(
        &'a self,
        event: &'a TaskLifecycleEvent,
    ) -> BoxFuture<'a, Result<(), PluginError>>;
}

/// Post-ingest inbound signal observer hook (`on_signal_event`).
pub trait OnSignalEventHook: Send + Sync + fmt::Debug + 'static {
    /// Reacts to an inbound signal event.
    fn on_signal_event<'a>(
        &'a self,
        event: &'a SignalEvent,
    ) -> BoxFuture<'a, Result<(), PluginError>>;
}

/// Collected hook registrations validated against one plugin's manifest.
#[derive(Debug, Default)]
pub struct HookRegistrations {
    /// Registered `before_turn_context` handlers.
    pub before_turn_context: Vec<Arc<dyn BeforeTurnContextHook>>,
    /// Registered `after_turn` handlers.
    pub after_turn: Vec<Arc<dyn AfterTurnHook>>,
    /// Registered `on_task_event` handlers.
    pub on_task_event: Vec<Arc<dyn OnTaskEventHook>>,
    /// Registered `on_signal_event` handlers.
    pub on_signal_event: Vec<Arc<dyn OnSignalEventHook>>,
}

/// Capability- and manifest-checked registrar passed to [`crate::plugin::EmberhutPlugin::register_hooks`].
#[derive(Debug)]
pub struct HookRegistrar<'a> {
    manifest: &'a PluginManifest,
    registrations: HookRegistrations,
}

impl<'a> HookRegistrar<'a> {
    /// Creates a registrar bounded by `manifest`.
    #[must_use]
    pub fn new(manifest: &'a PluginManifest) -> Self {
        Self {
            manifest,
            registrations: HookRegistrations::default(),
        }
    }

    fn require(&self, hook: HookKind, capability: Capability) -> Result<(), PluginError> {
        if !self.manifest.has_hook(hook) {
            return Err(PluginError::HookNotDeclared {
                plugin_id: self.manifest.id.to_string(),
                hook,
            });
        }
        if !self.manifest.has_capability(capability) {
            return Err(PluginError::CapabilityDenied {
                plugin_id: self.manifest.id.to_string(),
                capability,
            });
        }
        Ok(())
    }

    /// Registers a `before_turn_context` hook (requires [`HookKind::BeforeTurnContext`] and
    /// [`Capability::InjectTurnContext`]).
    ///
    /// # Errors
    ///
    /// [`PluginError::HookNotDeclared`] or [`PluginError::CapabilityDenied`].
    pub fn on_before_turn_context(
        &mut self,
        hook: Arc<dyn BeforeTurnContextHook>,
    ) -> Result<(), PluginError> {
        self.require(HookKind::BeforeTurnContext, Capability::InjectTurnContext)?;
        self.registrations.before_turn_context.push(hook);
        Ok(())
    }

    /// Registers an `after_turn` hook (requires [`HookKind::AfterTurn`] and
    /// [`Capability::ObserveTurns`]).
    ///
    /// # Errors
    ///
    /// [`PluginError::HookNotDeclared`] or [`PluginError::CapabilityDenied`].
    pub fn on_after_turn(&mut self, hook: Arc<dyn AfterTurnHook>) -> Result<(), PluginError> {
        self.require(HookKind::AfterTurn, Capability::ObserveTurns)?;
        self.registrations.after_turn.push(hook);
        Ok(())
    }

    /// Registers an `on_task_event` hook (requires [`HookKind::OnTaskEvent`] and
    /// [`Capability::ReadTasks`]).
    ///
    /// # Errors
    ///
    /// [`PluginError::HookNotDeclared`] or [`PluginError::CapabilityDenied`].
    pub fn on_task_event(&mut self, hook: Arc<dyn OnTaskEventHook>) -> Result<(), PluginError> {
        self.require(HookKind::OnTaskEvent, Capability::ReadTasks)?;
        self.registrations.on_task_event.push(hook);
        Ok(())
    }

    /// Registers an `on_signal_event` hook (requires [`HookKind::OnSignalEvent`] and
    /// [`Capability::ReadSignals`]).
    ///
    /// # Errors
    ///
    /// [`PluginError::HookNotDeclared`] or [`PluginError::CapabilityDenied`].
    pub fn on_signal_event(&mut self, hook: Arc<dyn OnSignalEventHook>) -> Result<(), PluginError> {
        self.require(HookKind::OnSignalEvent, Capability::ReadSignals)?;
        self.registrations.on_signal_event.push(hook);
        Ok(())
    }

    /// Consumes the registrar and returns validated hook registrations.
    #[must_use]
    pub fn into_registrations(self) -> HookRegistrations {
        self.registrations
    }
}
