//! Internal model catalog, engine availability tracking, and room/default model resolution.
//!
//! Rooms resolve their effective model from per-room [`crate::services::picker::RoomPick`]
//! settings (walking ancestor rooms) and fall back to the synced owner preference
//! [`PrefKey::DefaultChatModel`] or the configured startup [`Catalog`]. Engine health tracking
//! (`mark_down` / `mark_up` / `why_down`) lets [`crate::services::acp::engine::EngineSwitch`]
//! fall back across local runtimes when an engine fails mid-turn.

use std::collections::HashMap;
use std::fmt;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use opensecond_api::providers::picker::ModelSelection;
use opensecond_core::message::{Author, NewMessage};
use opensecond_core::providers::DriverKind;
use opensecond_core::tree::RoomTree;
use opensecond_core::{Clock, RoomId};
use opensecond_db::{DbError, MessageStore, PrefKey, PrefStore, RoomStore, SettingStore};
use serde::{Deserialize, Serialize};

use crate::services::claude::ClaudeAssistant;
use crate::services::picker::{RoomPick, pick_key};

/// Internal execution engine behind a chat turn (`claude` CLI or `gemini` ACP).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Provider {
    /// Claude Code CLI (and Anthropic/compatible instances).
    Claude,
    /// ACP agent (`agy acp` / Gemini).
    Gemini,
}

impl Provider {
    /// Lowercase engine identifier (`"claude"` or `"gemini"`).
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Gemini => "gemini",
        }
    }
}

impl fmt::Display for Provider {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Internal model and optional instance/account choice for a room or task turn.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelChoice {
    /// Execution engine.
    pub provider: Provider,
    /// Model id passed to the engine.
    pub model: String,
    /// Preferred instance/account id, when pinned.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
}

/// One configured option in the startup catalog, with current runtime availability.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ModelOption {
    /// Execution engine.
    pub provider: Provider,
    /// Model id.
    pub model: String,
    /// Human-readable label.
    pub label: String,
    /// Configured account/plan names.
    pub accounts: Vec<String>,
    /// Whether this engine is currently marked healthy.
    pub available: bool,
    /// Reason when `available` is `false`.
    pub why: Option<String>,
}

/// Summary row for a room's effective model (used by `opensecond-server model` CLI).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RoomModelStatus {
    /// Room id.
    pub room: RoomId,
    /// Room display name.
    pub name: String,
    /// Human-readable label of the active model.
    pub label: String,
    /// Room's own explicit selection, if set (`None` when inheriting default).
    pub own: Option<ModelChoice>,
    /// Effective active choice.
    pub current: ModelChoice,
}

/// A model that can be chosen, as configured.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CatalogModel {
    /// Who runs it.
    pub provider: Provider,
    /// Its id.
    pub model: String,
    /// Its name for people.
    pub label: String,
}

/// The models that can be chosen, and the accounts or plans each provider runs on.
#[derive(Clone, Debug, Default)]
pub struct Catalog {
    /// The models, the agent CLI's first (its first is the default's fallback).
    pub models: Vec<CatalogModel>,
    /// Each provider's accounts or plans.
    pub accounts: HashMap<Provider, Vec<String>>,
}

impl Catalog {
    /// The catalog of `models` (`ID` or `ID=Label`, comma-separated) for `provider`, added to
    /// this one.
    #[must_use]
    pub fn with(mut self, provider: Provider, models: &[String], accounts: Vec<String>) -> Self {
        for entry in models {
            let (model, label) = match entry.split_once('=') {
                Some((model, label)) => (model.trim().to_owned(), label.trim().to_owned()),
                None => (entry.trim().to_owned(), label_of(entry.trim())),
            };
            if model.is_empty() || self.models.iter().any(|known| known.model == model) {
                continue;
            }
            self.models.push(CatalogModel {
                provider,
                model,
                label,
            });
        }
        self.accounts.insert(provider, accounts);
        self
    }

    fn find(&self, provider: Provider, model: &str) -> Option<&CatalogModel> {
        self.models
            .iter()
            .find(|known| known.provider == provider && known.model == model)
    }

    /// The model of every room when the owner chose none: the first one.
    fn fallback(&self) -> Option<ModelChoice> {
        self.models.first().map(|first| ModelChoice {
            provider: first.provider,
            model: first.model.clone(),
            account: None,
        })
    }
}

/// A model's id as people read it: `claude-opus-5-5[1m]` is "Claude Opus 5.5",
/// `gemini-pro-orchestrator-neon` is "Gemini Neon".
#[must_use]
pub fn label_of(model: &str) -> String {
    let id = model.split('[').next().unwrap_or(model);
    let words: Vec<&str> = id.split('-').collect();
    let title = |word: &str| {
        let mut chars = word.chars();
        chars.next().map_or_else(String::new, |first| {
            first.to_uppercase().chain(chars).collect()
        })
    };
    match words.as_slice() {
        ["claude", family, major, minor] => {
            format!("Claude {} {major}.{minor}", title(family))
        }
        ["gemini", "pro", "orchestrator", flavour] => format!("Gemini {}", title(flavour)),
        ["gemini", "pro", "orchestrator"] => "Gemini Orchestrator".to_owned(),
        _ => words
            .iter()
            .map(|word| title(word))
            .collect::<Vec<_>>()
            .join(" "),
    }
}

/// Why a model change was refused.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum ModelError {
    /// The model isn't one of the options.
    #[error("{0} is not a model that can be chosen")]
    Unknown(String),
    /// The account isn't one the model runs on.
    #[error("{0} is not an account that model runs on")]
    NoAccount(String),
    /// No room has that id.
    #[error("no such room")]
    NoRoom,
    /// The default can't be cleared.
    #[error("the default needs a model")]
    NoDefault,
    /// No model is configured at all.
    #[error("no model is configured")]
    Nothing,
    /// The database failed.
    #[error("database error")]
    Database(#[from] DbError),
}

#[derive(Debug, Default)]
struct Health {
    /// Providers that failed a turn, with why.
    down: HashMap<Provider, String>,
    /// Rooms told so already, for each provider, in this outage.
    told: HashMap<Provider, Vec<RoomId>>,
}

/// Internal room model resolver and runtime engine availability tracker.
#[derive(Clone)]
pub struct EmberModels {
    inner: Arc<Inner>,
}

struct Inner {
    settings: SettingStore,
    prefs: Option<PrefStore>,
    rooms: RoomStore,
    messages: MessageStore,
    clock: Arc<dyn Clock>,
    catalog: Catalog,
    claude: Option<Arc<ClaudeAssistant>>,
    health: Arc<Mutex<Health>>,
}

impl fmt::Debug for EmberModels {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("EmberModels")
            .field("catalog", &self.inner.catalog)
            .finish_non_exhaustive()
    }
}

impl EmberModels {
    /// Builds [`EmberModels`] from `settings`, `rooms`, `messages`, `clock`, `catalog`, and
    /// optional `claude` runtime.
    #[must_use]
    pub fn new(
        settings: SettingStore,
        rooms: RoomStore,
        messages: MessageStore,
        clock: Arc<dyn Clock>,
        catalog: Catalog,
        claude: Option<Arc<ClaudeAssistant>>,
    ) -> Self {
        Self {
            inner: Arc::new(Inner {
                settings,
                prefs: None,
                rooms,
                messages,
                clock,
                catalog,
                claude,
                health: Arc::default(),
            }),
        }
    }

    /// Attaches [`PrefStore`] so `PrefKey::DefaultChatModel` is read and written for defaults.
    #[must_use]
    pub fn with_prefs(self, prefs: PrefStore) -> Self {
        Self {
            inner: Arc::new(Inner {
                settings: self.inner.settings.clone(),
                prefs: Some(prefs),
                rooms: self.inner.rooms.clone(),
                messages: self.inner.messages.clone(),
                clock: Arc::clone(&self.inner.clock),
                catalog: self.inner.catalog.clone(),
                claude: self.inner.claude.clone(),
                health: Arc::clone(&self.inner.health),
            }),
        }
    }

    fn health(&self) -> MutexGuard<'_, Health> {
        self.inner
            .health
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// The models that can be chosen, each with whether it can answer now.
    #[must_use]
    pub fn options(&self) -> Vec<ModelOption> {
        self.inner
            .catalog
            .models
            .iter()
            .map(|known| {
                let why = self.why_down(known.provider);
                ModelOption {
                    provider: known.provider,
                    model: known.model.clone(),
                    label: known.label.clone(),
                    accounts: self
                        .inner
                        .catalog
                        .accounts
                        .get(&known.provider)
                        .cloned()
                        .unwrap_or_default(),
                    available: why.is_none(),
                    why,
                }
            })
            .collect()
    }

    /// Why `provider` can't answer now, if it can't.
    #[must_use]
    pub fn why_down(&self, provider: Provider) -> Option<String> {
        if let Some(why) = self.health().down.get(&provider) {
            return Some(why.clone());
        }
        if provider == Provider::Claude
            && let Some(claude) = &self.inner.claude
        {
            let accounts = opensecond_server_accounts(claude);
            if !accounts.is_empty() && accounts.iter().all(|(_, limit)| limit.is_some()) {
                return Some("Every Claude account is at its limit".to_owned());
            }
        }
        None
    }

    /// Notes that `provider` couldn't take a turn, and why.
    pub fn mark_down(&self, provider: Provider, why: String) {
        self.health().down.insert(provider, why);
    }

    /// Notes that `provider` answered.
    pub fn mark_up(&self, provider: Provider) {
        let mut health = self.health();
        health.down.remove(&provider);
        health.told.remove(&provider);
    }

    /// Whether `room` is to be told now that `provider` is down (once per outage).
    #[must_use]
    pub fn tell_down(&self, provider: Provider, room: RoomId) -> bool {
        let mut health = self.health();
        let told = health.told.entry(provider).or_default();
        if told.contains(&room) {
            return false;
        }
        told.push(room);
        true
    }

    /// A choice's name for people.
    #[must_use]
    pub fn label(&self, choice: &ModelChoice) -> String {
        self.inner
            .catalog
            .find(choice.provider, &choice.model)
            .map_or_else(|| label_of(&choice.model), |known| known.label.clone())
    }

    /// The default chat model: `PrefKey::DefaultChatModel` when set, else the catalog's first.
    ///
    /// # Errors
    ///
    /// [`DbError`] when reading preferences fails.
    pub async fn default(&self) -> Result<Option<ModelChoice>, DbError> {
        if let Some(prefs) = &self.inner.prefs
            && let Some(json) = prefs.get(PrefKey::DefaultChatModel).await?
            && let Ok(sel) = serde_json::from_str::<ModelSelection>(&json)
        {
            return Ok(Some(self.choice_from_selection(&sel)));
        }
        Ok(self.inner.catalog.fallback())
    }

    /// `room`'s effective model now and whether it came from the room's own [`RoomPick`].
    ///
    /// # Errors
    ///
    /// [`DbError`] when reading settings, prefs, or rooms fails.
    pub async fn of(&self, room: RoomId) -> Result<Option<(ModelChoice, bool)>, DbError> {
        if let Some(pick) = self.inner.settings.get(&pick_key(room)).await? {
            return Ok(Some((choice_from_pick(&pick), true)));
        }
        let rooms = self.inner.rooms.list().await?;
        let tree = RoomTree::from_rooms(&rooms);
        for ancestor in tree.inheritance_chain(room, false) {
            if ancestor == room {
                continue;
            }
            if let Some(pick) = self.inner.settings.get(&pick_key(ancestor)).await? {
                return Ok(Some((choice_from_pick(&pick), false)));
            }
        }
        Ok(self.default().await?.map(|choice| (choice, false)))
    }

    /// Updates the room's own [`RoomPick`] and announces when the effective model changed (for
    /// internal callers like `task_threads` and `opensecond-server model` CLI).
    ///
    /// # Errors
    ///
    /// [`ModelError::NoRoom`] when `room` does not exist; [`ModelError::Database`] on storage error.
    pub async fn set_room_choice(
        &self,
        room: RoomId,
        choice: Option<&ModelChoice>,
    ) -> Result<(), ModelError> {
        if !self
            .inner
            .rooms
            .list()
            .await?
            .iter()
            .any(|known| known.id == room)
        {
            return Err(ModelError::NoRoom);
        }
        if let Some(choice) = choice {
            self.check(choice)?;
        }
        let before = self.of(room).await?.map(|(c, _)| c);
        match choice {
            Some(choice) => {
                let pick = pick_from_choice(choice);
                self.inner.settings.set(&pick_key(room), &pick).await?;
            }
            None => {
                self.inner.settings.remove(&pick_key(room)).await?;
            }
        }
        let after = self.of(room).await?.map(|(c, _)| c);
        if let Some(now) = after
            && before
                .as_ref()
                .is_none_or(|was| was.provider != now.provider || was.model != now.model)
        {
            self.note(room, format!("Now answering with {}.", self.label(&now)))
                .await?;
        }
        Ok(())
    }

    /// Sets `PrefKey::DefaultChatModel` to `choice`.
    ///
    /// # Errors
    ///
    /// [`ModelError`] when `choice` is invalid or writing fails.
    pub async fn set_default(&self, choice: &ModelChoice) -> Result<(), ModelError> {
        self.check(choice)?;
        let before = self.room_statuses().await?;
        self.write_default_pref(choice).await?;
        self.announce_changes(&before).await?;
        Ok(())
    }

    /// Sets `PrefKey::DefaultChatModel` to `choice` and clears every room's own override.
    ///
    /// # Errors
    ///
    /// [`ModelError`] when `choice` is invalid or writing fails.
    pub async fn set_all(&self, choice: &ModelChoice) -> Result<(), ModelError> {
        self.check(choice)?;
        let before = self.room_statuses().await?;
        self.write_default_pref(choice).await?;
        for room in &before {
            self.inner.settings.remove(&pick_key(room.room)).await?;
        }
        self.announce_changes(&before).await?;
        Ok(())
    }

    /// Returns per-room model status (for `opensecond-server model` CLI).
    ///
    /// # Errors
    ///
    /// [`ModelError::Nothing`] when no model is configured; [`ModelError::Database`] on storage error.
    pub async fn room_statuses(&self) -> Result<Vec<RoomModelStatus>, ModelError> {
        let default = self.default().await?.ok_or(ModelError::Nothing)?;
        let mut out = Vec::new();
        for room in self.inner.rooms.list().await? {
            if room.task.is_some() {
                continue;
            }
            let own = self
                .inner
                .settings
                .get(&pick_key(room.id))
                .await?
                .map(|pick| choice_from_pick(&pick));
            let current = own.clone().unwrap_or_else(|| default.clone());
            out.push(RoomModelStatus {
                room: room.id,
                name: room.name,
                label: self.label(&current),
                own,
                current,
            });
        }
        Ok(out)
    }

    fn known(&self, choice: &ModelChoice) -> bool {
        self.inner
            .catalog
            .find(choice.provider, &choice.model)
            .is_some()
    }

    fn check(&self, choice: &ModelChoice) -> Result<(), ModelError> {
        if !self.known(choice) {
            return Err(ModelError::Unknown(choice.model.clone()));
        }
        if let Some(account) = &choice.account {
            let accounts = self.inner.catalog.accounts.get(&choice.provider);
            if !accounts.is_some_and(|accounts| accounts.contains(account)) {
                return Err(ModelError::NoAccount(account.clone()));
            }
        }
        Ok(())
    }

    /// Records a room event line noting a model transition when the effective model changed.
    ///
    /// # Errors
    ///
    /// [`DbError`] when writing the event message fails.
    pub async fn announce_transition(
        &self,
        room: RoomId,
        before: Option<&ModelChoice>,
        after: &ModelChoice,
    ) -> Result<(), DbError> {
        let moved =
            before.is_none_or(|was| was.provider != after.provider || was.model != after.model);
        if moved {
            self.note(room, format!("Now answering with {}.", self.label(after)))
                .await?;
        }
        Ok(())
    }

    /// Records a room event line noting a model transition when the effective model changed.
    ///
    /// # Errors
    ///
    /// [`DbError`] when writing the event message fails.
    pub async fn note(&self, room: RoomId, text: String) -> Result<(), DbError> {
        self.inner
            .messages
            .append(
                NewMessage {
                    room,
                    author: Author::Event,
                    text,
                    reply_to: None,
                },
                self.inner.clock.now(),
            )
            .await?;
        Ok(())
    }

    /// The model to answer with when `chosen` can't: the default when it is another
    /// provider's and can answer, else the catalog's first model of another provider that can.
    ///
    /// # Errors
    ///
    /// [`DbError`] when the settings or preferences could not be read.
    pub async fn fallback_for(&self, chosen: &ModelChoice) -> Result<Option<ModelChoice>, DbError> {
        if let Some(default) = self.default().await?
            && default.provider != chosen.provider
            && self.why_down(default.provider).is_none()
        {
            return Ok(Some(default));
        }
        Ok(self
            .inner
            .catalog
            .models
            .iter()
            .find(|known| {
                known.provider != chosen.provider && self.why_down(known.provider).is_none()
            })
            .map(|known| ModelChoice {
                provider: known.provider,
                model: known.model.clone(),
                account: None,
            }))
    }

    fn choice_from_selection(&self, sel: &ModelSelection) -> ModelChoice {
        let is_acp = sel.instance_id == "acp"
            || self
                .inner
                .catalog
                .models
                .iter()
                .any(|m| m.provider == Provider::Gemini && m.model == sel.model)
            || crate::services::providers::runs_on_acp(&sel.model, &[]);
        if is_acp {
            ModelChoice {
                provider: Provider::Gemini,
                model: sel.model.clone(),
                account: None,
            }
        } else {
            ModelChoice {
                provider: Provider::Claude,
                model: sel.model.clone(),
                account: Some(sel.instance_id.clone()),
            }
        }
    }

    async fn write_default_pref(&self, choice: &ModelChoice) -> Result<(), DbError> {
        let Some(prefs) = &self.inner.prefs else {
            return Ok(());
        };
        let instance_id = match choice.provider {
            Provider::Gemini => "acp".to_owned(),
            Provider::Claude => choice
                .account
                .clone()
                .or_else(|| {
                    self.inner
                        .catalog
                        .accounts
                        .get(&Provider::Claude)
                        .and_then(|a| a.first().cloned())
                })
                .unwrap_or_else(|| "default".to_owned()),
        };
        let sel = ModelSelection {
            instance_id,
            model: choice.model.clone(),
            options: Vec::new(),
            mode: None,
        };
        let text = serde_json::to_string(&sel).unwrap_or_default();
        prefs.set(PrefKey::DefaultChatModel, Some(&text)).await
    }

    async fn announce_changes(&self, before: &[RoomModelStatus]) -> Result<(), ModelError> {
        let after = self.room_statuses().await?;
        for (was, now) in before.iter().zip(&after) {
            if was.current != now.current {
                self.note(now.room, format!("Now answering with {}.", now.label))
                    .await?;
            }
        }
        Ok(())
    }
}

fn choice_from_pick(pick: &RoomPick) -> ModelChoice {
    let driver = DriverKind::from(pick.driver.as_str());
    match driver {
        DriverKind::Acp => ModelChoice {
            provider: Provider::Gemini,
            model: pick.applied.clone(),
            account: None,
        },
        _ => ModelChoice {
            provider: Provider::Claude,
            model: pick.applied.clone(),
            account: Some(pick.instance_id.clone()),
        },
    }
}

fn pick_from_choice(choice: &ModelChoice) -> RoomPick {
    match choice.provider {
        Provider::Gemini => RoomPick {
            instance_id: "acp".to_owned(),
            device: crate::services::providers::SERVER_DEVICE.to_owned(),
            driver: DriverKind::Acp.as_str().to_owned(),
            model: choice.model.clone(),
            options: Vec::new(),
            mode: None,
            applied: choice.model.clone(),
        },
        Provider::Claude => RoomPick {
            instance_id: choice
                .account
                .clone()
                .unwrap_or_else(|| "default".to_owned()),
            device: crate::services::providers::SERVER_DEVICE.to_owned(),
            driver: DriverKind::Claude.as_str().to_owned(),
            model: choice.model.clone(),
            options: Vec::new(),
            mode: None,
            applied: choice.model.clone(),
        },
    }
}

/// The agent CLI's accounts with their limits now.
fn opensecond_server_accounts(
    claude: &ClaudeAssistant,
) -> Vec<(String, Option<opensecond_core::failover::Limit>)> {
    crate::services::talk::Assistant::accounts(claude)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_ids_read_as_people_name_them() {
        assert_eq!(label_of("claude-opus-5-5[1m]"), "Claude Opus 5.5");
        assert_eq!(label_of("claude-sonnet-5-5"), "Claude Sonnet 5.5");
        assert_eq!(label_of("gemini-pro-orchestrator-neon"), "Gemini Neon");
        assert_eq!(label_of("gemini-4-neon-high"), "Gemini 4 Neon High");
    }
}
