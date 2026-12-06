//! Typed DTOs for `/api/plugins/parties/*` `OpenAPI` routes and MCP tools (`ADR 0042` Phase 2c).

use garde::Validate;
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

/// Persisted configuration and default caps for `PartiesPlugin`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PartiesConfigView {
    /// Whether `before_turn_context` injects a compact notice of currently running parties.
    pub turn_context_enabled: bool,
    /// Default turn cap (`1..=100`) advertised for newly created parties.
    pub default_max_turns: u32,
    /// Default token cap (`5_000..=2_000_000`) advertised for newly created parties.
    pub default_max_tokens: u64,
    /// Default model identifier advertised for new personas.
    pub default_model: String,
}

/// Partial update request for `POST /api/plugins/parties/config`.
#[derive(Clone, Debug, Default, Deserialize, ToSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct PartiesConfigUpdateRequest {
    /// Enable or disable `before_turn_context` injection of active running parties.
    #[garde(skip)]
    pub turn_context_enabled: Option<bool>,
    /// Default turn cap (`1..=100`).
    #[garde(range(min = 1, max = 100))]
    pub default_max_turns: Option<u32>,
    /// Default token cap (`5_000..=2_000_000`).
    #[garde(range(min = 5_000, max = 2_000_000))]
    pub default_max_tokens: Option<u64>,
    /// Default model identifier (`claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`).
    #[garde(length(min = 1, max = 100))]
    pub default_model: Option<String>,
}

/// Custom saved persona preset stored in `plugin_parties_presets`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PartyPresetView {
    /// Unique preset identifier.
    pub preset_id: String,
    /// Persona display name.
    pub name: String,
    /// Persona role prompt.
    pub role: String,
    /// Preferred model identifier.
    pub model: String,
    /// Optional color tag.
    pub color: String,
    /// Creation timestamp in Unix seconds.
    pub created_at: i64,
    /// Last update timestamp in Unix seconds.
    pub updated_at: i64,
}

/// Mutation request for `POST /api/plugins/parties/presets`.
#[derive(Clone, Debug, Deserialize, ToSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct PartyPresetActionRequest {
    /// Mutation action: `upsert` or `delete`.
    #[garde(length(min = 1, max = 32))]
    pub action: String,
    /// Preset identifier (required for `delete`; generated when omitted for `upsert`).
    #[garde(length(min = 1, max = 128))]
    pub preset_id: Option<String>,
    /// Persona display name (required for `upsert`).
    #[garde(length(min = 1, max = 80))]
    pub name: Option<String>,
    /// Persona role description (required for `upsert`).
    #[garde(length(min = 1, max = 2000))]
    pub role: Option<String>,
    /// Optional model identifier (defaults to plugin default model).
    #[garde(length(min = 1, max = 100))]
    pub model: Option<String>,
    /// Optional color tag.
    #[garde(length(max = 32))]
    pub color: Option<String>,
}

/// Compact snapshot of one party returned inside `GET /api/plugins/parties/summary`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PartySnapshotItem {
    /// Numeric party identifier.
    pub id: i64,
    /// Party title.
    pub title: String,
    /// Status string (`running`, `paused`, `done`, `stopped`).
    pub status: String,
    /// Persona turns taken so far.
    pub turns: u32,
    /// Turn cap.
    pub max_turns: u32,
    /// Total tokens spent so far.
    pub tokens: u64,
    /// Estimated cost in USD (rounded to 4 decimals).
    pub cost: f64,
    /// Number of cast personas.
    pub persona_count: usize,
}

/// Aggregate counters across stored parties.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PartiesCountsView {
    /// Total stored parties.
    pub total: usize,
    /// Currently running parties.
    pub running: usize,
    /// Paused parties.
    pub paused: usize,
    /// Completed (`done`) parties.
    pub done: usize,
    /// Stopped parties.
    pub stopped: usize,
    /// Total tokens consumed across stored parties.
    pub total_tokens: u64,
    /// Total USD cost across stored parties.
    pub total_cost: f64,
}

/// Persisted party lifecycle activity row stored in `plugin_parties_activity`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PartyActivityView {
    /// Unique activity row identifier.
    pub activity_id: String,
    /// Target party identifier.
    pub party_id: i64,
    /// Lifecycle kind (`created`, `paused`, `resumed`, `stopped`, `done`, `deleted`).
    pub kind: String,
    /// Party title at the time of the event.
    pub title: String,
    /// Concise detail summary.
    pub detail: String,
    /// Timestamp in Unix seconds.
    pub created_at: i64,
}

/// Query parameters for `GET /api/plugins/parties/activity`.
#[derive(Clone, Debug, Default, Deserialize, IntoParams, ToSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct PartiesActivityQuery {
    /// Maximum activity entries to return (`1..=100`, defaults to `25`).
    #[garde(range(min = 1, max = 100))]
    pub limit: Option<usize>,
}

/// Response returned by `GET /api/plugins/parties/activity`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PartiesActivityResponse {
    /// Persisted party activity rows, newest first.
    pub activity: Vec<PartyActivityView>,
}

/// Response returned by `GET /api/plugins/parties/summary`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PartiesSummaryResponse {
    /// Canonical plugin identifier (`"parties"`).
    pub plugin_id: String,
    /// Current Parties plugin configuration.
    pub config: PartiesConfigView,
    /// Aggregate counts and cost across parties.
    pub counts: PartiesCountsView,
    /// Number of custom saved persona presets.
    pub presets_count: usize,
    /// Number of recorded activity log entries.
    pub activity_count: usize,
    /// Total `ContextFrame` items served via `before_turn_context` in this process.
    pub context_frames_served: u64,
    /// Total turns observed via `after_turn` in this process.
    pub turns_observed: u64,
    /// Currently active (running) parties.
    pub active_parties: Vec<PartySnapshotItem>,
    /// Recent parties (up to 10, newest changed first).
    pub recent_parties: Vec<PartySnapshotItem>,
    /// Custom saved persona presets.
    pub custom_presets: Vec<PartyPresetView>,
    /// Recent party lifecycle events, newest first.
    pub recent_activity: Vec<PartyActivityView>,
}
