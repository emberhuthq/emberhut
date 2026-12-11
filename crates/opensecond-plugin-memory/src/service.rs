//! Stateful coordinator for `MemoryPlugin` over `PluginStoreHandle`, read-only
//! `MemoryReader` / `TurnReader`, in-memory hot cache for fast `before_turn_context`, and
//! `KernelEventPublisher`.

use std::collections::HashSet;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock, PoisonError, RwLock};
use std::time::{Duration, Instant};

use opensecond_core::memory::cut;
use opensecond_core::memory::facts::Fact;
use opensecond_core::memory::forget::Tombstone;
use opensecond_core::memory::learning::sounds_like_correction;
use opensecond_core::memory::profile::eligible;
use opensecond_core::memory::recall::{Filter, read_bound, source as recall_source};
use opensecond_plugin_sdk::{
    ContextFrame, EpisodeQuery, MemorySnapshot, PluginContext, PluginError, PluginHealth,
    RecallIndexStats, SignalEvent, SignalUrgency, TaskLifecycleEvent, TaskLifecycleKind,
    TurnCompletedEvent, TurnContextInput, TurnOutcome,
};
use serde_json::{Value, json};

use crate::MEMORY_PLUGIN_ID;
use crate::dto::{
    MemoryConfigUpdateRequest, MemoryConfigView, MemoryCueActionRequest, MemoryCueView,
    MemoryObservationView, MemoryObservationsQuery, MemoryObservationsResponse,
    MemoryProfilePreviewView, MemoryProfileQuery, MemoryProfileResponse, MemoryRecallSearchRequest,
    MemoryRecallSearchResponse, MemoryRecallStatsView, MemorySummaryResponse,
};
use crate::facts::summarize_facts;
use crate::learning::summarize_learning;
use crate::profile::{
    EPISODE_SOURCES, FactIndex, MAX_PUSHED_EPISODES, PushedEpisode, TurnMemory, build_profile,
    build_prompt_profile, build_turn_context_frame, collect_eligible_facts, episode_terms,
    select_episodes,
};
use crate::recall::format_search_response;
use crate::store::{DEFAULT_CONTEXT_TOKEN_BUDGET, MemoryPersistence};

const ACTIVE_CUES_LIMIT: usize = 50;
const RECENT_OBSERVATIONS_LIMIT: usize = 25;
/// The whole time a turn waits for past conversations; past it, the turn goes without them.
pub(crate) const EPISODE_BUDGET: Duration = Duration::from_millis(150);
/// The embedding model's share of it: slower, the search goes by words alone.
pub(crate) const EPISODE_EMBED_BUDGET: Duration = Duration::from_millis(100);
/// The time a turn waits for its room's project's name.
const PROJECT_NAME_BUDGET: Duration = Duration::from_millis(50);
/// The room's latest messages, already in the conversation, never recalled into it.
pub(crate) const RECENT_MESSAGES_EXCLUDED: usize = 10;
/// How many hits the search is asked for, before they are judged.
const EPISODE_CANDIDATES: usize = 8;

#[derive(Debug)]
pub(crate) enum MemoryOpError {
    NotFound(String),
    BadRequest(String),
    Internal(PluginError),
}

impl From<PluginError> for MemoryOpError {
    fn from(err: PluginError) -> Self {
        Self::Internal(err)
    }
}

#[derive(Debug)]
struct MemoryHotCache {
    config: MemoryConfigView,
    cues: Vec<MemoryCueView>,
    facts: FactIndex,
    tombstones: Vec<Tombstone>,
}

impl Default for MemoryHotCache {
    fn default() -> Self {
        Self {
            config: MemoryConfigView {
                turn_context_enabled: true,
                after_turn_learning_enabled: true,
                signal_observation_enabled: true,
                auto_match_facts: true,
                auto_match_episodes: true,
                context_token_budget: DEFAULT_CONTEXT_TOKEN_BUDGET,
            },
            cues: Vec::new(),
            facts: FactIndex::default(),
            tombstones: Vec::new(),
        }
    }
}

#[derive(Debug, Default)]
struct MemoryStats {
    seq: AtomicU64,
    context_frames_served: AtomicU64,
    turns_observed: AtomicU64,
    task_events_observed: AtomicU64,
    signal_events_observed: AtomicU64,
    searches_observed: AtomicU64,
    episodes_pushed: AtomicU64,
}

#[derive(Debug)]
struct MemoryServiceInner {
    ctx: OnceLock<PluginContext>,
    persistence: OnceLock<MemoryPersistence>,
    hot_cache: RwLock<MemoryHotCache>,
    stats: MemoryStats,
}

/// Shared coordinator backing `MemoryPlugin` hooks, HTTP routes, MCP tools, and kernel shims.
#[derive(Clone, Debug)]
pub(crate) struct MemoryService {
    inner: Arc<MemoryServiceInner>,
}

impl Default for MemoryService {
    fn default() -> Self {
        Self::new()
    }
}

impl MemoryService {
    pub(crate) fn new() -> Self {
        Self {
            inner: Arc::new(MemoryServiceInner {
                ctx: OnceLock::new(),
                persistence: OnceLock::new(),
                hot_cache: RwLock::new(MemoryHotCache::default()),
                stats: MemoryStats::default(),
            }),
        }
    }

    pub(crate) async fn init(&self, ctx: &PluginContext) -> Result<(), PluginError> {
        let store = ctx.plugin_store()?.clone();
        let _ = ctx.task_reader()?;
        let _ = ctx.room_reader()?;
        let _ = ctx.turn_reader()?;
        let memory_reader = ctx.memory_reader()?;
        let _ = ctx.event_publisher()?;

        let persistence = MemoryPersistence::new(store);
        let config = persistence.load_config().await?;
        let cues = persistence.list_cues(ACTIVE_CUES_LIMIT).await?;
        let facts = memory_reader.list_facts(None).await.unwrap_or_default();
        let tombstones = memory_reader.list_tombstones().await.unwrap_or_default();
        let today = today_for_ctx(ctx);
        let index = FactIndex::build(collect_eligible_facts(&facts, &today), &today);

        {
            let mut guard = self
                .inner
                .hot_cache
                .write()
                .unwrap_or_else(PoisonError::into_inner);
            guard.config = config;
            guard.cues = cues;
            guard.facts = index;
            guard.tombstones = tombstones;
        }

        drop(self.inner.ctx.set(ctx.clone()));
        drop(self.inner.persistence.set(persistence));
        Ok(())
    }

    pub(crate) fn is_initialized(&self) -> bool {
        self.inner.persistence.get().is_some()
    }

    pub(crate) fn health(&self) -> PluginHealth {
        if !self.is_initialized() {
            return PluginHealth::degraded("Memory plugin has not completed initialization");
        }
        let frames = self
            .inner
            .stats
            .context_frames_served
            .load(Ordering::Relaxed);
        let turns = self.inner.stats.turns_observed.load(Ordering::Relaxed);
        let searches = self.inner.stats.searches_observed.load(Ordering::Relaxed);
        let mut health = PluginHealth::healthy();
        health.message = Some(format!(
            "Memory ready (context_frames={frames}, turns={turns}, searches={searches})"
        ));
        health
    }

    fn require_ctx(&self) -> Result<&PluginContext, PluginError> {
        self.inner.ctx.get().ok_or_else(|| {
            PluginError::Internal("memory plugin has not been initialized".to_owned())
        })
    }

    fn require_persistence(&self) -> Result<&MemoryPersistence, PluginError> {
        self.inner.persistence.get().ok_or_else(|| {
            PluginError::Internal("memory persistence has not been initialized".to_owned())
        })
    }

    fn now_secs(&self) -> i64 {
        self.inner.ctx.get().map_or_else(
            || jiff::Timestamp::now().as_second(),
            |c| c.clock().now().as_second(),
        )
    }

    fn today(&self) -> String {
        self.inner
            .ctx
            .get()
            .map_or_else(|| "1970-01-01".to_owned(), today_for_ctx)
    }

    fn next_id(&self, prefix: &str) -> String {
        let seq = self.inner.stats.seq.fetch_add(1, Ordering::Relaxed) + 1;
        let now_ms = self
            .inner
            .ctx
            .get()
            .map_or_else(jiff::Timestamp::now, |c| c.clock().now())
            .as_millisecond();
        format!("{prefix}-{now_ms}-{seq}")
    }

    fn emit_event(&self, topic: &str, payload: Value) {
        if let Some(ctx) = self.inner.ctx.get()
            && let Ok(publisher) = ctx.event_publisher()
            && let Err(err) = publisher.publish(topic, payload)
        {
            tracing::warn!(%err, topic, "failed publishing memory plugin event");
        }
    }

    async fn refresh_hot_facts(&self) {
        let Some(ctx) = self.inner.ctx.get() else {
            return;
        };
        let Ok(reader) = ctx.memory_reader() else {
            return;
        };
        if let Ok(facts) = reader.list_facts(None).await {
            let today = today_for_ctx(ctx);
            let index = FactIndex::build(collect_eligible_facts(&facts, &today), &today);
            let mut guard = self
                .inner
                .hot_cache
                .write()
                .unwrap_or_else(PoisonError::into_inner);
            guard.facts = index;
        }
    }

    // ---- Kernel shim coordination helpers ----

    pub(crate) fn notify_fact_upserted(&self, fact: Fact) {
        let today = self.today();
        let is_eligible = eligible(&fact, &today);
        let mut guard = self
            .inner
            .hot_cache
            .write()
            .unwrap_or_else(PoisonError::into_inner);
        if guard.facts.day().is_empty() {
            guard.facts = FactIndex::build(Vec::new(), &today);
        }
        guard.facts.upsert(fact, is_eligible);
    }

    pub(crate) fn notify_fact_removed(&self, fact_id: &str) {
        let mut guard = self
            .inner
            .hot_cache
            .write()
            .unwrap_or_else(PoisonError::into_inner);
        guard.facts.remove(fact_id);
    }

    pub(crate) async fn on_fact_forgotten(&self, fact_id: &str, tombstone: &Tombstone) {
        self.notify_fact_removed(fact_id);
        self.inner
            .hot_cache
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .tombstones
            .push(tombstone.clone());
        if let Some(store) = self.inner.persistence.get() {
            let mut purged_cues = Vec::new();
            match store.delete_cues_matching_forget(fact_id, tombstone).await {
                Ok(removed) => {
                    if !removed.is_empty() {
                        let mut guard = self
                            .inner
                            .hot_cache
                            .write()
                            .unwrap_or_else(PoisonError::into_inner);
                        guard.cues.retain(|cue| !removed.contains(&cue.cue_id));
                        purged_cues = removed;
                    }
                }
                Err(err) => {
                    tracing::warn!(%err, fact_id, "failed purging memory cues on forget");
                }
            }
            let purged_observations = match store
                .delete_observations_matching_forget(tombstone)
                .await
            {
                Ok(count) => count,
                Err(err) => {
                    tracing::warn!(%err, fact_id, "failed purging memory observations on forget");
                    0
                }
            };
            let purged_snapshots = match store
                .delete_profile_snapshots_matching_forget(tombstone)
                .await
            {
                Ok(count) => count,
                Err(err) => {
                    tracing::warn!(
                        %err,
                        fact_id,
                        "failed purging memory profile snapshots on forget"
                    );
                    0
                }
            };
            if !purged_cues.is_empty() || purged_observations > 0 || purged_snapshots > 0 {
                self.emit_event(
                    "cues_purged",
                    json!({
                        "factId": fact_id,
                        "removedCueIds": purged_cues,
                        "removedObservations": purged_observations,
                        "removedSnapshots": purged_snapshots,
                    }),
                );
            }
        }
    }

    pub(crate) fn record_search_observed(&self) {
        self.inner
            .stats
            .searches_observed
            .fetch_add(1, Ordering::Relaxed);
    }

    // ---- Microkernel lifecycle hooks ----

    /// The `before_turn_context` hook: the cues, the facts the prompt names, and the past
    /// conversations recall finds for it, all within [`EPISODE_BUDGET`] or so (the facts and
    /// cues are in memory; the search for past conversations is given up past its budget).
    pub(crate) async fn before_turn_context(&self, input: &TurnContextInput) -> Vec<ContextFrame> {
        let config = self
            .inner
            .hot_cache
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .config
            .clone();
        if !config.turn_context_enabled
            || input.remaining_token_budget == 0
            || input.prompt_preview.trim_start().starts_with("Event:")
        {
            return Vec::new();
        }
        let project_name = self.project_name(input).await;
        let episodes = if config.auto_match_episodes {
            self.recall_episodes(input, project_name.as_deref()).await
        } else {
            Vec::new()
        };

        let guard = self
            .inner
            .hot_cache
            .read()
            .unwrap_or_else(PoisonError::into_inner);
        let memory = TurnMemory {
            cues: &guard.cues,
            facts: &guard.facts,
            project_name: project_name.as_deref(),
            episodes: &episodes,
        };
        let Some(frame) = build_turn_context_frame(input, &guard.config, &memory) else {
            return Vec::new();
        };
        drop(guard);
        self.inner
            .stats
            .context_frames_served
            .fetch_add(1, Ordering::Relaxed);
        let pushed = episodes
            .iter()
            .filter(|episode| frame.content.contains(&episode.snippet))
            .count();
        self.inner
            .stats
            .episodes_pushed
            .fetch_add(u64::try_from(pushed).unwrap_or(0), Ordering::Relaxed);
        vec![frame]
    }

    /// The name of the project whose room the turn is in, if any (and known in time).
    async fn project_name(&self, input: &TurnContextInput) -> Option<String> {
        let id = input.project?;
        let reader = self.inner.ctx.get()?.memory_reader().ok()?;
        tokio::time::timeout(PROJECT_NAME_BUDGET, reader.project_name(id))
            .await
            .ok()?
            .ok()
            .flatten()
            .filter(|name| !name.trim().is_empty())
    }

    /// The pieces of past conversations to give the turn: searched for within
    /// [`EPISODE_BUDGET`] (none past it), without the room's latest messages, judged and
    /// chosen by [`select_episodes`].
    async fn recall_episodes(
        &self,
        input: &TurnContextInput,
        project_name: Option<&str>,
    ) -> Vec<PushedEpisode> {
        let Some(ctx) = self.inner.ctx.get() else {
            return Vec::new();
        };
        let Some(terms) = episode_terms(&input.prompt_preview, project_name) else {
            return Vec::new();
        };
        let Ok(reader) = ctx.memory_reader() else {
            return Vec::new();
        };
        let query = EpisodeQuery {
            query: terms.query.clone(),
            limit: EPISODE_CANDIDATES.max(MAX_PUSHED_EPISODES),
            sources: EPISODE_SOURCES
                .iter()
                .map(|kind| (*kind).to_owned())
                .collect(),
            budget: EPISODE_BUDGET,
            embed_budget: EPISODE_EMBED_BUDGET,
        };
        let recent = async {
            match ctx.turn_reader() {
                Ok(turns) => turns
                    .recent_messages(input.room, RECENT_MESSAGES_EXCLUDED)
                    .await
                    .unwrap_or_default(),
                Err(_) => Vec::new(),
            }
        };
        let started = Instant::now();
        let searched = tokio::time::timeout(
            EPISODE_BUDGET,
            futures_util::future::join(reader.search_episodes(&query), recent),
        )
        .await;
        let (found, recent) = match searched {
            Ok((Ok(found), recent)) => (found, recent),
            Ok((Err(err), _)) => {
                tracing::debug!(%err, "memory: past conversations could not be searched");
                return Vec::new();
            }
            Err(_) => {
                tracing::debug!(
                    elapsed_ms = started.elapsed().as_millis(),
                    "memory: the search for past conversations ran out of time"
                );
                return Vec::new();
            }
        };
        let mut recent: HashSet<i64> = recent.iter().map(|message| message.id.get()).collect();
        recent.insert(input.message_id.get());
        let tombstones = self
            .inner
            .hot_cache
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .tombstones
            .clone();
        select_episodes(&found, &terms.words, &recent, &tombstones, ctx.time_zone())
    }

    pub(crate) async fn after_turn(&self, event: &TurnCompletedEvent) -> Result<(), PluginError> {
        self.inner
            .stats
            .turns_observed
            .fetch_add(1, Ordering::Relaxed);
        let Some(store) = self.inner.persistence.get() else {
            return Ok(());
        };
        let Some(ctx) = self.inner.ctx.get() else {
            return Ok(());
        };

        let enabled = self
            .inner
            .hot_cache
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .config
            .after_turn_learning_enabled;
        if !enabled {
            return Ok(());
        }

        self.refresh_hot_facts().await;

        let recent_turns = ctx
            .turn_reader()?
            .recent_messages(event.room, 4)
            .await
            .unwrap_or_default();
        let prompt_msg = recent_turns
            .iter()
            .rev()
            .find(|m| m.id == event.prompt_message_id);
        let correction_like = prompt_msg
            .filter(|m| m.author == "owner")
            .is_some_and(|m| sounds_like_correction(&m.text));

        let now = event.completed_at.as_second();
        if correction_like {
            let prompt_text = prompt_msg.map_or("", |m| m.text.as_str());
            let obs = MemoryObservationView {
                observation_id: self.next_id("obs-learn"),
                kind: "turn_learning".to_owned(),
                room_id: Some(event.room.get()),
                task_id: None,
                summary: format!(
                    "Detected correction-like owner message: {}",
                    cut(prompt_text.trim(), 160)
                ),
                created_at: now,
            };
            store
                .insert_observation(
                    &obs,
                    &json!({
                        "promptMessageId": event.prompt_message_id.get(),
                        "outcome": event.outcome,
                    }),
                )
                .await?;
            self.emit_event(
                "learning_signal",
                json!({
                    "roomId": event.room.get(),
                    "observationId": obs.observation_id,
                    "summary": obs.summary,
                }),
            );
        } else if event.outcome == TurnOutcome::Replied {
            let preview = event
                .reply_preview
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map_or("Turn settled with reply", |s| cut(s, 140));
            let obs = MemoryObservationView {
                observation_id: self.next_id("obs-turn"),
                kind: "turn_observed".to_owned(),
                room_id: Some(event.room.get()),
                task_id: None,
                summary: format!("{preview} (tools={})", event.tool_count),
                created_at: now,
            };
            store
                .insert_observation(
                    &obs,
                    &json!({
                        "promptMessageId": event.prompt_message_id.get(),
                        "toolCount": event.tool_count,
                    }),
                )
                .await?;
        }
        Ok(())
    }

    pub(crate) async fn on_task_event(
        &self,
        event: &TaskLifecycleEvent,
    ) -> Result<(), PluginError> {
        self.inner
            .stats
            .task_events_observed
            .fetch_add(1, Ordering::Relaxed);
        let Some(store) = self.inner.persistence.get() else {
            return Ok(());
        };
        let label = match event.kind {
            TaskLifecycleKind::Created => "Task created",
            TaskLifecycleKind::Done => "Task completed",
            _ => return Ok(()),
        };
        let title = event.title.as_deref().unwrap_or("Untitled task");
        let obs = MemoryObservationView {
            observation_id: self.next_id("obs-task"),
            kind: "task_event".to_owned(),
            room_id: None,
            task_id: Some(event.task_id.get()),
            summary: format!("{label}: {}", cut(title, 160)),
            created_at: event.occurred_at.as_second(),
        };
        store
            .insert_observation(
                &obs,
                &json!({
                    "kind": event.kind,
                    "status": event.status.map(opensecond_core::task::Status::as_str),
                }),
            )
            .await
    }

    pub(crate) async fn on_signal_event(&self, event: &SignalEvent) -> Result<(), PluginError> {
        self.inner
            .stats
            .signal_events_observed
            .fetch_add(1, Ordering::Relaxed);
        let Some(store) = self.inner.persistence.get() else {
            return Ok(());
        };
        let enabled = self
            .inner
            .hot_cache
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .config
            .signal_observation_enabled;
        if !enabled {
            return Ok(());
        }
        if event.source == "fact" {
            self.refresh_hot_facts().await;
        }
        let noteworthy = event.urgency >= SignalUrgency::High
            || matches!(
                event.source.as_str(),
                "fact" | "wake" | "messaging:important"
            );
        if !noteworthy {
            return Ok(());
        }
        let obs = MemoryObservationView {
            observation_id: self.next_id("obs-signal"),
            kind: "signal_event".to_owned(),
            room_id: event.room.map(opensecond_core::RoomId::get),
            task_id: None,
            summary: format!(
                "[{}:{}] {}",
                event.source,
                event.kind,
                cut(&event.summary, 160)
            ),
            created_at: event.timestamp.as_second(),
        };
        store
            .insert_observation(
                &obs,
                &json!({
                    "signalId": event.id,
                    "urgency": event.urgency,
                }),
            )
            .await
    }

    // ---- HTTP & MCP operations ----

    pub(crate) async fn summary(&self) -> Result<MemorySummaryResponse, MemoryOpError> {
        let store = self.require_persistence()?;
        let ctx = self.require_ctx()?;
        let config = store.load_config().await?;
        let memory = ctx.memory_reader()?;
        let snapshot: MemorySnapshot = memory.snapshot().await.unwrap_or_default();
        let facts = memory.list_facts(None).await.unwrap_or_default();
        let lessons = memory.list_lessons().await.unwrap_or_default();
        let tombstones = memory.list_tombstones().await.unwrap_or_default();
        let recall_stats: RecallIndexStats = memory.recall_stats().await.unwrap_or_default();

        let today = today_for_ctx(ctx);
        let profile_render = build_profile(&facts, &today);
        let active_cues = store.list_cues(ACTIVE_CUES_LIMIT).await?;
        let recent_observations = store
            .list_observations(None, RECENT_OBSERVATIONS_LIMIT)
            .await?;
        let observations_count = store.count_observations().await?;

        {
            let mut guard = self
                .inner
                .hot_cache
                .write()
                .unwrap_or_else(PoisonError::into_inner);
            guard.config = config.clone();
            guard.cues.clone_from(&active_cues);
            guard.facts = FactIndex::build(collect_eligible_facts(&facts, &today), &today);
            guard.tombstones.clone_from(&tombstones);
        }

        Ok(MemorySummaryResponse {
            plugin_id: MEMORY_PLUGIN_ID.to_owned(),
            config,
            facts: summarize_facts(&facts, tombstones.len()),
            learning: summarize_learning(
                lessons.len(),
                snapshot.trials.len(),
                snapshot.recent_corrections.len(),
                snapshot.untriaged_candidates.len(),
            ),
            recall: MemoryRecallStatsView {
                indexed_docs: recall_stats.indexed_docs,
                embedded_docs: recall_stats.embedded_docs,
                has_embedder: recall_stats.has_embedder,
                embed_model: recall_stats.embed_model,
            },
            profile: MemoryProfilePreviewView {
                day: today,
                estimated_tokens: profile_render.estimated_tokens,
                eligible_facts: profile_render.eligible_facts,
                markdown: profile_render.body,
            },
            cues_count: active_cues.len(),
            observations_count,
            context_frames_served: self
                .inner
                .stats
                .context_frames_served
                .load(Ordering::Relaxed),
            turns_observed: self.inner.stats.turns_observed.load(Ordering::Relaxed),
            task_events_observed: self
                .inner
                .stats
                .task_events_observed
                .load(Ordering::Relaxed),
            signal_events_observed: self
                .inner
                .stats
                .signal_events_observed
                .load(Ordering::Relaxed),
            searches_observed: self.inner.stats.searches_observed.load(Ordering::Relaxed),
            episodes_pushed: self.inner.stats.episodes_pushed.load(Ordering::Relaxed),
            active_cues,
            recent_observations,
        })
    }

    pub(crate) async fn profile_view(
        &self,
        query: MemoryProfileQuery,
    ) -> Result<MemoryProfileResponse, MemoryOpError> {
        let store = self.require_persistence()?;
        let ctx = self.require_ctx()?;
        let facts = ctx
            .memory_reader()?
            .list_facts(None)
            .await
            .unwrap_or_default();
        let today = today_for_ctx(ctx);
        let rendered = build_prompt_profile(&facts, query.project.as_deref(), &today);
        let snapshot_id = if query.persist_snapshot.unwrap_or(false) {
            let id = self.next_id("profile");
            store
                .insert_profile_snapshot(
                    &id,
                    &today,
                    rendered.profile.eligible_facts,
                    rendered.profile.estimated_tokens,
                    &rendered.profile.file_markdown,
                    self.now_secs(),
                )
                .await?;
            self.emit_event(
                "profile_snapshot_saved",
                json!({ "snapshotId": id, "day": today }),
            );
            Some(id)
        } else {
            None
        };
        Ok(MemoryProfileResponse {
            day: today,
            estimated_tokens: rendered.profile.estimated_tokens,
            eligible_facts: rendered.profile.eligible_facts,
            profile_markdown: rendered.profile.body,
            project_slice: rendered.project_slice,
            prompt_section: rendered.prompt_section,
            snapshot_id,
        })
    }

    pub(crate) async fn search_recall(
        &self,
        req: MemoryRecallSearchRequest,
    ) -> Result<MemoryRecallSearchResponse, MemoryOpError> {
        let ctx = self.require_ctx()?;
        let query_text = req.query.trim();
        if query_text.is_empty() {
            return Err(MemoryOpError::BadRequest(
                "query cannot be blank".to_owned(),
            ));
        }
        if let Some(src) = req.source.as_deref().map(str::trim)
            && !recall_source::ALL.contains(&src)
        {
            return Err(MemoryOpError::BadRequest(format!(
                "source must be one of {}",
                recall_source::ALL.join(", ")
            )));
        }
        let since = match req.since.as_deref() {
            Some(raw) => Some(read_bound(raw).ok_or_else(|| {
                MemoryOpError::BadRequest(format!("invalid 'since' timestamp or date: {raw}"))
            })?),
            None => None,
        };
        let until = match req.until.as_deref() {
            Some(raw) => Some(read_bound(raw).ok_or_else(|| {
                MemoryOpError::BadRequest(format!("invalid 'until' timestamp or date: {raw}"))
            })?),
            None => None,
        };
        let filter = Filter {
            source: req.source.map(|s| s.trim().to_owned()),
            since,
            until,
            without_notes: req.without_notes.unwrap_or(false),
            room: req.room_id.map(opensecond_core::RoomId::new),
        };
        let limit = req.limit.unwrap_or(8).clamp(1, 30);
        let started = Instant::now();
        let found = ctx
            .memory_reader()?
            .search_recall(query_text, limit, &filter)
            .await?;
        let latency_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
        Ok(format_search_response(query_text, found, latency_ms))
    }

    pub(crate) async fn update_config(
        &self,
        req: MemoryConfigUpdateRequest,
    ) -> Result<MemoryConfigView, MemoryOpError> {
        let store = self.require_persistence()?;
        if let Some(enabled) = req.turn_context_enabled {
            store.set_turn_context_enabled(enabled).await?;
        }
        if let Some(enabled) = req.after_turn_learning_enabled {
            store.set_after_turn_learning_enabled(enabled).await?;
        }
        if let Some(enabled) = req.signal_observation_enabled {
            store.set_signal_observation_enabled(enabled).await?;
        }
        if let Some(enabled) = req.auto_match_facts {
            store.set_auto_match_facts(enabled).await?;
        }
        if let Some(enabled) = req.auto_match_episodes {
            store.set_auto_match_episodes(enabled).await?;
        }
        if let Some(budget) = req.context_token_budget {
            store.set_context_token_budget(budget).await?;
        }
        let updated = store.load_config().await?;
        {
            let mut guard = self
                .inner
                .hot_cache
                .write()
                .unwrap_or_else(PoisonError::into_inner);
            guard.config = updated.clone();
        }
        self.emit_event(
            "config_updated",
            serde_json::to_value(&updated).unwrap_or(Value::Null),
        );
        Ok(updated)
    }

    pub(crate) async fn mutate_cue(
        &self,
        req: MemoryCueActionRequest,
    ) -> Result<MemorySummaryResponse, MemoryOpError> {
        let store = self.require_persistence()?;
        let now = self.now_secs();
        match req.action.trim() {
            "upsert" => {
                let title = req
                    .title
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        MemoryOpError::BadRequest(
                            "title is required for action 'upsert'".to_owned(),
                        )
                    })?
                    .to_owned();
                let content = req
                    .content
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        MemoryOpError::BadRequest(
                            "content is required for action 'upsert'".to_owned(),
                        )
                    })?
                    .to_owned();
                let cue_id = req
                    .cue_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map_or_else(|| self.next_id("cue"), str::to_owned);
                let existing = store.get_cue(&cue_id).await?;
                let cue = MemoryCueView {
                    cue_id: cue_id.clone(),
                    title,
                    content,
                    fact_id: req.fact_id,
                    room_id: req.room_id,
                    priority: req.priority.unwrap_or(80),
                    include_in_context: req.include_in_context.unwrap_or(true),
                    source: existing
                        .as_ref()
                        .map_or_else(|| "manual".to_owned(), |c| c.source.clone()),
                    created_at: existing.as_ref().map_or(now, |c| c.created_at),
                    updated_at: now,
                };
                store.upsert_cue(&cue).await?;
                self.emit_event(
                    "cue_upserted",
                    json!({ "cueId": cue_id, "priority": cue.priority }),
                );
            }
            "delete" => {
                let cue_id = req
                    .cue_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        MemoryOpError::BadRequest(
                            "cueId is required for action 'delete'".to_owned(),
                        )
                    })?;
                let affected = store.delete_cue(cue_id).await?;
                if affected == 0 {
                    return Err(MemoryOpError::NotFound(format!(
                        "memory cue '{cue_id}' not found"
                    )));
                }
                self.emit_event("cue_deleted", json!({ "cueId": cue_id }));
            }
            other => {
                return Err(MemoryOpError::BadRequest(format!(
                    "unsupported cue action '{other}'; expected upsert or delete"
                )));
            }
        }
        self.summary().await
    }

    pub(crate) async fn list_observations(
        &self,
        query: MemoryObservationsQuery,
    ) -> Result<MemoryObservationsResponse, MemoryOpError> {
        let store = self.require_persistence()?;
        let limit = query.limit.unwrap_or(RECENT_OBSERVATIONS_LIMIT);
        let observations = store
            .list_observations(query.kind.as_deref(), limit)
            .await?;
        Ok(MemoryObservationsResponse { observations })
    }
}

fn today_for_ctx(ctx: &PluginContext) -> String {
    ctx.clock()
        .now()
        .to_zoned_datetime(ctx.time_zone().clone())
        .date()
        .to_string()
}
