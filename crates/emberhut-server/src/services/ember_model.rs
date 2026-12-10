//! The ember's model (`/api/ember/model`): the default every room runs on and a room's own
//! choice over it, both settings, read at each turn ([`crate::services::acp::engine`]), so a
//! change applies from the room's next message with no restart. A change that moves a room to
//! another model puts an event line in that room ("Now answering with Gemini Neon."), so the
//! chat shows which model wrote what.
//!
//! The models that can be chosen ([`Catalog`]) come from the configuration: the agent CLI's
//! (Claude, on the configured accounts) and, when one is configured, the ACP agent's (Gemini,
//! on the owner's plan). A provider that just failed to take a turn is marked down with why
//! ([`EmberModels::mark_down`]) until one of its turns answers again.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use emberhut_api::ember_model::{
    EmberModel, EmberModelChange, ModelBadge, ModelChoice, ModelOption, Provider, RoomModel,
};
use emberhut_core::message::{Author, NewMessage};
use emberhut_core::tree::RoomTree;
use emberhut_core::{Clock, RoomId};
use emberhut_db::{DbError, MessageStore, RoomStore, SettingKey, SettingStore};

use crate::convert::{room_from_api, room_to_api};
use crate::services::claude::ClaudeAssistant;

/// The default model.
const DEFAULT: SettingKey<ModelChoice> = SettingKey::new("emberModel");

/// `room`'s own model.
fn room_key(room: RoomId) -> SettingKey<ModelChoice> {
    SettingKey::named(format!("emberModel:{room}"))
}

/// Models a provider instance offers that the configuration doesn't list, given to a room from
/// the composer's picker ([`EmberModels::choose_offered`]): a room's choice of one stands.
const OFFERED: SettingKey<Vec<ModelChoice>> = SettingKey::new("pickerOffered");

/// The most models kept in [`OFFERED`] (the oldest go first).
const MAX_OFFERED: usize = 256;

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

/// Why a change was refused.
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

/// The ember's model settings.
#[derive(Clone)]
pub struct EmberModels {
    inner: Arc<Inner>,
}

struct Inner {
    settings: SettingStore,
    rooms: RoomStore,
    messages: MessageStore,
    clock: Arc<dyn Clock>,
    catalog: Catalog,
    claude: Option<Arc<ClaudeAssistant>>,
    health: Mutex<Health>,
}

impl std::fmt::Debug for EmberModels {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("EmberModels")
            .field("catalog", &self.inner.catalog)
            .finish_non_exhaustive()
    }
}

impl EmberModels {
    /// The settings over `settings`, naming rooms from `rooms`, writing event lines to
    /// `messages`, choosing from `catalog`; `claude`: the agent CLI's runtime, whose accounts'
    /// limits say whether Claude can answer.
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
                rooms,
                messages,
                clock,
                catalog,
                claude,
                health: Mutex::default(),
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
            let accounts = emberhut_server_accounts(claude);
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

    /// The default model: the owner's, or the catalog's first.
    ///
    /// # Errors
    ///
    /// [`DbError`] when the settings could not be read.
    pub async fn default(&self) -> Result<Option<ModelChoice>, DbError> {
        let saved = self.inner.settings.get(&DEFAULT).await?;
        Ok(saved
            .filter(|choice| self.known(choice))
            .or_else(|| self.inner.catalog.fallback()))
    }

    /// `room`'s model now, and whether it is the room's own.
    ///
    /// # Errors
    ///
    /// [`DbError`] when the settings could not be read.
    pub async fn of(&self, room: RoomId) -> Result<Option<(ModelChoice, bool)>, DbError> {
        let offered = self.offered().await?;
        if let Some(own) = self
            .inner
            .settings
            .get(&room_key(room))
            .await?
            .filter(|choice| self.known_or_offered(choice, &offered))
        {
            return Ok(Some((own, true)));
        }
        let rooms = self.inner.rooms.list().await?;
        let tree = RoomTree::from_rooms(&rooms);
        for ancestor in tree.inheritance_chain(room, false) {
            if ancestor == room {
                continue;
            }
            if let Some(inherited) = self
                .inner
                .settings
                .get(&room_key(ancestor))
                .await?
                .filter(|choice| self.known_or_offered(choice, &offered))
            {
                return Ok(Some((inherited, false)));
            }
        }
        Ok(self.default().await?.map(|choice| (choice, false)))
    }

    fn known(&self, choice: &ModelChoice) -> bool {
        self.inner
            .catalog
            .find(choice.provider, &choice.model)
            .is_some()
    }

    /// Whether `choice` is the catalog's, or one of `offered`.
    fn known_or_offered(&self, choice: &ModelChoice, offered: &[ModelChoice]) -> bool {
        self.known(choice)
            || offered
                .iter()
                .any(|o| o.provider == choice.provider && o.model == choice.model)
    }

    /// The models the picker gave rooms beyond the catalog's.
    async fn offered(&self) -> Result<Vec<ModelChoice>, DbError> {
        Ok(self.inner.settings.get(&OFFERED).await?.unwrap_or_default())
    }

    /// Gives `room` `choice` from the composer's picker, which checked it against what the
    /// provider instances offer (so its model may be one the configuration doesn't list, and
    /// its account an instance's id). The room gets an event line when its model changes.
    ///
    /// # Errors
    ///
    /// [`ModelError::NoRoom`]; [`ModelError::Database`].
    pub async fn choose_offered(
        &self,
        room: RoomId,
        choice: &ModelChoice,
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
        let before = self.of(room).await?.map(|(choice, _)| choice);
        if !self.known(choice) {
            let mut offered = self.offered().await?;
            if !self.known_or_offered(choice, &offered) {
                offered.push(ModelChoice {
                    provider: choice.provider,
                    model: choice.model.clone(),
                    account: None,
                });
                let over = offered.len().saturating_sub(MAX_OFFERED);
                offered.drain(..over);
                self.inner.settings.set(&OFFERED, &offered).await?;
            }
        }
        self.inner.settings.set(&room_key(room), choice).await?;
        let moved = before
            .as_ref()
            .is_none_or(|was| was.provider != choice.provider || was.model != choice.model);
        if moved {
            self.note(room, format!("Now answering with {}.", self.label(choice)))
                .await?;
        }
        Ok(())
    }

    /// The open room's model as its header shows it.
    ///
    /// # Errors
    ///
    /// [`DbError`] when the settings could not be read.
    pub async fn badge(&self, room: RoomId) -> Result<Option<ModelBadge>, DbError> {
        Ok(self.of(room).await?.map(|(choice, own)| ModelBadge {
            label: self.label(&choice),
            available: self.why_down(choice.provider).is_none(),
            provider: choice.provider,
            model: choice.model,
            own,
        }))
    }

    /// The default, the options and every room's model.
    ///
    /// # Errors
    ///
    /// [`ModelError::Nothing`] with no model configured; [`ModelError::Database`].
    pub async fn view(&self) -> Result<EmberModel, ModelError> {
        let default = self.default().await?.ok_or(ModelError::Nothing)?;
        let offered = self.offered().await?;
        let mut rooms = Vec::new();
        for room in self.inner.rooms.list().await? {
            if room.task.is_some() {
                continue;
            }
            let own = self
                .inner
                .settings
                .get(&room_key(room.id))
                .await?
                .filter(|choice| self.known_or_offered(choice, &offered));
            let current = own.clone().unwrap_or_else(|| default.clone());
            rooms.push(RoomModel {
                room: room_to_api(room.id),
                name: room.name,
                label: self.label(&current),
                own,
                current,
            });
        }
        Ok(EmberModel {
            label: self.label(&default),
            default,
            options: self.options(),
            rooms,
        })
    }

    /// Makes `change`: the default, or a room's own (none: back to the default). Each room
    /// that answers with another model from now on gets an event line saying so.
    ///
    /// # Errors
    ///
    /// [`ModelError`] when the choice isn't one of the options or the room doesn't exist.
    pub async fn set(&self, change: &EmberModelChange) -> Result<EmberModel, ModelError> {
        if let Some(choice) = &change.choice {
            self.check(choice)?;
        }
        let before = self.view().await?;
        match (change.room, &change.choice) {
            (None, Some(choice)) => self.inner.settings.set(&DEFAULT, choice).await?,
            (None, None) => return Err(ModelError::NoDefault),
            (Some(room), choice) => {
                let room = room_from_api(room);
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
                match choice {
                    Some(choice) => self.inner.settings.set(&room_key(room), choice).await?,
                    None => {
                        self.inner.settings.remove(&room_key(room)).await?;
                    }
                }
            }
        }
        let after = self.view().await?;
        for (was, now) in before.rooms.iter().zip(&after.rooms) {
            if was.current != now.current {
                self.note(
                    room_from_api(now.room),
                    format!("Now answering with {}.", now.label),
                )
                .await?;
            }
        }
        Ok(after)
    }

    /// Every room back on the default, the default set to `choice`.
    ///
    /// # Errors
    ///
    /// As [`Self::set`].
    pub async fn set_all(&self, choice: &ModelChoice) -> Result<EmberModel, ModelError> {
        self.check(choice)?;
        let before = self.view().await?;
        self.inner.settings.set(&DEFAULT, choice).await?;
        for room in &before.rooms {
            self.inner
                .settings
                .remove(&room_key(room_from_api(room.room)))
                .await?;
        }
        let after = self.view().await?;
        for (was, now) in before.rooms.iter().zip(&after.rooms) {
            if was.current != now.current {
                self.note(
                    room_from_api(now.room),
                    format!("Now answering with {}.", now.label),
                )
                .await?;
            }
        }
        Ok(after)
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

    /// An event line in `room`.
    ///
    /// # Errors
    ///
    /// [`DbError`] when it could not be stored.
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
    /// [`DbError`] when the settings could not be read.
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
}

/// The agent CLI's accounts with their limits now.
fn emberhut_server_accounts(
    claude: &ClaudeAssistant,
) -> Vec<(String, Option<emberhut_core::failover::Limit>)> {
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
