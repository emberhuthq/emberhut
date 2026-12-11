//! Typed DTOs for `/api/plugins/memory/*` `OpenAPI` routes and MCP tools (`ADR 0042` Phase 2b).

use garde::Validate;
use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

/// Persisted configuration switches and context budget for `MemoryPlugin`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[expect(
    clippy::struct_excessive_bools,
    reason = "independent memory plugin feature switches exposed via OpenAPI config DTO"
)]
pub struct MemoryConfigView {
    /// Whether `before_turn_context` injects matched memory cues and confirmed facts.
    pub turn_context_enabled: bool,
    /// Whether `after_turn` records turn learning and correction-like observations.
    pub after_turn_learning_enabled: bool,
    /// Whether `on_signal_event` tracks high-urgency and memory-related inbound signals.
    pub signal_observation_enabled: bool,
    /// Whether `before_turn_context` auto-matches eligible confirmed facts against turn prompts.
    pub auto_match_facts: bool,
    /// Whether `before_turn_context` recalls past conversations from other rooms, sessions,
    /// tasks and notes that match the turn (absent in older settings: on).
    #[serde(default = "default_on")]
    pub auto_match_episodes: bool,
    /// Maximum token ceiling (`64..=1200`) reserved for memory turn-context frames.
    pub context_token_budget: u32,
}

const fn default_on() -> bool {
    true
}

/// Partial update request for `POST /api/plugins/memory/config`.
#[derive(Clone, Debug, Default, Deserialize, ToSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct MemoryConfigUpdateRequest {
    /// Enable or disable memory `before_turn_context` injection.
    #[garde(skip)]
    pub turn_context_enabled: Option<bool>,
    /// Enable or disable `after_turn` observation and hot-cache refresh.
    #[garde(skip)]
    pub after_turn_learning_enabled: Option<bool>,
    /// Enable or disable `on_signal_event` memory signal tracking.
    #[garde(skip)]
    pub signal_observation_enabled: Option<bool>,
    /// Enable or disable automatic prompt-to-fact matching in `before_turn_context`.
    #[garde(skip)]
    pub auto_match_facts: Option<bool>,
    /// Enable or disable recalling matching past conversations in `before_turn_context`.
    #[garde(skip)]
    pub auto_match_episodes: Option<bool>,
    /// Prompt token ceiling (`64..=1200`) for memory `before_turn_context` frames.
    #[garde(range(min = 64, max = 1200))]
    pub context_token_budget: Option<u32>,
}

/// Summary counters for context-folder facts and ADR 0034 trust flags.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MemoryFactsStatsView {
    /// Total facts stored in the context folder.
    pub total: usize,
    /// Facts confirmed (not pending).
    pub confirmed: usize,
    /// Facts awaiting owner confirmation.
    pub pending: usize,
    /// Facts pinned into the prompt profile.
    pub pinned: usize,
    /// Facts explicitly hidden from the prompt profile.
    pub hidden: usize,
    /// Sensitive (`health` or `money`) facts.
    pub sensitive: usize,
    /// Recorded ADR 0034 forget tombstones.
    pub tombstones: usize,
}

/// Summary counters for standing rules, trial rules, and correction candidates.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MemoryLearningStatsView {
    /// Owner-approved standing rules (`lessons`).
    pub lessons: usize,
    /// Active trial rules within the review window.
    pub active_trials: usize,
    /// Corrections logged in the recent review window.
    pub recent_corrections: usize,
    /// Auto-detected correction candidates awaiting triage.
    pub untriaged_candidates: usize,
}

/// Summary counters for the hybrid recall index.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MemoryRecallStatsView {
    /// Total indexed document pieces in `docs`.
    pub indexed_docs: u64,
    /// Number of indexed pieces with embedding vectors.
    pub embedded_docs: usize,
    /// Whether an embedding model is configured.
    pub has_embedder: bool,
    /// Recorded embedding model identifier and dimension, if known.
    pub embed_model: Option<String>,
}

/// Compact profile synthesis telemetry included in `/summary`.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MemoryProfilePreviewView {
    /// ISO local calendar date (`YYYY-MM-DD`) used for fact validity checks.
    pub day: String,
    /// Estimated token size (`chars / 4`) of the rendered profile body.
    pub estimated_tokens: usize,
    /// Number of facts eligible for profile inclusion today.
    pub eligible_facts: usize,
    /// Rendered markdown body (without front matter) ready for prompt inclusion.
    pub markdown: String,
}

/// Pinned or curated memory cue stored in `plugin_memory_cues`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MemoryCueView {
    /// Unique cue identifier.
    pub cue_id: String,
    /// Short human-readable cue title.
    pub title: String,
    /// Concise cue content injected when `include_in_context` is true.
    pub content: String,
    /// Optional linked fact id (purged automatically when that fact is forgotten).
    pub fact_id: Option<String>,
    /// Optional room scope (`None` applies to all rooms).
    pub room_id: Option<i64>,
    /// Relative packing priority (`1..=100`).
    pub priority: i32,
    /// Whether this cue is active in `before_turn_context`.
    pub include_in_context: bool,
    /// Provenance source (`manual`, `tool`, `hook`, etc.).
    pub source: String,
    /// Creation timestamp in Unix seconds.
    pub created_at: i64,
    /// Last update timestamp in Unix seconds.
    pub updated_at: i64,
}

/// Mutation request for `POST /api/plugins/memory/cues`.
#[derive(Clone, Debug, Deserialize, ToSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct MemoryCueActionRequest {
    /// Mutation action: `upsert` or `delete`.
    #[garde(length(min = 1, max = 32))]
    pub action: String,
    /// Optional cue id (required for `delete`; generated when omitted for `upsert`).
    #[garde(length(min = 1, max = 128))]
    pub cue_id: Option<String>,
    /// Cue title (required for `upsert`).
    #[garde(length(min = 1, max = 200))]
    pub title: Option<String>,
    /// Cue body text (required for `upsert`).
    #[garde(length(min = 1, max = 4000))]
    pub content: Option<String>,
    /// Optional linked fact id (`category/slug`).
    #[garde(length(min = 1, max = 200))]
    pub fact_id: Option<String>,
    /// Optional room restriction (`None` means workspace-wide).
    #[garde(range(min = 1))]
    pub room_id: Option<i64>,
    /// Optional priority (`1..=100`, defaults to `80`).
    #[garde(range(min = 1, max = 100))]
    pub priority: Option<i32>,
    /// Whether the cue participates in `before_turn_context` (defaults to `true`).
    #[garde(skip)]
    pub include_in_context: Option<bool>,
}

/// Recorded hook observation persisted in `plugin_memory_observations`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MemoryObservationView {
    /// Unique observation identifier.
    pub observation_id: String,
    /// Observation category (`turn_observed`, `turn_learning`, `task_event`, `signal_event`).
    pub kind: String,
    /// Related room id, when applicable.
    pub room_id: Option<i64>,
    /// Related task id, when applicable.
    pub task_id: Option<i64>,
    /// Concise observation summary.
    pub summary: String,
    /// Timestamp in Unix seconds.
    pub created_at: i64,
}

/// Query parameters for `GET /api/plugins/memory/observations`.
#[derive(Clone, Debug, Default, Deserialize, IntoParams, ToSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct MemoryObservationsQuery {
    /// Optional observation kind filter (`turn_observed`, `turn_learning`, `task_event`, `signal_event`).
    #[garde(length(min = 1, max = 64))]
    pub kind: Option<String>,
    /// Maximum number of observations to return (`1..=100`, defaults to `25`).
    #[garde(range(min = 1, max = 100))]
    pub limit: Option<usize>,
}

/// Response returned by `GET /api/plugins/memory/observations`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MemoryObservationsResponse {
    /// Persisted observations, newest first.
    pub observations: Vec<MemoryObservationView>,
}

/// Workspace-wide response returned by `GET /api/plugins/memory/summary`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MemorySummaryResponse {
    /// Canonical plugin identifier (`"memory"`).
    pub plugin_id: String,
    /// Current Memory plugin configuration.
    pub config: MemoryConfigView,
    /// Context-folder facts breakdown.
    pub facts: MemoryFactsStatsView,
    /// Learning rules and correction counts.
    pub learning: MemoryLearningStatsView,
    /// Recall index statistics.
    pub recall: MemoryRecallStatsView,
    /// Synthesized prompt profile preview.
    pub profile: MemoryProfilePreviewView,
    /// Total curated memory cues stored.
    pub cues_count: usize,
    /// Total recorded observations stored.
    pub observations_count: usize,
    /// Total `ContextFrame` items served via `before_turn_context` in this process.
    pub context_frames_served: u64,
    /// Total completed turns observed via `after_turn` in this process.
    pub turns_observed: u64,
    /// Total task lifecycle events observed via `on_task_event` in this process.
    pub task_events_observed: u64,
    /// Total inbound signals observed via `on_signal_event` in this process.
    pub signal_events_observed: u64,
    /// Total recall searches observed in this process.
    pub searches_observed: u64,
    /// Total past-conversation snippets recalled into turns in this process.
    #[serde(default)]
    pub episodes_pushed: u64,
    /// Curated cues, highest priority first.
    pub active_cues: Vec<MemoryCueView>,
    /// Recent observations, newest first.
    pub recent_observations: Vec<MemoryObservationView>,
}

/// Query parameters for `GET /api/plugins/memory/profile`.
#[derive(Clone, Debug, Default, Deserialize, IntoParams, ToSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct MemoryProfileQuery {
    /// Optional project name to compute the project-specific profile slice.
    #[garde(length(min = 1, max = 200))]
    pub project: Option<String>,
    /// Whether to persist a profile snapshot in `plugin_memory_profile_snapshots`.
    #[garde(skip)]
    pub persist_snapshot: Option<bool>,
}

/// Response returned by `GET /api/plugins/memory/profile`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MemoryProfileResponse {
    /// ISO local date (`YYYY-MM-DD`).
    pub day: String,
    /// Estimated token cost (`chars / 4`) of `profile_markdown`.
    pub estimated_tokens: usize,
    /// Number of eligible facts included or considered today.
    pub eligible_facts: usize,
    /// Rendered owner profile markdown body.
    pub profile_markdown: String,
    /// Rendered project-scoped slice, if `project` was supplied and matched facts.
    pub project_slice: String,
    /// Full prompt section string formatted as `ProfileService::for_prompt`.
    pub prompt_section: String,
    /// Snapshot identifier when `persistSnapshot=true` saved a row.
    pub snapshot_id: Option<String>,
}

/// Request body for `POST /api/plugins/memory/search`.
#[derive(Clone, Debug, Deserialize, ToSchema, Validate)]
#[serde(rename_all = "camelCase")]
pub struct MemoryRecallSearchRequest {
    /// Natural-language or keyword search query.
    #[garde(length(min = 1, max = 500))]
    pub query: String,
    /// Maximum hits (`1..=30`, defaults to `8`).
    #[garde(range(min = 1, max = 30))]
    pub limit: Option<usize>,
    /// Optional source filter (`fact`, `note`, `chat`, `task`, `voice`, `session`, `summary`).
    #[garde(length(min = 1, max = 32))]
    pub source: Option<String>,
    /// Optional inclusive lower date/timestamp bound (`YYYY-MM-DD` or RFC 3339).
    #[garde(length(min = 1, max = 64))]
    pub since: Option<String>,
    /// Optional inclusive upper date/timestamp bound (`YYYY-MM-DD` or RFC 3339).
    #[garde(length(min = 1, max = 64))]
    pub until: Option<String>,
    /// Whether to exclude owner quick notes from results.
    #[garde(skip)]
    pub without_notes: Option<bool>,
    /// Only the chat said in this room (its id).
    #[garde(range(min = 1))]
    pub room_id: Option<i64>,
}

/// Single ranked hit returned by `POST /api/plugins/memory/search`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MemoryRecallHitView {
    /// Indexed document piece id.
    pub id: i64,
    /// Source kind (`fact`, `note`, `chat`, `task`, `voice`, `session`, `summary`).
    pub source: String,
    /// Source-local reference string.
    pub reference: String,
    /// Hit title.
    pub title: String,
    /// Hit text snippet.
    pub text: String,
    /// Source location pointer (`chat #12`, `fact people/ada`, etc.).
    pub place: String,
    /// ADR 0034 trust classification (`owner`, `assistant`, `fact`, `unconfirmed`, `third-party`, `record`).
    pub trust: String,
    /// ISO 8601 timestamp, if present.
    pub at: Option<String>,
}

/// Response returned by `POST /api/plugins/memory/search`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct MemoryRecallSearchResponse {
    /// Executed search query.
    pub query: String,
    /// Whether semantic vector search ran alongside keyword BM25.
    pub meaning: bool,
    /// Total indexed pieces searched.
    pub indexed: u64,
    /// Indexed pieces carrying vectors.
    pub embedded: usize,
    /// End-to-end search latency in milliseconds.
    pub latency_ms: u64,
    /// Ranked, deduplicated recall hits.
    pub hits: Vec<MemoryRecallHitView>,
}
