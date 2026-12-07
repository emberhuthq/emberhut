//! Stateful coordinator for `PartiesPlugin` over `PluginStoreHandle`, read-only
//! `PartiesReader`, zero-I/O `before_turn_context` cache, and `KernelEventPublisher`.

use std::borrow::Cow;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock, PoisonError, RwLock};

use emberhut_api::party::PartyDefaults;
use emberhut_core::PartyId;
use emberhut_core::party::{self, Party, PartyStatus};
use emberhut_plugin_sdk::{
    ContextFrame, PluginContext, PluginError, PluginHealth, TurnCompletedEvent, TurnContextInput,
};
use serde_json::{Value, json};

use crate::PARTIES_PLUGIN_ID;
use crate::dto::{
    PartiesActivityQuery, PartiesActivityResponse, PartiesConfigUpdateRequest, PartiesConfigView,
    PartiesCountsView, PartiesSummaryResponse, PartyActivityView, PartyPresetActionRequest,
    PartyPresetView, PartySnapshotItem,
};
use crate::orchestration::LIST_LIMIT;
use crate::store::PartiesPersistence;

const PRESETS_LIMIT: usize = 50;
const RECENT_ACTIVITY_LIMIT: usize = 15;
const RECENT_PARTIES_LIMIT: usize = 10;

#[derive(Debug)]
pub(crate) enum PartiesOpError {
    NotFound(String),
    BadRequest(String),
    Internal(PluginError),
}

impl From<PluginError> for PartiesOpError {
    fn from(err: PluginError) -> Self {
        Self::Internal(err)
    }
}

#[derive(Debug)]
struct PartiesHotCache {
    config: PartiesConfigView,
    active_parties: Vec<PartySnapshotItem>,
}

impl Default for PartiesHotCache {
    fn default() -> Self {
        Self {
            config: PartiesConfigView {
                turn_context_enabled: true,
                default_max_turns: party::DEFAULT_MAX_TURNS,
                default_max_tokens: party::DEFAULT_MAX_TOKENS,
                default_model: party::DEFAULT_MODEL.to_owned(),
            },
            active_parties: Vec::new(),
        }
    }
}

#[derive(Debug, Default)]
struct PartiesStats {
    seq: AtomicU64,
    context_frames_served: AtomicU64,
    turns_observed: AtomicU64,
}

#[derive(Debug)]
struct PartiesServiceInner {
    ctx: OnceLock<PluginContext>,
    persistence: OnceLock<PartiesPersistence>,
    hot_cache: RwLock<PartiesHotCache>,
    stats: PartiesStats,
}

/// Shared coordinator backing `PartiesPlugin` hooks, HTTP routes, MCP tools, and kernel shims.
#[derive(Clone, Debug)]
pub(crate) struct PartiesPluginService {
    inner: Arc<PartiesServiceInner>,
}

impl Default for PartiesPluginService {
    fn default() -> Self {
        Self::new()
    }
}

impl PartiesPluginService {
    pub(crate) fn new() -> Self {
        Self {
            inner: Arc::new(PartiesServiceInner {
                ctx: OnceLock::new(),
                persistence: OnceLock::new(),
                hot_cache: RwLock::new(PartiesHotCache::default()),
                stats: PartiesStats::default(),
            }),
        }
    }

    pub(crate) async fn init(&self, ctx: &PluginContext) -> Result<(), PluginError> {
        let store = ctx.plugin_store()?.clone();
        let reader = ctx.parties_reader()?;
        let _ = ctx.event_publisher()?;

        let persistence = PartiesPersistence::new(store);
        let config = persistence.load_config().await?;
        let parties = reader.list_parties(LIST_LIMIT).await.unwrap_or_default();
        let active: Vec<PartySnapshotItem> = parties
            .iter()
            .filter(|(p, _)| p.status == PartyStatus::Running)
            .map(|(p, _)| snapshot_item(p))
            .collect();

        {
            let mut guard = self
                .inner
                .hot_cache
                .write()
                .unwrap_or_else(PoisonError::into_inner);
            guard.config = config;
            guard.active_parties = active;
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
            return PluginHealth::degraded("Parties plugin has not completed initialization");
        }
        let active = self
            .inner
            .hot_cache
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .active_parties
            .len();
        let frames = self
            .inner
            .stats
            .context_frames_served
            .load(Ordering::Relaxed);
        let turns = self.inner.stats.turns_observed.load(Ordering::Relaxed);
        let mut health = PluginHealth::healthy();
        health.message = Some(format!(
            "Parties ready (active={active}, context_frames={frames}, turns={turns})"
        ));
        health
    }

    fn require_ctx(&self) -> Result<&PluginContext, PluginError> {
        self.inner.ctx.get().ok_or_else(|| {
            PluginError::Internal("parties plugin has not been initialized".to_owned())
        })
    }

    fn require_persistence(&self) -> Result<&PartiesPersistence, PluginError> {
        self.inner.persistence.get().ok_or_else(|| {
            PluginError::Internal("parties persistence has not been initialized".to_owned())
        })
    }

    fn now_secs(&self) -> i64 {
        self.inner.ctx.get().map_or_else(
            || jiff::Timestamp::now().as_second(),
            |c| c.clock().now().as_second(),
        )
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
            tracing::warn!(%err, topic, "failed publishing parties plugin event");
        }
    }

    // ---- Kernel shim coordination helpers ----

    pub(crate) fn defaults_override(&self) -> PartyDefaults {
        let guard = self
            .inner
            .hot_cache
            .read()
            .unwrap_or_else(PoisonError::into_inner);
        PartyDefaults {
            max_turns: guard.config.default_max_turns,
            max_tokens: guard.config.default_max_tokens,
            model: guard.config.default_model.clone(),
        }
    }

    pub(crate) fn notify_party_snapshot(&self, party: &Party) {
        let mut guard = self
            .inner
            .hot_cache
            .write()
            .unwrap_or_else(PoisonError::into_inner);
        guard.active_parties.retain(|p| p.id != party.id.get());
        if party.status == PartyStatus::Running {
            guard.active_parties.push(snapshot_item(party));
        }
    }

    pub(crate) fn notify_party_deleted(&self, id: PartyId) {
        let mut guard = self
            .inner
            .hot_cache
            .write()
            .unwrap_or_else(PoisonError::into_inner);
        guard.active_parties.retain(|p| p.id != id.get());
    }

    pub(crate) async fn record_lifecycle_event(
        &self,
        party_id: i64,
        kind: &str,
        title: &str,
        detail: &str,
    ) {
        if let Some(store) = self.inner.persistence.get() {
            let entry = PartyActivityView {
                activity_id: self.next_id("party"),
                party_id,
                kind: kind.to_owned(),
                title: title.to_owned(),
                detail: detail.to_owned(),
                created_at: self.now_secs(),
            };
            if let Err(err) = store.insert_activity(&entry).await {
                tracing::warn!(%err, party_id, kind, "failed persisting party activity row");
            }
        }
        self.emit_event(
            "party_activity",
            json!({
                "partyId": party_id,
                "kind": kind,
                "title": title,
                "detail": detail,
            }),
        );
    }

    // ---- Microkernel lifecycle hooks ----

    /// Zero-I/O in-memory `before_turn_context` hook (strictly sub-millisecond).
    pub(crate) fn before_turn_context_sync(&self, input: &TurnContextInput) -> Vec<ContextFrame> {
        if input.remaining_token_budget == 0 {
            return Vec::new();
        }
        let guard = self
            .inner
            .hot_cache
            .read()
            .unwrap_or_else(PoisonError::into_inner);
        if !guard.config.turn_context_enabled || guard.active_parties.is_empty() {
            return Vec::new();
        }
        let mut lines = vec!["Active multi-persona parties running now:".to_owned()];
        for p in guard.active_parties.iter().take(4) {
            lines.push(format!(
                "- Party #{}: \"{}\" ({}/{} turns)",
                p.id, p.title, p.turns, p.max_turns
            ));
        }
        drop(guard);

        let content = fit_text_to_budget(&lines.join("\n"), input.remaining_token_budget);
        if content.is_empty() {
            return Vec::new();
        }
        let estimated_tokens = estimate_tokens(&content);
        if estimated_tokens > input.remaining_token_budget {
            return Vec::new();
        }
        self.inner
            .stats
            .context_frames_served
            .fetch_add(1, Ordering::Relaxed);
        vec![ContextFrame {
            id: "parties-active".to_owned(),
            source_plugin: Cow::Borrowed(PARTIES_PLUGIN_ID),
            priority: 45,
            estimated_tokens,
            content,
            ttl_turns: 1,
        }]
    }

    pub(crate) fn after_turn_sync(&self, _event: &TurnCompletedEvent) {
        self.inner
            .stats
            .turns_observed
            .fetch_add(1, Ordering::Relaxed);
    }

    // ---- API & Tool operations ----

    pub(crate) async fn summary(&self) -> Result<PartiesSummaryResponse, PartiesOpError> {
        let ctx = self.require_ctx()?;
        let store = self.require_persistence()?;
        let reader = ctx.parties_reader()?;

        let parties = reader.list_parties(LIST_LIMIT).await?;
        let mut counts = PartiesCountsView::default();
        let mut active_parties = Vec::new();
        let mut recent_parties = Vec::new();

        for (idx, (party, _)) in parties.iter().enumerate() {
            counts.total += 1;
            match party.status {
                PartyStatus::Running => {
                    counts.running += 1;
                    active_parties.push(snapshot_item(party));
                }
                PartyStatus::Paused => counts.paused += 1,
                PartyStatus::Done => counts.done += 1,
                PartyStatus::Stopped => counts.stopped += 1,
            }
            counts.total_tokens = counts.total_tokens.saturating_add(party.tokens);
            counts.total_cost += party.cost;
            if idx < RECENT_PARTIES_LIMIT {
                recent_parties.push(snapshot_item(party));
            }
        }
        counts.total_cost = (counts.total_cost * 10_000.0).round() / 10_000.0;

        {
            let mut guard = self
                .inner
                .hot_cache
                .write()
                .unwrap_or_else(PoisonError::into_inner);
            guard.active_parties.clone_from(&active_parties);
        }

        let config = store.load_config().await?;
        let custom_presets = store.list_presets(PRESETS_LIMIT).await?;
        let recent_activity = store.list_activity(RECENT_ACTIVITY_LIMIT).await?;
        let activity_count = store.count_activity().await?;

        Ok(PartiesSummaryResponse {
            plugin_id: PARTIES_PLUGIN_ID.to_owned(),
            config,
            counts,
            presets_count: custom_presets.len(),
            activity_count,
            context_frames_served: self
                .inner
                .stats
                .context_frames_served
                .load(Ordering::Relaxed),
            turns_observed: self.inner.stats.turns_observed.load(Ordering::Relaxed),
            active_parties,
            recent_parties,
            custom_presets,
            recent_activity,
        })
    }

    pub(crate) async fn update_config(
        &self,
        req: PartiesConfigUpdateRequest,
    ) -> Result<PartiesConfigView, PartiesOpError> {
        let store = self.require_persistence()?;
        if let Some(enabled) = req.turn_context_enabled {
            store.set_turn_context_enabled(enabled).await?;
        }
        if let Some(turns) = req.default_max_turns {
            store.set_default_max_turns(turns).await?;
        }
        if let Some(tokens) = req.default_max_tokens {
            store.set_default_max_tokens(tokens).await?;
        }
        if let Some(model) = req.default_model.as_deref() {
            let trimmed = model.trim();
            if !party::MODELS.iter().any(|m| m.id == trimmed) {
                return Err(PartiesOpError::BadRequest(format!(
                    "unknown party model '{trimmed}'"
                )));
            }
            store.set_default_model(trimmed).await?;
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

    pub(crate) async fn mutate_preset(
        &self,
        req: PartyPresetActionRequest,
    ) -> Result<PartiesSummaryResponse, PartiesOpError> {
        let store = self.require_persistence()?;
        match req.action.trim().to_ascii_lowercase().as_str() {
            "upsert" => {
                let name = req
                    .name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        PartiesOpError::BadRequest("name is required for upsert".to_owned())
                    })?
                    .to_owned();
                let role = req
                    .role
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        PartiesOpError::BadRequest("role is required for upsert".to_owned())
                    })?
                    .to_owned();
                let preset_id = req
                    .preset_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map_or_else(|| self.next_id("preset"), str::to_owned);
                let existing = store.get_preset(&preset_id).await?;
                let default_model = self.defaults_override().model;
                let model = match req
                    .model
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    Some(m) => {
                        if !party::MODELS.iter().any(|known| known.id == m) {
                            return Err(PartiesOpError::BadRequest(format!(
                                "unknown party model '{m}'"
                            )));
                        }
                        m.to_owned()
                    }
                    None => default_model,
                };
                let now = self.now_secs();
                let preset = PartyPresetView {
                    preset_id: preset_id.clone(),
                    name,
                    role,
                    model,
                    color: req.color.as_deref().map_or_default(str::trim).to_owned(),
                    created_at: existing.map_or(now, |p| p.created_at),
                    updated_at: now,
                };
                store.upsert_preset(&preset).await?;
                self.emit_event(
                    "preset_upserted",
                    json!({ "presetId": preset_id, "name": preset.name }),
                );
            }
            "delete" => {
                let preset_id = req
                    .preset_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        PartiesOpError::BadRequest("presetId is required for delete".to_owned())
                    })?;
                let removed = store.delete_preset(preset_id).await?;
                if removed == 0 {
                    return Err(PartiesOpError::NotFound(format!(
                        "no preset with id '{preset_id}'"
                    )));
                }
                self.emit_event("preset_deleted", json!({ "presetId": preset_id }));
            }
            other => {
                return Err(PartiesOpError::BadRequest(format!(
                    "unsupported preset action '{other}' (expected upsert or delete)"
                )));
            }
        }
        self.summary().await
    }

    pub(crate) async fn list_activity(
        &self,
        query: PartiesActivityQuery,
    ) -> Result<PartiesActivityResponse, PartiesOpError> {
        let store = self.require_persistence()?;
        let limit = query.limit.unwrap_or(25).clamp(1, 100);
        let activity = store.list_activity(limit).await?;
        Ok(PartiesActivityResponse { activity })
    }
}

fn snapshot_item(p: &Party) -> PartySnapshotItem {
    PartySnapshotItem {
        id: p.id.get(),
        title: p.title.clone(),
        status: p.status.as_str().to_owned(),
        turns: p.turns,
        max_turns: p.max_turns,
        tokens: p.tokens,
        cost: (p.cost * 10_000.0).round() / 10_000.0,
        persona_count: p.personas.len(),
    }
}

fn estimate_tokens(text: &str) -> u32 {
    let chars = u32::try_from(text.chars().count()).unwrap_or(u32::MAX);
    chars.saturating_add(3) / 4
}

fn fit_text_to_budget(text: &str, max_tokens: u32) -> String {
    let max_chars = usize::try_from(max_tokens.saturating_mul(4)).unwrap_or(usize::MAX);
    if text.chars().count() <= max_chars {
        return text.to_owned();
    }
    if max_chars <= 3 {
        return String::new();
    }
    let mut out: String = text.chars().take(max_chars - 3).collect();
    out.push_str("...");
    out
}
