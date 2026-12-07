//! Stateful service coordinating `bunyan_focus::FocusEngine`, scoped SQLite persistence,
//! capability-gated kernel readers, and `KernelEventPublisher`.

use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use bunyan_focus::{
    CandidateId, CandidateSignal, CandidateSignalExtractor, EdgeKind, FocusEdge, FocusEngine,
    FocusError, FocusFrame, FocusStatus, FocusStep, FrameId, LexicalTurnScorer, NodeRef,
    RouteDecision, RouteReceipt, ScopeId, StepId, StepStatus, Timestamp as FocusTimestamp,
    TurnRecord, TurnScorer as _, estimate_tokens,
};
use emberhut_core::RoomId;
use emberhut_core::task::Status as CoreTaskStatus;
use emberhut_plugin_sdk::{
    ContextFrame, PluginContext, PluginError, PluginHealth, SignalEvent, TaskLifecycleEvent,
    TaskLifecycleKind, TaskSummary, TurnCompletedEvent, TurnContextInput, TurnOutcome,
};
use jiff::Timestamp as JiffTimestamp;
use serde_json::{Value, json};

use crate::FOCUS_PLUGIN_ID;
use crate::dto::{
    FocusCandidateView, FocusEdgeCreateRequest, FocusEdgeView, FocusFrameActionRequest,
    FocusFrameView, FocusRoomStateResponse, FocusScopeSummary, FocusSignalView,
    FocusStackEntryView, FocusStepMutationRequest, FocusStepView, FocusSummaryResponse,
    FocusTaskFrontier,
};
use crate::store::FocusPersistence;
use crate::store::room_scope;

/// Maximum tokens reserved by Focus context frames unless overridden below by turn budget.
const DEFAULT_MAX_CONTEXT_TOKENS: usize = 600;

/// Minimum remaining token budget required before emitting a Focus `ContextFrame`.
const MIN_CONTEXT_BUDGET: usize = 24;

/// Maximum recent signals returned inside room state responses.
const RECENT_SIGNALS_LIMIT: i64 = 12;

/// Minimum substantive (non-stopword, non-filler) tokens before a turn can seed or promote a Focus frame.
const MIN_SUBSTANTIVE_TOKENS: usize = 4;

/// Minimum shared substantive keywords required between a reinforcement turn and a candidate before promoting to an active frame.
const MIN_PROMOTION_SHARED_KEYWORDS: usize = 2;

/// Maximum characters allowed for synthesized candidate titles before trimming cleanly on a word boundary.
const MAX_CANDIDATE_TITLE_CHARS: usize = 64;

const TRIVIAL_ACK_PHRASES: &[&str] = &[
    "yes",
    "yes please",
    "yes perfect",
    "yeah",
    "yep",
    "yup",
    "no",
    "nope",
    "no thanks",
    "ok",
    "okay",
    "k",
    "kk",
    "sure",
    "thanks",
    "thank you",
    "thx",
    "ty",
    "sounds good",
    "looks good",
    "lgtm",
    "got it",
    "makes sense",
    "all good",
    "perfect",
    "awesome",
    "great",
    "cool",
    "nice",
    "done",
    "go ahead",
    "please go ahead",
    "do it",
    "proceed",
    "continue",
    "carry on",
    "right",
    "agreed",
    "fine",
    "alright",
    "of course",
    "no problem",
    "np",
];

const ACK_ONLY_WORDS: &[&str] = &[
    "yes", "yeah", "yep", "yup", "no", "nope", "ok", "okay", "k", "kk", "sure", "thanks", "thank",
    "you", "thx", "ty", "please", "pls", "perfect", "awesome", "great", "cool", "nice", "good",
    "fine", "alright", "right", "agreed", "done", "sounds", "looks", "lgtm", "got", "it", "makes",
    "sense", "all", "go", "ahead", "do", "proceed", "continue", "carry", "on", "of", "course",
    "problem", "np",
];

const STOP_AND_FILLER_WORDS: &[&str] = &[
    "a",
    "about",
    "above",
    "actually",
    "after",
    "again",
    "against",
    "all",
    "almost",
    "already",
    "also",
    "am",
    "an",
    "and",
    "any",
    "anything",
    "are",
    "aren",
    "around",
    "as",
    "at",
    "awesome",
    "basically",
    "be",
    "because",
    "been",
    "before",
    "being",
    "below",
    "between",
    "both",
    "but",
    "by",
    "can",
    "cant",
    "cool",
    "could",
    "did",
    "didn",
    "do",
    "does",
    "doesn",
    "doing",
    "don",
    "done",
    "down",
    "during",
    "each",
    "either",
    "enough",
    "etc",
    "even",
    "ever",
    "every",
    "everything",
    "feel",
    "feels",
    "few",
    "fine",
    "for",
    "from",
    "further",
    "get",
    "gets",
    "go",
    "going",
    "good",
    "got",
    "great",
    "had",
    "has",
    "have",
    "having",
    "he",
    "her",
    "here",
    "hers",
    "herself",
    "hey",
    "hi",
    "him",
    "himself",
    "his",
    "how",
    "i",
    "if",
    "in",
    "into",
    "is",
    "isn",
    "it",
    "its",
    "itself",
    "just",
    "kind",
    "know",
    "let",
    "lets",
    "like",
    "literally",
    "ll",
    "look",
    "looks",
    "made",
    "make",
    "makes",
    "many",
    "maybe",
    "me",
    "might",
    "more",
    "most",
    "much",
    "must",
    "my",
    "myself",
    "need",
    "needs",
    "nice",
    "no",
    "nope",
    "nor",
    "not",
    "now",
    "of",
    "off",
    "ok",
    "okay",
    "on",
    "once",
    "only",
    "or",
    "other",
    "our",
    "ours",
    "ourselves",
    "out",
    "over",
    "own",
    "perfect",
    "please",
    "pls",
    "re",
    "really",
    "right",
    "same",
    "see",
    "seem",
    "seems",
    "she",
    "should",
    "so",
    "some",
    "something",
    "sort",
    "sounds",
    "stuff",
    "such",
    "sure",
    "take",
    "than",
    "thank",
    "thanks",
    "that",
    "thats",
    "the",
    "their",
    "theirs",
    "them",
    "themselves",
    "then",
    "there",
    "these",
    "they",
    "thing",
    "things",
    "think",
    "this",
    "those",
    "through",
    "thx",
    "to",
    "too",
    "ty",
    "under",
    "until",
    "up",
    "us",
    "ve",
    "very",
    "want",
    "wants",
    "was",
    "we",
    "well",
    "were",
    "what",
    "when",
    "where",
    "which",
    "while",
    "who",
    "whom",
    "why",
    "will",
    "with",
    "would",
    "yeah",
    "yep",
    "yes",
    "you",
    "your",
    "yours",
    "yourself",
    "yup",
    "alright",
];

const SHORT_DOMAIN_TOKENS: &[&str] = &[
    "api", "ci", "cd", "db", "pr", "sql", "ui", "ux", "q1", "q2", "q3", "q4", "v1", "v2", "v3",
];

fn normalize_phrase_words(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric() && c != '\'' && c != '-')
        .filter_map(|raw| {
            let trimmed = raw.trim_matches(|c: char| !c.is_alphanumeric());
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_ascii_lowercase())
            }
        })
        .collect()
}

fn is_trivial_acknowledgement(text: &str) -> bool {
    let words = normalize_phrase_words(text);
    if words.is_empty() {
        return true;
    }
    let joined = words.join(" ");
    if TRIVIAL_ACK_PHRASES.contains(&joined.as_str()) {
        return true;
    }
    words.len() <= 5 && words.iter().all(|w| ACK_ONLY_WORDS.contains(&w.as_str()))
}

fn is_substantive_token(token: &str) -> bool {
    if token.is_empty() || token.chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    if STOP_AND_FILLER_WORDS.contains(&token) {
        return false;
    }
    token.len() >= 3 || SHORT_DOMAIN_TOKENS.contains(&token)
}

fn extract_substantive_tokens(text: &str) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut ordered = Vec::new();
    for raw in text.split(|c: char| !c.is_alphanumeric() && c != '-' && c != '_') {
        let token = raw
            .trim_matches(|c: char| !c.is_alphanumeric())
            .to_ascii_lowercase();
        if is_substantive_token(&token) && seen.insert(token.clone()) {
            ordered.push(token);
        }
    }
    ordered
}

fn normalize_stem(tok: &str) -> &str {
    if tok.len() > 4 && tok.ends_with('s') {
        &tok[..tok.len() - 1]
    } else {
        tok
    }
}

fn strip_leading_discourse_fillers(segment: &str) -> &str {
    const LEADING_PREFIXES: &[&str] = &[
        "by the way",
        "on another note",
        "on a side note",
        "side note",
        "switching to",
        "quick question",
        "btw",
        "okay",
        "ok",
        "alright",
        "also",
        "please",
        "hey",
        "so",
        "well",
        "wait",
        "actually",
    ];
    let mut current = segment.trim();
    loop {
        let lower = current.to_ascii_lowercase();
        let mut advanced = false;
        for prefix in LEADING_PREFIXES {
            if let Some(after) = lower.strip_prefix(prefix)
                && (after.is_empty() || after.starts_with([' ', ',', ':', ';', '-', '—']))
            {
                let rest = &current[prefix.len()..];
                current = rest.trim_start_matches([' ', ',', ':', ';', '-', '—']);
                advanced = true;
                break;
            }
        }
        if !advanced {
            break;
        }
    }
    current.trim()
}

fn synthesize_clean_title(text: &str, substantive: &[String]) -> String {
    let clause = text
        .split(['\n', '.', '!', '?', ';'])
        .map(strip_leading_discourse_fillers)
        .find(|seg| extract_substantive_tokens(seg).len() >= 2)
        .or_else(|| {
            let trimmed = strip_leading_discourse_fillers(text);
            (!trimmed.is_empty()).then_some(trimmed)
        })
        .unwrap_or_default();

    let mut words: Vec<&str> = clause.split_whitespace().collect();
    while words.len() > 1 {
        let last_norm = words.last().map_or_default(|w| {
            w.trim_matches(|c: char| !c.is_alphanumeric())
                .to_ascii_lowercase()
        });
        if matches!(
            last_norm.as_str(),
            "a" | "an"
                | "the"
                | "and"
                | "or"
                | "for"
                | "with"
                | "to"
                | "of"
                | "in"
                | "on"
                | "nice"
                | "good"
                | "please"
                | "okay"
        ) {
            words.pop();
        } else {
            break;
        }
    }

    let candidate_phrase = if words.len() >= 2 && words.len() <= 10 {
        words.join(" ")
    } else if words.len() > 10 {
        let mut chosen = Vec::new();
        for w in words {
            if chosen.len() >= 8 {
                let norm = w
                    .trim_matches(|c: char| !c.is_alphanumeric())
                    .to_ascii_lowercase();
                if STOP_AND_FILLER_WORDS.contains(&norm.as_str()) {
                    break;
                }
            }
            chosen.push(w);
            if chosen.len() >= 10 {
                break;
            }
        }
        chosen.join(" ")
    } else {
        substantive
            .iter()
            .take(5)
            .cloned()
            .collect::<Vec<_>>()
            .join(" ")
    };

    let cleaned = candidate_phrase
        .trim()
        .trim_end_matches([',', ':', ';', '-', '—', '.']);
    if cleaned.is_empty() {
        return substantive
            .iter()
            .take(4)
            .cloned()
            .collect::<Vec<_>>()
            .join(" ");
    }

    let clipped = if cleaned.len() > MAX_CANDIDATE_TITLE_CHARS {
        let boundary = cleaned
            .char_indices()
            .take_while(|(idx, _)| *idx <= MAX_CANDIDATE_TITLE_CHARS)
            .filter_map(|(idx, ch)| ch.is_whitespace().then_some(idx))
            .last()
            .unwrap_or(MAX_CANDIDATE_TITLE_CHARS);
        cleaned[..boundary].trim_end()
    } else {
        cleaned
    };

    let mut chars = clipped.chars();
    match chars.next() {
        Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
        None => String::new(),
    }
}

struct SubstantiveCandidateExtractor;

impl CandidateSignalExtractor for SubstantiveCandidateExtractor {
    fn extract(&self, turn: &TurnRecord) -> CandidateSignal {
        if is_trivial_acknowledgement(&turn.text) {
            return CandidateSignal {
                suggested_title: String::new(),
                keywords: BTreeSet::new(),
                explicit_switch_cue: false,
                explicit_return_cue: false,
                content_token_count: 0,
            };
        }

        let mut substantive = extract_substantive_tokens(&turn.text);
        for tag in &turn.tags {
            for tok in extract_substantive_tokens(tag) {
                if !substantive.contains(&tok) {
                    substantive.push(tok);
                }
            }
        }

        let lower = turn.text.to_ascii_lowercase();
        let explicit_return_cue = ["back to", "returning to", "resuming"]
            .iter()
            .any(|cue| lower.contains(cue));

        if substantive.len() < MIN_SUBSTANTIVE_TOKENS {
            return CandidateSignal {
                suggested_title: String::new(),
                keywords: BTreeSet::new(),
                explicit_switch_cue: false,
                explicit_return_cue,
                content_token_count: 0,
            };
        }

        let explicit_switch_cue = [
            "by the way",
            "switching to",
            "separate topic",
            "new topic",
            "side note",
            "unrelated",
            "off-topic",
        ]
        .iter()
        .any(|cue| lower.contains(cue));

        let keywords: BTreeSet<String> = substantive.iter().cloned().collect();
        let suggested_title = synthesize_clean_title(&turn.text, &substantive);

        CandidateSignal {
            suggested_title,
            keywords,
            explicit_switch_cue,
            explicit_return_cue,
            content_token_count: substantive.len(),
        }
    }
}

pub(crate) fn route_turn_with_hygiene(
    engine: &mut FocusEngine,
    turn: TurnRecord,
) -> Result<Option<RouteReceipt>, FocusError> {
    let trimmed = turn.text.trim();
    if trimmed.is_empty() || trimmed.starts_with("Event:") || is_trivial_acknowledgement(trimmed) {
        return Ok(None);
    }

    let substantive = extract_substantive_tokens(trimmed);
    let has_frames = engine.frames().next().is_some();
    if substantive.len() < MIN_SUBSTANTIVE_TOKENS && !has_frames {
        return Ok(None);
    }

    let before = engine.export_snapshot();
    let prior_candidates: Vec<(CandidateId, BTreeSet<String>)> = engine
        .candidates()
        .map(|c| (c.id.clone(), c.keywords.clone()))
        .collect();
    let turn_stems: BTreeSet<&str> = substantive.iter().map(|t| normalize_stem(t)).collect();

    let receipt = engine.route_turn_with(
        turn,
        &LexicalTurnScorer::new(),
        &SubstantiveCandidateExtractor,
    )?;

    match &receipt.decision {
        RouteDecision::CreateCandidate {
            candidate_id,
            promoted_frame_id,
            ..
        } => {
            if substantive.len() < MIN_SUBSTANTIVE_TOKENS {
                *engine = FocusEngine::from_snapshot(before)?;
                return Ok(None);
            }
            if promoted_frame_id.is_some() {
                let coherent = prior_candidates
                    .iter()
                    .find(|(id, _)| id == candidate_id)
                    .is_some_and(|(_, kws)| {
                        let cand_stems: BTreeSet<&str> =
                            kws.iter().map(|t| normalize_stem(t)).collect();
                        cand_stems.intersection(&turn_stems).count()
                            >= MIN_PROMOTION_SHARED_KEYWORDS
                    });
                if !coherent {
                    *engine = FocusEngine::from_snapshot(before)?;
                    return Ok(None);
                }
            }
        }
        RouteDecision::Attach { .. } | RouteDecision::Abstain { .. } => {}
    }

    Ok(Some(receipt))
}

/// Structured domain/infrastructure error mapped to HTTP status codes or MCP refusals.
#[derive(Debug)]
pub(crate) enum FocusOpError {
    NotFound(String),
    BadRequest(String),
    Internal(PluginError),
}

impl From<PluginError> for FocusOpError {
    fn from(err: PluginError) -> Self {
        Self::Internal(err)
    }
}

impl From<FocusError> for FocusOpError {
    fn from(err: FocusError) -> Self {
        match err {
            FocusError::FrameNotFound(_)
            | FocusError::StepNotFound(_)
            | FocusError::CandidateNotFound(_) => Self::NotFound(err.to_string()),
            FocusError::DuplicateId(_)
            | FocusError::CycleDetected { .. }
            | FocusError::InvalidEdge(_)
            | FocusError::InvalidConfig(_)
            | FocusError::InvalidInput(_) => Self::BadRequest(err.to_string()),
            FocusError::Storage(msg) => Self::Internal(PluginError::Storage(msg)),
        }
    }
}

#[derive(Debug, Default)]
struct FocusStats {
    routed_turns: AtomicU64,
    signals_scored: AtomicU64,
    task_syncs: AtomicU64,
    last_route_decision: Mutex<Option<String>>,
}

#[derive(Debug)]
struct FocusServiceInner {
    ctx: OnceLock<PluginContext>,
    persistence: OnceLock<FocusPersistence>,
    scope_locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    stats: FocusStats,
}

/// Shared, cheaply cloneable Focus plugin coordinator used by hooks, MCP tools, and HTTP routes.
#[derive(Clone, Debug)]
pub(crate) struct FocusService {
    inner: Arc<FocusServiceInner>,
}

impl Default for FocusService {
    fn default() -> Self {
        Self::new()
    }
}

impl FocusService {
    pub(crate) fn new() -> Self {
        Self {
            inner: Arc::new(FocusServiceInner {
                ctx: OnceLock::new(),
                persistence: OnceLock::new(),
                scope_locks: Mutex::new(HashMap::new()),
                stats: FocusStats::default(),
            }),
        }
    }

    /// Binds kernel handles after verifying every declared capability is available.
    pub(crate) fn init(&self, ctx: &PluginContext) -> Result<(), PluginError> {
        let store = ctx.plugin_store()?.clone();
        let _ = ctx.task_reader()?;
        let _ = ctx.room_reader()?;
        let _ = ctx.turn_reader()?;
        let _ = ctx.event_publisher()?;

        drop(self.inner.persistence.set(FocusPersistence::new(store)));
        drop(self.inner.ctx.set(ctx.clone()));
        Ok(())
    }

    pub(crate) fn health(&self) -> PluginHealth {
        if self.inner.ctx.get().is_none() || self.inner.persistence.get().is_none() {
            return PluginHealth::degraded("focus plugin is awaiting kernel initialization");
        }
        let routed = self.inner.stats.routed_turns.load(Ordering::Relaxed);
        let signals = self.inner.stats.signals_scored.load(Ordering::Relaxed);
        let tasks = self.inner.stats.task_syncs.load(Ordering::Relaxed);
        let mut h = PluginHealth::healthy();
        h.message = Some(format!(
            "Focus engine ready (turns={routed}, signals={signals}, tasks={tasks})"
        ));
        h
    }

    fn context(&self) -> Result<&PluginContext, PluginError> {
        self.inner
            .ctx
            .get()
            .ok_or_else(|| PluginError::Internal("focus plugin is not initialized".to_owned()))
    }

    fn persistence(&self) -> Result<&FocusPersistence, PluginError> {
        self.inner
            .persistence
            .get()
            .ok_or_else(|| PluginError::Internal("focus persistence is not initialized".to_owned()))
    }

    fn scope_lock(&self, scope: &ScopeId) -> Arc<tokio::sync::Mutex<()>> {
        let mut guard = self
            .inner
            .scope_locks
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        Arc::clone(
            guard
                .entry(scope.as_str().to_owned())
                .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(()))),
        )
    }

    fn publish_event(&self, topic: &str, payload: Value) {
        if let Ok(ctx) = self.context()
            && let Ok(publisher) = ctx.event_publisher()
            && let Err(err) = publisher.publish(topic, payload)
        {
            tracing::warn!(%err, topic, "focus plugin failed to publish event");
        }
    }

    /// Reads the complete Focus Stack + DAG state for `room`.
    pub(crate) async fn room_state(
        &self,
        room: RoomId,
    ) -> Result<FocusRoomStateResponse, FocusOpError> {
        let persistence = self.persistence()?;
        let scope = room_scope(room);
        let lock = self.scope_lock(&scope);
        let _guard = lock.lock().await;
        let engine = persistence.load_engine(&scope).await?;
        let signals = persistence
            .recent_signals(&scope, RECENT_SIGNALS_LIMIT)
            .await?;
        let now = now_focus_ts();
        build_room_state_view(room.get(), &engine, signals, now)
    }

    /// Aggregates cross-room scopes, task frontiers, and runtime metrics.
    pub(crate) async fn summary(&self) -> Result<FocusSummaryResponse, FocusOpError> {
        let Some(persistence) = self.inner.persistence.get() else {
            return Ok(empty_summary_response());
        };

        let records = persistence.list_all_snapshots().await?;
        let mut scopes = Vec::with_capacity(records.len());
        let mut task_frontiers = Vec::new();
        let mut total_frames = 0_usize;
        let mut active_frames = 0_usize;
        let mut total_candidates = 0_usize;

        for record in records {
            let snap = record.engine.export_snapshot();
            let active = record.engine.active_frame();
            if active.is_some() {
                active_frames += 1;
            }
            total_frames += snap.frames.len();
            total_candidates += snap.candidates.len();
            scopes.push(FocusScopeSummary {
                scope_id: snap.scope.as_str().to_owned(),
                room_id: record.room_id,
                active_frame_id: active.map(|f| f.id.as_str().to_owned()),
                active_frame_title: active.map(|f| f.title.clone()),
                frame_count: snap.frames.len(),
                candidate_count: snap.candidates.len(),
                updated_at: record.updated_at_secs,
            });

            if let Some(room_id) = record.room_id {
                let progress = record.engine.progress_rollup().unwrap_or_default();
                let active_id = active.map(|f| &f.id);
                for frame in record.engine.frames() {
                    if let Some(task_id) = parse_task_id_from_frame(&frame.id) {
                        let p = progress.get(&frame.id);
                        task_frontiers.push(FocusTaskFrontier {
                            task_id,
                            room_id,
                            frame_id: frame.id.as_str().to_owned(),
                            title: frame.title.clone(),
                            status: frame.status.as_str().to_owned(),
                            is_active_on_stack: active_id == Some(&frame.id),
                            progress: p.map_or(0.0, |fp| fp.progress),
                            ready_step_count: p.map_or(0, |fp| fp.ready_step_count),
                            blocked_step_count: p.map_or(0, |fp| fp.blocked_step_count),
                        });
                    }
                }
            }
        }

        let last_route_decision = self
            .inner
            .stats
            .last_route_decision
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();

        Ok(FocusSummaryResponse {
            initialized: true,
            scopes,
            task_frontiers,
            total_frames,
            active_frames,
            total_candidates,
            routed_turns: self.inner.stats.routed_turns.load(Ordering::Relaxed),
            signals_scored: self.inner.stats.signals_scored.load(Ordering::Relaxed),
            task_syncs: self.inner.stats.task_syncs.load(Ordering::Relaxed),
            last_route_decision,
        })
    }

    /// Executes a frame or stack action (`create`, `activate`, `suspend`, `complete`, `archive`,
    /// `pop`, `promote_candidate`, `dismiss_candidate`) and emits `stack_updated`.
    pub(crate) async fn apply_frame_action(
        &self,
        req: FocusFrameActionRequest,
    ) -> Result<FocusRoomStateResponse, FocusOpError> {
        let room_id = req.room_id.unwrap_or(1);
        let room = RoomId::new(room_id);
        let scope = room_scope(room);
        let persistence = self.persistence()?;
        let lock = self.scope_lock(&scope);
        let _guard = lock.lock().await;

        let mut engine = persistence.load_engine(&scope).await?;
        let now = now_focus_ts();
        let (action, audit_summary) = apply_frame_mutation(&mut engine, &scope, req, now)?;

        self.save_and_broadcast(room, &engine, &action, &audit_summary, now)
            .await?;

        let signals = persistence
            .recent_signals(&scope, RECENT_SIGNALS_LIMIT)
            .await?;
        build_room_state_view(room_id, &engine, signals, now)
    }

    /// Adds or updates a `FocusStep` inside a room's Focus DAG and emits `stack_updated`.
    pub(crate) async fn apply_step_mutation(
        &self,
        req: FocusStepMutationRequest,
    ) -> Result<FocusRoomStateResponse, FocusOpError> {
        let room_id = req.room_id.unwrap_or(1);
        let room = RoomId::new(room_id);
        let scope = room_scope(room);
        let persistence = self.persistence()?;
        let lock = self.scope_lock(&scope);
        let _guard = lock.lock().await;

        let mut engine = persistence.load_engine(&scope).await?;
        let now = now_focus_ts();
        let (action, audit_summary) = apply_step_change(&mut engine, &req, now)?;

        self.save_and_broadcast(
            room,
            &engine,
            &format!("step_{action}"),
            &audit_summary,
            now,
        )
        .await?;

        let signals = persistence
            .recent_signals(&scope, RECENT_SIGNALS_LIMIT)
            .await?;
        build_room_state_view(room_id, &engine, signals, now)
    }

    /// Validates and inserts a `Precedence` or `Dominance` edge into the Focus DAG.
    pub(crate) async fn add_edge(
        &self,
        req: FocusEdgeCreateRequest,
    ) -> Result<FocusRoomStateResponse, FocusOpError> {
        let room_id = req.room_id.unwrap_or(1);
        let room = RoomId::new(room_id);
        let scope = room_scope(room);
        let persistence = self.persistence()?;
        let lock = self.scope_lock(&scope);
        let _guard = lock.lock().await;

        let mut engine = persistence.load_engine(&scope).await?;
        let now = now_focus_ts();
        let edge = build_focus_edge(&req)?;
        let summary = format!("Linked {} {} -> {}", edge.kind, edge.from, edge.to);
        engine.add_edge(edge, now)?;

        self.save_and_broadcast(room, &engine, "edge_added", &summary, now)
            .await?;

        let signals = persistence
            .recent_signals(&scope, RECENT_SIGNALS_LIMIT)
            .await?;
        build_room_state_view(room_id, &engine, signals, now)
    }

    /// `before_turn_context`: packs Focus stack & DAG context within budget using `bunyan_focus` MCKP.
    pub(crate) async fn before_turn_context(
        &self,
        input: &TurnContextInput,
    ) -> Result<Vec<ContextFrame>, PluginError> {
        // Automated wake event batches expect their prompt to start with "Event:" for clean
        // batch framing; avoid prepending conversational Focus blocks onto wake-event turns.
        if input.prompt_preview.trim_start().starts_with("Event:") {
            return Ok(Vec::new());
        }

        let persistence = self.persistence()?;
        let scope = room_scope(input.room);
        let lock = self.scope_lock(&scope);
        let _guard = lock.lock().await;
        let engine = persistence.load_engine(&scope).await?;

        if engine.frames().next().is_none() {
            return Ok(Vec::new());
        }

        let configured_budget = persistence
            .default_token_budget()
            .await
            .unwrap_or(DEFAULT_MAX_CONTEXT_TOKENS);
        let caller_budget =
            usize::try_from(input.remaining_token_budget).unwrap_or(configured_budget);
        let budget = caller_budget.min(configured_budget);
        if budget < MIN_CONTEXT_BUDGET {
            return Ok(Vec::new());
        }

        let content = render_turn_context(&engine, budget, now_focus_ts())?;
        if content.trim().is_empty() {
            return Ok(Vec::new());
        }

        let estimated = u32::try_from(estimate_tokens(&content).max(1))
            .unwrap_or(u32::MAX)
            .min(input.remaining_token_budget);
        if estimated == 0 {
            return Ok(Vec::new());
        }

        Ok(vec![ContextFrame {
            id: format!("focus-room-{}", input.room.get()),
            source_plugin: Cow::Borrowed(FOCUS_PLUGIN_ID),
            priority: 200,
            estimated_tokens: estimated,
            content,
            ttl_turns: 1,
        }])
    }

    /// `after_turn`: evaluates Sticky-CRP 3-way routing, persists updated snapshot, and emits
    /// `PluginEvent` (`stack_updated` | `candidate_created` | `abstained`) onto `KernelEventBus`.
    pub(crate) async fn after_turn(&self, event: &TurnCompletedEvent) -> Result<(), PluginError> {
        if matches!(event.outcome, TurnOutcome::Stopped | TurnOutcome::Failed) {
            return Ok(());
        }

        let ctx = self.context()?;
        let persistence = self.persistence()?;
        let recent = ctx.turn_reader()?.recent_messages(event.room, 12).await?;
        let Some(text) = extract_turn_prompt_text(&recent, event) else {
            return Ok(());
        };
        if text.starts_with("Event:") {
            return Ok(());
        }

        let scope = room_scope(event.room);
        let lock = self.scope_lock(&scope);
        let _guard = lock.lock().await;
        let mut engine = persistence.load_engine(&scope).await?;

        let ts = to_focus_ts(event.completed_at);
        let turn = TurnRecord::new(
            format!("msg-{}", event.prompt_message_id.get()),
            scope.clone(),
            text,
            ts,
        );
        let Some(receipt) = route_turn_with_hygiene(&mut engine, turn)
            .map_err(|err| PluginError::HookFailed(err.to_string()))?
        else {
            return Ok(());
        };

        let (topic, decision_label, payload) =
            route_outcome_details(&engine, event.room, &scope, &receipt.decision);

        persistence
            .save_engine(Some(event.room), &engine, ts.as_secs())
            .await?;
        persistence
            .append_event(
                &scope,
                topic,
                &format!("Routed turn {} -> {decision_label}", receipt.turn_id),
                &payload,
                ts.as_secs(),
            )
            .await?;

        self.inner
            .stats
            .routed_turns
            .fetch_add(1, Ordering::Relaxed);
        *self
            .inner
            .stats
            .last_route_decision
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(decision_label.to_owned());

        self.publish_event(topic, payload);
        Ok(())
    }

    /// `on_task_event`: synchronizes task lifecycle and plan updates into Focus frames and DAG edges.
    pub(crate) async fn on_task_event(
        &self,
        event: &TaskLifecycleEvent,
    ) -> Result<(), PluginError> {
        let ctx = self.context()?;
        let persistence = self.persistence()?;

        let task_summary = ctx.task_reader()?.get_task(event.task_id).await?;
        let parent_summary = match task_summary.as_ref().and_then(|t| t.parent) {
            Some(parent_id) => ctx.task_reader()?.get_task(parent_id).await?,
            None => None,
        };
        let rooms = ctx.room_reader()?.list_rooms().await?;
        let mut target_rooms = vec![RoomId::MAIN];
        for room in rooms {
            if room.task == Some(event.task_id) && !target_rooms.contains(&room.id) {
                target_rooms.push(room.id);
            }
        }

        for room in target_rooms {
            let scope = room_scope(room);
            let lock = self.scope_lock(&scope);
            let _guard = lock.lock().await;
            let mut engine = persistence.load_engine(&scope).await?;
            let payload = sync_task_into_engine(
                &mut engine,
                room,
                &scope,
                event,
                task_summary.as_ref(),
                parent_summary.as_ref(),
            )?;
            let ts = to_focus_ts(event.occurred_at);
            persistence
                .save_engine(Some(room), &engine, ts.as_secs())
                .await?;
            persistence
                .append_event(
                    &scope,
                    "task_synced",
                    &format!("Synced task {}", event.task_id.key()),
                    &payload,
                    ts.as_secs(),
                )
                .await?;
            self.publish_event("stack_updated", payload);
        }

        self.inner.stats.task_syncs.fetch_add(1, Ordering::Relaxed);
        Ok(())
    }

    /// `on_signal_event`: scores an inbound normalized signal against the active Focus stack
    /// without mutating the stack or failing when a room has no Focus frames.
    pub(crate) async fn on_signal_event(&self, event: &SignalEvent) -> Result<(), PluginError> {
        let persistence = self.persistence()?;
        let room = event.room.unwrap_or(RoomId::MAIN);
        let scope = room_scope(room);
        let lock = self.scope_lock(&scope);
        let _guard = lock.lock().await;
        let engine = persistence.load_engine(&scope).await?;

        let ts = to_focus_ts(event.timestamp);
        let (top_frame_id, top_affinity) = score_signal_against_engine(&engine, &scope, event, ts);

        persistence
            .record_signal(
                &scope,
                event,
                top_frame_id.as_deref(),
                top_affinity,
                ts.as_secs(),
            )
            .await?;
        self.inner
            .stats
            .signals_scored
            .fetch_add(1, Ordering::Relaxed);

        if top_affinity >= 0.35
            || matches!(
                event.urgency,
                emberhut_plugin_sdk::SignalUrgency::High
                    | emberhut_plugin_sdk::SignalUrgency::Critical
            )
        {
            self.publish_event(
                "signal_scored",
                json!({
                    "roomId": room.get(),
                    "scopeId": scope.as_str(),
                    "signalId": event.id,
                    "source": event.source,
                    "urgency": event.urgency,
                    "topFrameId": top_frame_id,
                    "topAffinity": top_affinity,
                }),
            );
        }
        Ok(())
    }

    async fn save_and_broadcast(
        &self,
        room: RoomId,
        engine: &FocusEngine,
        reason: &str,
        summary: &str,
        now: FocusTimestamp,
    ) -> Result<(), PluginError> {
        let persistence = self.persistence()?;
        let scope = room_scope(room);
        persistence
            .save_engine(Some(room), engine, now.as_secs())
            .await?;
        let payload = json!({
            "roomId": room.get(),
            "scopeId": scope.as_str(),
            "reason": reason,
            "activeFrameId": engine.active_frame().map(|f| f.id.as_str()),
            "stackDepth": engine.focus_stack().len(),
            "frameCount": engine.frames().count(),
            "candidateCount": engine.candidates().count(),
        });
        persistence
            .append_event(&scope, "stack_updated", summary, &payload, now.as_secs())
            .await?;
        self.publish_event("stack_updated", payload);
        Ok(())
    }
}

fn empty_summary_response() -> FocusSummaryResponse {
    FocusSummaryResponse {
        initialized: false,
        scopes: Vec::new(),
        task_frontiers: Vec::new(),
        total_frames: 0,
        active_frames: 0,
        total_candidates: 0,
        routed_turns: 0,
        signals_scored: 0,
        task_syncs: 0,
        last_route_decision: None,
    }
}

fn apply_frame_mutation(
    engine: &mut FocusEngine,
    scope: &ScopeId,
    req: FocusFrameActionRequest,
    now: FocusTimestamp,
) -> Result<(String, String), FocusOpError> {
    let action = req.action.trim().to_ascii_lowercase();
    let push_flag = req.push.unwrap_or(true);

    let audit_summary = match action.as_str() {
        "create" => create_frame_in_engine(engine, scope, req, push_flag, now)?,
        "activate" | "push" | "resume" => {
            let frame_id = required_frame_id(req.frame_id.as_deref())?;
            engine.push_focus(&frame_id, now)?;
            format!("Activated focus frame {}", frame_id.as_str())
        }
        "suspend" => {
            let frame_id = required_frame_id(req.frame_id.as_deref())?;
            engine.suspend_frame(&frame_id, now)?;
            format!("Suspended focus frame {}", frame_id.as_str())
        }
        "complete" => {
            let frame_id = required_frame_id(req.frame_id.as_deref())?;
            engine.complete_frame(&frame_id, now)?;
            format!("Completed focus frame {}", frame_id.as_str())
        }
        "archive" => {
            let frame_id = required_frame_id(req.frame_id.as_deref())?;
            engine.archive_frame(&frame_id, now)?;
            format!("Archived focus frame {}", frame_id.as_str())
        }
        "pop" => {
            let target = parse_pop_target(req.target_status.as_deref().unwrap_or("completed"))?;
            let (popped, resumed) = engine.pop_focus(target, now)?;
            format!(
                "Popped focus frame {} ({target}); resumed={}",
                popped.as_str(),
                resumed.as_ref().map_or("none", FrameId::as_str)
            )
        }
        "promote_candidate" => {
            let cand_id = required_candidate_id(req.candidate_id.as_deref())?;
            let target_frame_id = req
                .frame_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(FrameId::new);
            let frame_id = engine.promote_candidate(&cand_id, target_frame_id, push_flag, now)?;
            format!(
                "Promoted candidate {} into frame {}",
                cand_id.as_str(),
                frame_id.as_str()
            )
        }
        "dismiss_candidate" => {
            let cand_id = required_candidate_id(req.candidate_id.as_deref())?;
            engine.dismiss_candidate(&cand_id)?;
            format!("Dismissed candidate {}", cand_id.as_str())
        }
        other => {
            return Err(FocusOpError::BadRequest(format!(
                "unsupported frame action '{other}'"
            )));
        }
    };
    Ok((action, audit_summary))
}

fn create_frame_in_engine(
    engine: &mut FocusEngine,
    scope: &ScopeId,
    req: FocusFrameActionRequest,
    push_flag: bool,
    now: FocusTimestamp,
) -> Result<String, FocusOpError> {
    let title = req
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| FocusOpError::BadRequest("create requires a non-empty title".to_owned()))?;
    let frame_id = req
        .frame_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map_or_else(|| next_generated_frame_id(engine, title), FrameId::new);
    let mut frame = FocusFrame::new(frame_id.clone(), scope.clone(), title, now);
    if let Some(summary) = req.summary.as_deref().map(str::trim)
        && !summary.is_empty()
    {
        frame = frame.with_summary(summary);
    }
    if req.pinned.unwrap_or(false) {
        frame = frame.with_pinned(true);
    }
    if let Some(keywords) = req.keywords {
        frame = frame.with_keywords(keywords);
    }
    if let Some(constraints) = req.constraints {
        frame = frame.with_constraints(constraints);
    }
    engine.create_frame(frame, push_flag)?;
    Ok(format!(
        "Created focus frame {} ({title})",
        frame_id.as_str()
    ))
}

fn parse_pop_target(raw: &str) -> Result<FocusStatus, FocusOpError> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "completed" => Ok(FocusStatus::Completed),
        "suspended" => Ok(FocusStatus::Suspended),
        "archived" => Ok(FocusStatus::Archived),
        other => Err(FocusOpError::BadRequest(format!(
            "invalid pop targetStatus '{other}'; expected completed, suspended, or archived"
        ))),
    }
}

fn apply_step_change(
    engine: &mut FocusEngine,
    req: &FocusStepMutationRequest,
    now: FocusTimestamp,
) -> Result<(String, String), FocusOpError> {
    let action = req.action.trim().to_ascii_lowercase();
    let audit_summary = match action.as_str() {
        "add" => {
            let frame_id = required_frame_id(req.frame_id.as_deref())?;
            let title = req
                .title
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    FocusOpError::BadRequest("add step requires a non-empty title".to_owned())
                })?;
            let step_id = req
                .step_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map_or_else(|| next_generated_step_id(engine, &frame_id), StepId::new);
            let mut step = FocusStep::new(step_id.clone(), frame_id.clone(), title, now);
            if let Some(status_raw) = &req.status {
                step = step.with_status(parse_step_status(status_raw)?);
            }
            if let Some(notes) = req.notes.as_deref().map(str::trim)
                && !notes.is_empty()
            {
                step = step.with_notes(notes);
            }
            if let Some(weight) = req.weight {
                if !weight.is_finite() || weight <= 0.0 {
                    return Err(FocusOpError::BadRequest(
                        "step weight must be finite and > 0.0".to_owned(),
                    ));
                }
                step = step.with_weight(weight);
            }
            engine.add_step(step)?;
            format!("Added step {} to {}", step_id.as_str(), frame_id.as_str())
        }
        "update" => {
            let step_id = req
                .step_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(StepId::new)
                .ok_or_else(|| {
                    FocusOpError::BadRequest("update step requires stepId".to_owned())
                })?;
            let existing = engine
                .step(&step_id)
                .cloned()
                .ok_or_else(|| FocusError::StepNotFound(step_id.clone()))?;
            let next_status = match &req.status {
                Some(raw) => parse_step_status(raw)?,
                None => existing.status,
            };
            let notes = req.notes.as_deref().map(str::trim).map(str::to_owned);
            engine.update_step_status(&step_id, next_status, notes, now)?;
            format!("Updated step {} -> {next_status}", step_id.as_str())
        }
        other => {
            return Err(FocusOpError::BadRequest(format!(
                "unsupported step action '{other}'; expected add or update"
            )));
        }
    };
    Ok((action, audit_summary))
}

fn build_focus_edge(req: &FocusEdgeCreateRequest) -> Result<FocusEdge, FocusOpError> {
    let kind = match req.kind.trim().to_ascii_lowercase().as_str() {
        "precedence" => EdgeKind::Precedence,
        "dominance" => EdgeKind::Dominance,
        other => {
            return Err(FocusOpError::BadRequest(format!(
                "invalid edge kind '{other}'; expected precedence or dominance"
            )));
        }
    };
    let default_node_kind = match kind {
        EdgeKind::Dominance => "frame",
        EdgeKind::Precedence => "step",
    };
    let from_ref = parse_node_ref(
        req.from_kind.as_deref().unwrap_or(default_node_kind),
        req.from_id.trim(),
    )?;
    let to_ref = parse_node_ref(
        req.to_kind.as_deref().unwrap_or(default_node_kind),
        req.to_id.trim(),
    )?;

    let mut edge = match kind {
        EdgeKind::Precedence => FocusEdge::precedence(from_ref, to_ref),
        EdgeKind::Dominance => match (from_ref, to_ref) {
            (NodeRef::Frame(parent), NodeRef::Frame(child)) => FocusEdge::dominance(parent, child),
            _ => {
                return Err(FocusOpError::BadRequest(
                    "dominance edges require both fromKind and toKind to be 'frame'".to_owned(),
                ));
            }
        },
    };
    if let Some(weight) = req.weight {
        if !weight.is_finite() || weight <= 0.0 {
            return Err(FocusOpError::BadRequest(
                "edge weight must be finite and > 0.0".to_owned(),
            ));
        }
        edge = edge.with_weight(weight);
    }
    Ok(edge)
}

fn render_turn_context(
    engine: &FocusEngine,
    budget: usize,
    now: FocusTimestamp,
) -> Result<String, PluginError> {
    let packed = engine
        .pack_context(budget, now)
        .map_err(|err| PluginError::HookFailed(err.to_string()))?;

    let mut sections = Vec::new();
    let stack = engine.focus_stack();
    if let Some(active) = engine.active_frame() {
        let return_titles: Vec<&str> = stack
            .iter()
            .rev()
            .skip(1)
            .filter_map(|id| engine.frame(id).map(|f| f.title.as_str()))
            .collect();
        if return_titles.is_empty() {
            sections.push(format!("Active Focus: {} [{}]", active.title, active.id));
        } else {
            sections.push(format!(
                "Active Focus: {} [{}] | Return stack: {}",
                active.title,
                active.id,
                return_titles.join(" -> ")
            ));
        }
    }
    if !packed.rendered_prompt.trim().is_empty() {
        sections.push(packed.rendered_prompt);
    }

    let candidates: Vec<String> = engine
        .candidates()
        .filter(|c| c.reinforcements >= 2 && c.keywords.len() >= 3)
        .take(2)
        .map(|c| format!("{} (x{})", c.provisional_title, c.reinforcements))
        .collect();
    if !candidates.is_empty() {
        let candidate_line = format!("Drift candidates: {}", candidates.join("; "));
        let with_candidates = if sections.is_empty() {
            candidate_line.clone()
        } else {
            format!("{}\n{}", sections.join("\n"), candidate_line)
        };
        if estimate_tokens(&with_candidates) <= budget {
            sections.push(candidate_line);
        }
    }
    Ok(sections.join("\n"))
}

fn extract_turn_prompt_text(
    recent: &[emberhut_plugin_sdk::TurnMessageSummary],
    event: &TurnCompletedEvent,
) -> Option<String> {
    let matched = recent.iter().find(|m| m.id == event.prompt_message_id);
    if matched.is_some_and(|m| m.author == "event") {
        return None;
    }
    matched
        .or_else(|| recent.iter().rev().find(|m| m.author == "owner"))
        .map(|m| m.text.trim().to_owned())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            event
                .reply_preview
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
        })
}

fn route_outcome_details(
    engine: &FocusEngine,
    room: RoomId,
    scope: &ScopeId,
    decision: &RouteDecision,
) -> (&'static str, &'static str, Value) {
    match decision {
        RouteDecision::Attach {
            frame_id,
            posterior,
            switched_focus,
        } => (
            "stack_updated",
            "attach",
            json!({
                "roomId": room.get(),
                "scopeId": scope.as_str(),
                "decision": "attach",
                "frameId": frame_id.as_str(),
                "posterior": posterior,
                "switchedFocus": switched_focus,
                "activeFrameId": engine.active_frame().map(|f| f.id.as_str()),
                "stackDepth": engine.focus_stack().len(),
            }),
        ),
        RouteDecision::CreateCandidate {
            candidate_id,
            posterior_new,
            reinforcements,
            promoted_frame_id,
        } => {
            let topic = if promoted_frame_id.is_some() {
                "stack_updated"
            } else {
                "candidate_created"
            };
            let label = if promoted_frame_id.is_some() {
                "candidate_promoted"
            } else {
                "create_candidate"
            };
            (
                topic,
                label,
                json!({
                    "roomId": room.get(),
                    "scopeId": scope.as_str(),
                    "decision": label,
                    "candidateId": candidate_id.as_str(),
                    "posteriorNew": posterior_new,
                    "reinforcements": reinforcements,
                    "promotedFrameId": promoted_frame_id.as_ref().map(FrameId::as_str),
                    "activeFrameId": engine.active_frame().map(|f| f.id.as_str()),
                    "stackDepth": engine.focus_stack().len(),
                }),
            )
        }
        RouteDecision::Abstain {
            candidates,
            posterior_new,
            reason,
        } => (
            "abstained",
            "abstain",
            json!({
                "roomId": room.get(),
                "scopeId": scope.as_str(),
                "decision": "abstain",
                "posteriorNew": posterior_new,
                "reason": reason,
                "candidateCount": candidates.len(),
                "activeFrameId": engine.active_frame().map(|f| f.id.as_str()),
            }),
        ),
    }
}

fn sync_task_into_engine(
    engine: &mut FocusEngine,
    room: RoomId,
    scope: &ScopeId,
    event: &TaskLifecycleEvent,
    task_summary: Option<&TaskSummary>,
    parent_summary: Option<&TaskSummary>,
) -> Result<Value, PluginError> {
    let ts = to_focus_ts(event.occurred_at);
    let frame_id = FrameId::new(format!("task-{}", event.task_id.get()));
    let title = task_summary
        .map(|t| t.title.clone())
        .or_else(|| event.title.clone())
        .unwrap_or_else(|| format!("Task {}", event.task_id.key()));
    let effective_status = task_summary.map(|t| t.status).or(event.status);

    if let Some(parent) = parent_summary {
        let parent_fid = FrameId::new(format!("task-{}", parent.id.get()));
        if engine.frame(&parent_fid).is_none() {
            let parent_frame = FocusFrame::new(parent_fid, scope.clone(), &parent.title, ts)
                .with_keywords([format!("t-{}", parent.id.get())]);
            drop(engine.create_frame(parent_frame, false));
        }
    }

    ensure_task_frame(
        engine,
        scope,
        &frame_id,
        &title,
        effective_status,
        event,
        ts,
    )?;

    if let Some(parent) = parent_summary {
        let parent_fid = FrameId::new(format!("task-{}", parent.id.get()));
        let has_edge = engine.edges().iter().any(|e| {
            e.kind == EdgeKind::Dominance
                && e.from == NodeRef::Frame(parent_fid.clone())
                && e.to == NodeRef::Frame(frame_id.clone())
        });
        if !has_edge && engine.frame(&parent_fid).is_some() {
            drop(engine.add_edge(FocusEdge::dominance(parent_fid, frame_id.clone()), ts));
        }
    }

    apply_task_status_and_plan(engine, &frame_id, effective_status, event, ts);

    let rollup = engine
        .progress_rollup()
        .map_err(|err| PluginError::HookFailed(err.to_string()))?;
    let frame_progress = rollup.get(&frame_id).map_or(0.0, |p| p.progress);

    Ok(json!({
        "roomId": room.get(),
        "scopeId": scope.as_str(),
        "reason": "task_event",
        "taskId": event.task_id.get(),
        "taskKind": event.kind,
        "frameId": frame_id.as_str(),
        "progress": frame_progress,
        "activeFrameId": engine.active_frame().map(|f| f.id.as_str()),
        "stackDepth": engine.focus_stack().len(),
    }))
}

fn ensure_task_frame(
    engine: &mut FocusEngine,
    scope: &ScopeId,
    frame_id: &FrameId,
    title: &str,
    effective_status: Option<CoreTaskStatus>,
    event: &TaskLifecycleEvent,
    ts: FocusTimestamp,
) -> Result<(), PluginError> {
    if engine.frame(frame_id).is_none() {
        let push = effective_status == Some(CoreTaskStatus::Working)
            || (engine.active_frame().is_none()
                && !matches!(
                    effective_status,
                    Some(CoreTaskStatus::Done | CoreTaskStatus::Canceled)
                ));
        let mut frame = FocusFrame::new(frame_id.clone(), scope.clone(), title, ts)
            .with_keywords([format!("t-{}", event.task_id.get())]);
        if let Some(summary) = event.summary.as_deref().map(str::trim)
            && !summary.is_empty()
        {
            frame = frame.with_summary(summary);
        }
        return engine
            .create_frame(frame, push)
            .map_err(|err| PluginError::HookFailed(err.to_string()));
    }

    let mut snap = engine.export_snapshot();
    let mut changed = false;
    if let Some(existing) = snap.frames.iter_mut().find(|f| &f.id == frame_id) {
        if existing.title != title {
            title.clone_into(&mut existing.title);
            changed = true;
        }
        if let Some(summary) = event.summary.as_deref().map(str::trim)
            && !summary.is_empty()
            && existing.summary != summary
        {
            summary.clone_into(&mut existing.summary);
            changed = true;
        }
        if existing.updated_at < ts {
            existing.updated_at = ts;
            changed = true;
        }
    }
    if changed {
        *engine = FocusEngine::from_snapshot(snap)
            .map_err(|err| PluginError::HookFailed(err.to_string()))?;
    }
    Ok(())
}

fn apply_task_status_and_plan(
    engine: &mut FocusEngine,
    frame_id: &FrameId,
    effective_status: Option<CoreTaskStatus>,
    event: &TaskLifecycleEvent,
    ts: FocusTimestamp,
) {
    match effective_status {
        Some(CoreTaskStatus::Done) => drop(engine.complete_frame(frame_id, ts)),
        Some(CoreTaskStatus::Canceled) => drop(engine.archive_frame(frame_id, ts)),
        Some(CoreTaskStatus::Working) => {
            if engine.frame(frame_id).is_some_and(|f| {
                !matches!(f.status, FocusStatus::Completed | FocusStatus::Archived)
            }) {
                drop(engine.resume_frame(frame_id, ts));
            }
        }
        Some(CoreTaskStatus::Waiting) => {
            if engine.active_frame().is_some_and(|f| &f.id == frame_id) {
                drop(engine.suspend_frame(frame_id, ts));
            }
        }
        Some(CoreTaskStatus::Todo) | None => {}
    }

    if matches!(
        event.kind,
        TaskLifecycleKind::PlanSet | TaskLifecycleKind::PlanStepUpdated
    ) && let Some(step_text) = event.summary.as_deref().map(str::trim)
        && !step_text.is_empty()
    {
        let step_id = StepId::new(format!("task-{}-plan", event.task_id.get()));
        if engine.step(&step_id).is_some() {
            drop(engine.update_step_status(
                &step_id,
                StepStatus::Doing,
                Some(step_text.to_owned()),
                ts,
            ));
        } else {
            drop(
                engine.add_step(
                    FocusStep::new(step_id, frame_id.clone(), step_text, ts)
                        .with_status(StepStatus::Doing),
                ),
            );
        }
    }
}

fn score_signal_against_engine(
    engine: &FocusEngine,
    scope: &ScopeId,
    event: &SignalEvent,
    ts: FocusTimestamp,
) -> (Option<String>, f64) {
    let eligible: Vec<&FocusFrame> = engine
        .frames()
        .filter(|f| f.status != FocusStatus::Archived)
        .collect();
    if eligible.is_empty() {
        return (None, 0.0);
    }
    let turn = TurnRecord::new(
        format!("sig-{}", event.id),
        scope.clone(),
        &event.summary,
        ts,
    )
    .with_tags([event.source.as_str(), event.kind.as_str()]);
    let scores = LexicalTurnScorer::new().score_turn(&turn, &eligible, ts);
    scores
        .into_iter()
        .max_by(|a, b| a.affinity.total_cmp(&b.affinity))
        .map_or((None, 0.0), |best| {
            (Some(best.frame_id.as_str().to_owned()), best.affinity)
        })
}

pub(crate) fn to_focus_ts(ts: JiffTimestamp) -> FocusTimestamp {
    FocusTimestamp::new(ts.as_second())
}

pub(crate) fn now_focus_ts() -> FocusTimestamp {
    to_focus_ts(JiffTimestamp::now())
}

fn required_frame_id(raw: Option<&str>) -> Result<FrameId, FocusOpError> {
    raw.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(FrameId::new)
        .ok_or_else(|| FocusOpError::BadRequest("frameId is required".to_owned()))
}

fn required_candidate_id(raw: Option<&str>) -> Result<CandidateId, FocusOpError> {
    raw.map(str::trim)
        .filter(|s| !s.is_empty())
        .map(CandidateId::new)
        .ok_or_else(|| FocusOpError::BadRequest("candidateId is required".to_owned()))
}

fn parse_step_status(raw: &str) -> Result<StepStatus, FocusOpError> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "todo" => Ok(StepStatus::Todo),
        "doing" => Ok(StepStatus::Doing),
        "done" => Ok(StepStatus::Done),
        "blocked" => Ok(StepStatus::Blocked),
        "skipped" => Ok(StepStatus::Skipped),
        other => Err(FocusOpError::BadRequest(format!(
            "invalid step status '{other}'; expected todo, doing, done, blocked, or skipped"
        ))),
    }
}

fn parse_node_ref(kind: &str, id: &str) -> Result<NodeRef, FocusOpError> {
    if id.is_empty() {
        return Err(FocusOpError::BadRequest(
            "edge node id cannot be empty".to_owned(),
        ));
    }
    match kind.trim().to_ascii_lowercase().as_str() {
        "frame" => Ok(NodeRef::Frame(FrameId::new(id))),
        "step" => Ok(NodeRef::Step(StepId::new(id))),
        other => Err(FocusOpError::BadRequest(format!(
            "invalid node kind '{other}'; expected frame or step"
        ))),
    }
}

fn parse_task_id_from_frame(frame_id: &FrameId) -> Option<i64> {
    frame_id
        .as_str()
        .strip_prefix("task-")
        .and_then(|rest| rest.parse::<i64>().ok())
        .filter(|&id| id >= 1)
}

fn next_generated_frame_id(engine: &FocusEngine, title: &str) -> FrameId {
    let mut slug = String::new();
    for ch in title.chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch.to_ascii_lowercase());
        } else if !slug.ends_with('-') && !slug.is_empty() {
            slug.push('-');
        }
        if slug.len() >= 24 {
            break;
        }
    }
    let base = slug.trim_matches('-');
    let prefix = if base.is_empty() { "focus" } else { base };
    let mut idx = engine.frames().count() + 1;
    loop {
        let candidate = FrameId::new(format!("{prefix}-{idx}"));
        if engine.frame(&candidate).is_none() {
            return candidate;
        }
        idx += 1;
    }
}

fn next_generated_step_id(engine: &FocusEngine, frame_id: &FrameId) -> StepId {
    let mut idx = engine.steps().filter(|s| &s.frame_id == frame_id).count() + 1;
    loop {
        let candidate = StepId::new(format!("{}-s{idx}", frame_id.as_str()));
        if engine.step(&candidate).is_none() {
            return candidate;
        }
        idx += 1;
    }
}

fn build_room_state_view(
    room_id: i64,
    engine: &FocusEngine,
    recent_signals: Vec<FocusSignalView>,
    now: FocusTimestamp,
) -> Result<FocusRoomStateResponse, FocusOpError> {
    let progress = engine.progress_rollup()?;
    let return_stack = build_return_stack(engine, &progress);
    let frames = build_frame_views(engine, &progress, now);
    let steps = build_step_views(engine);
    let edges = build_edge_views(engine);
    let candidates = build_candidate_views(engine);
    let stack = engine
        .focus_stack()
        .iter()
        .map(|id| id.as_str().to_owned())
        .collect();
    let active_frame_id = engine.active_frame().map(|f| f.id.as_str().to_owned());
    let snap = engine.export_snapshot();

    Ok(FocusRoomStateResponse {
        room_id,
        scope_id: snap.scope.as_str().to_owned(),
        active_frame_id,
        stack,
        return_stack,
        frames,
        steps,
        edges,
        candidates,
        recent_signals,
        updated_at: snap.last_active_at.map_or(0, FocusTimestamp::as_secs),
    })
}

fn build_return_stack(
    engine: &FocusEngine,
    progress: &BTreeMap<FrameId, bunyan_focus::FrameProgress>,
) -> Vec<FocusStackEntryView> {
    engine
        .focus_stack()
        .iter()
        .rev()
        .skip(1)
        .filter_map(|fid| {
            let f = engine.frame(fid)?;
            let fp = progress.get(fid);
            Some(FocusStackEntryView {
                frame_id: f.id.as_str().to_owned(),
                title: f.title.clone(),
                status: f.status.as_str().to_owned(),
                progress: fp.map_or(0.0, |p| p.progress),
                ready_step_count: fp.map_or(0, |p| p.ready_step_count),
                blocked_step_count: fp.map_or(0, |p| p.blocked_step_count),
            })
        })
        .collect()
}

fn build_frame_views(
    engine: &FocusEngine,
    progress: &BTreeMap<FrameId, bunyan_focus::FrameProgress>,
    now: FocusTimestamp,
) -> Vec<FocusFrameView> {
    let activations = engine.activations(now);
    let mut frames: Vec<FocusFrameView> = engine
        .frames()
        .map(|f| {
            let fp = progress.get(&f.id);
            let act = activations.get(&f.id).map_or(0.0, |a| a.normalized);
            FocusFrameView {
                id: f.id.as_str().to_owned(),
                title: f.title.clone(),
                summary: f.summary.clone(),
                status: f.status.as_str().to_owned(),
                priority: f.priority,
                pinned: f.pinned,
                keywords: f.keywords.iter().cloned().collect(),
                constraints: f.constraints.clone(),
                progress: fp.map_or(0.0, |p| p.progress),
                completed_weight: fp.map_or(0.0, |p| p.completed_weight),
                total_weight: fp.map_or(0.0, |p| p.total_weight),
                ready_step_count: fp.map_or(0, |p| p.ready_step_count),
                blocked_step_count: fp.map_or(0, |p| p.blocked_step_count),
                descendant_count: fp.map_or(0, |p| p.descendant_count),
                activation: act,
                recent_turn_count: f.recent_turns.len(),
                updated_at: f.updated_at.as_secs(),
            }
        })
        .collect();

    let stack_rank: BTreeMap<&str, usize> = engine
        .focus_stack()
        .iter()
        .rev()
        .enumerate()
        .map(|(rank, fid)| (fid.as_str(), rank))
        .collect();
    frames.sort_by(|a, b| {
        let ra = stack_rank.get(a.id.as_str()).copied().unwrap_or(usize::MAX);
        let rb = stack_rank.get(b.id.as_str()).copied().unwrap_or(usize::MAX);
        ra.cmp(&rb)
            .then_with(|| b.updated_at.cmp(&a.updated_at))
            .then_with(|| a.id.cmp(&b.id))
    });
    frames
}

fn build_step_views(engine: &FocusEngine) -> Vec<FocusStepView> {
    let ready_vec = engine.ready_steps();
    let blocked_map = engine.blocked_steps();
    let ready_rank: BTreeMap<&str, usize> = ready_vec
        .iter()
        .enumerate()
        .map(|(idx, sid)| (sid.as_str(), idx))
        .collect();
    let mut steps: Vec<FocusStepView> = engine
        .steps()
        .map(|s| {
            let blocked_by = blocked_map
                .get(&s.id)
                .map_or_default(|nodes| nodes.iter().map(ToString::to_string).collect());
            FocusStepView {
                id: s.id.as_str().to_owned(),
                frame_id: s.frame_id.as_str().to_owned(),
                title: s.title.clone(),
                status: s.status.as_str().to_owned(),
                weight: s.weight,
                notes: s.notes.clone(),
                ready: ready_rank.contains_key(s.id.as_str()),
                blocked_by,
                updated_at: s.updated_at.as_secs(),
            }
        })
        .collect();
    steps.sort_by(|a, b| {
        let ra = ready_rank.get(a.id.as_str()).copied().unwrap_or(usize::MAX);
        let rb = ready_rank.get(b.id.as_str()).copied().unwrap_or(usize::MAX);
        ra.cmp(&rb).then_with(|| a.id.cmp(&b.id))
    });
    steps
}

fn build_edge_views(engine: &FocusEngine) -> Vec<FocusEdgeView> {
    engine
        .edges()
        .iter()
        .map(|e| {
            let (from_kind, from_id) = match &e.from {
                NodeRef::Frame(id) => ("frame".to_owned(), id.as_str().to_owned()),
                NodeRef::Step(id) => ("step".to_owned(), id.as_str().to_owned()),
            };
            let (to_kind, to_id) = match &e.to {
                NodeRef::Frame(id) => ("frame".to_owned(), id.as_str().to_owned()),
                NodeRef::Step(id) => ("step".to_owned(), id.as_str().to_owned()),
            };
            FocusEdgeView {
                kind: e.kind.to_string(),
                from_kind,
                from_id,
                to_kind,
                to_id,
                weight: e.weight,
            }
        })
        .collect()
}

fn build_candidate_views(engine: &FocusEngine) -> Vec<FocusCandidateView> {
    engine
        .candidates()
        .map(|c| FocusCandidateView {
            id: c.id.as_str().to_owned(),
            provisional_title: c.provisional_title.clone(),
            keywords: c.keywords.iter().cloned().collect(),
            reinforcements: c.reinforcements,
            created_at: c.created_at.as_secs(),
            last_seen_at: c.last_seen_at.as_secs(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use bunyan_focus::{FocusEngine, FocusFrame, FrameId, ScopeId, Timestamp, TurnRecord};

    use super::*;

    fn test_scope() -> ScopeId {
        ScopeId::new("room:test")
    }

    #[test]
    fn trivial_acknowledgements_and_fillers_never_create_focus_or_candidates()
    -> Result<(), FocusError> {
        let scope = test_scope();
        let mut engine = FocusEngine::new(scope.clone());

        let trivial_inputs = [
            "yes please",
            "yes",
            "yes perfect",
            "ok",
            "okay",
            "sure",
            "thanks",
            "sounds good",
            "okay also you designed a nice",
        ];

        for (idx, text) in trivial_inputs.iter().enumerate() {
            let turn = TurnRecord::new(
                format!("msg-trivial-{idx}"),
                scope.clone(),
                (*text).to_owned(),
                Timestamp::new(1_700_000_000 + i64::try_from(idx).unwrap_or(0) * 10),
            );
            let receipt = route_turn_with_hygiene(&mut engine, turn)?;
            assert!(
                receipt.is_none(),
                "expected trivial turn '{text}' to be ignored"
            );
        }

        // Repeating conversational filler still must not create or promote a noisy frame/candidate.
        let repeat_turn = TurnRecord::new(
            "msg-repeat-filler",
            scope,
            "okay also you designed a nice".to_owned(),
            Timestamp::new(1_700_000_500),
        );
        let repeat_receipt = route_turn_with_hygiene(&mut engine, repeat_turn)?;
        assert!(repeat_receipt.is_none());
        assert_eq!(engine.frames().count(), 0);
        assert_eq!(engine.candidates().count(), 0);
        assert!(engine.active_frame().is_none());
        Ok(())
    }

    #[test]
    fn substantive_coherent_turns_promote_without_mid_sentence_chopping() -> Result<(), FocusError>
    {
        let scope = test_scope();
        let mut engine = FocusEngine::new(scope.clone());

        let first = TurnRecord::new(
            "msg-1",
            scope.clone(),
            "Okay, let's deploy the API gateway canary rate limiter config across staging"
                .to_owned(),
            Timestamp::new(1_700_001_000),
        );
        let first_receipt = route_turn_with_hygiene(&mut engine, first)?;
        assert!(matches!(
            first_receipt.as_ref().map(|r| &r.decision),
            Some(RouteDecision::CreateCandidate {
                promoted_frame_id: None,
                ..
            })
        ));
        let candidate = engine.candidates().next();
        assert!(candidate.is_some());
        if let Some(c) = candidate {
            assert!(!c.provisional_title.to_ascii_lowercase().starts_with("okay"));
            assert!(!c.provisional_title.ends_with(" a"));
        }

        let second = TurnRecord::new(
            "msg-2",
            scope,
            "Verify the API gateway canary rate limiter config metrics in staging".to_owned(),
            Timestamp::new(1_700_001_030),
        );
        let second_receipt = route_turn_with_hygiene(&mut engine, second)?;
        assert!(matches!(
            second_receipt.as_ref().map(|r| &r.decision),
            Some(RouteDecision::CreateCandidate {
                promoted_frame_id: Some(_),
                ..
            })
        ));
        assert!(engine.active_frame().is_some());
        Ok(())
    }

    #[test]
    fn incoherent_unrelated_turns_stay_unpromoted_until_coherent() -> Result<(), FocusError> {
        let scope = test_scope();
        let mut engine = FocusEngine::new(scope.clone());

        let first = TurnRecord::new(
            "msg-a",
            scope.clone(),
            "Audit database backup retention policy before archival migration".to_owned(),
            Timestamp::new(1_700_001_500),
        );
        let first_receipt = route_turn_with_hygiene(&mut engine, first)?;
        assert!(first_receipt.is_some());
        assert_eq!(engine.candidates().count(), 1);
        assert!(engine.active_frame().is_none());

        let unrelated = TurnRecord::new(
            "msg-b",
            scope,
            "Schedule quarterly dental appointment next Thursday afternoon".to_owned(),
            Timestamp::new(1_700_001_520),
        );
        let _second_receipt = route_turn_with_hygiene(&mut engine, unrelated)?;
        assert!(engine.active_frame().is_none());
        Ok(())
    }

    #[test]
    fn competing_frames_preserve_abstain_even_on_short_queries() -> Result<(), FocusError> {
        let scope = test_scope();
        let mut engine = FocusEngine::new(scope.clone());
        let now = Timestamp::new(1_700_002_000);

        let mut alpha = FocusFrame::new(
            FrameId::new("alpha"),
            scope.clone(),
            "Alpha gateway cache",
            now,
        );
        alpha.keywords = ["alpha", "gateway", "cache"]
            .into_iter()
            .map(str::to_owned)
            .collect();
        engine.create_frame(alpha, true)?;

        let mut beta = FocusFrame::new(
            FrameId::new("beta"),
            scope.clone(),
            "Beta gateway cache",
            now,
        );
        beta.keywords = ["beta", "gateway", "cache"]
            .into_iter()
            .map(str::to_owned)
            .collect();
        engine.create_frame(beta, true)?;

        let turn = TurnRecord::new("msg-ambig", scope, "gateway cache".to_owned(), now);
        let receipt = route_turn_with_hygiene(&mut engine, turn)?;
        assert!(matches!(
            receipt.as_ref().map(|r| &r.decision),
            Some(RouteDecision::Abstain { .. })
        ));
        Ok(())
    }
}
