//! Parties: AI personas talking about the person's topic, turn by turn, while the person
//! watches. Thin backwards-compatible kernel shim delegating orchestration, view formatting,
//! preset resolution, and supervisor response parsing to `emberhut-plugin-parties`.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};

use emberhut_api::parties::PartyPage;
use emberhut_api::party as api;
use emberhut_core::party::{
    self, MessageKind, NewParty, NewPartyMessage, Next, Party, PartyMessage, PartyRefusal,
    PartyStatus, Persona,
};
use emberhut_core::{Clock, PartyId};
use emberhut_db::{DbError, PartyStore};
use emberhut_plugin_parties::PartiesPlugin;
use emberhut_plugin_parties::orchestration::{self, LIST_LIMIT, RESTARTED, SPEAKING_EVERY};
pub use emberhut_plugin_parties::orchestration::{
    NewPartyRequest, NewPersona, SayRequest, cast_from_tool,
};
use serde_json::Map;
use tokio::sync::broadcast;
use tokio_util::sync::CancellationToken;
use tokio_util::task::TaskTracker;

use crate::services::chat_model::{ChatLine, ChatModel, ChatModelError, ChatPiece, ChatRequest};

/// Why a party change was not made.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum PartyError {
    /// The party, or what was said, is not one the rules take; the text is for the app.
    #[error(transparent)]
    Refused(#[from] PartyRefusal),
    /// No such party.
    #[error("no such party")]
    NotFound,
    /// The database failed.
    #[error("database error")]
    Database(#[from] DbError),
}

/// One change in a party, for its live stream.
#[derive(Clone, Debug)]
pub struct PartyNews {
    /// The party.
    pub party: PartyId,
    /// What changed.
    pub event: api::PartyEvent,
}

/// Parties kernel shim: persistence, live SSE broadcast, model execution, and `PartiesPlugin`
/// synchronization.
#[derive(Clone, Debug)]
pub struct PartyService {
    inner: Arc<Inner>,
}

#[derive(Debug)]
struct Inner {
    store: PartyStore,
    clock: Arc<dyn Clock>,
    model: Arc<dyn ChatModel>,
    stopping: CancellationToken,
    tracker: TaskTracker,
    feed: broadcast::Sender<PartyNews>,
    live: Mutex<Live>,
    plugin: OnceLock<PartiesPlugin>,
}

/// What runs now: who is speaking in each party, the stop of each turn in flight, and the
/// parties being driven.
#[derive(Debug, Default)]
struct Live {
    speaking: HashMap<PartyId, api::Speaking>,
    turns: HashMap<PartyId, CancellationToken>,
    driving: HashSet<PartyId>,
}

impl PartyService {
    /// A service over `store`, talking through `model`; `stopping` is cancelled when the
    /// server shuts down.
    #[must_use]
    pub fn new(
        store: PartyStore,
        clock: Arc<dyn Clock>,
        model: Arc<dyn ChatModel>,
        stopping: CancellationToken,
    ) -> Self {
        Self {
            inner: Arc::new(Inner {
                store,
                clock,
                model,
                stopping,
                tracker: TaskTracker::new(),
                feed: broadcast::channel(256).0,
                live: Mutex::default(),
                plugin: OnceLock::new(),
            }),
        }
    }

    /// Attaches [`PartiesPlugin`] so lifecycle updates synchronize the plugin's turn-context
    /// hot cache and activity log.
    pub fn use_plugin(&self, plugin: PartiesPlugin) {
        drop(self.inner.plugin.set(plugin));
    }

    fn plugin(&self) -> Option<&PartiesPlugin> {
        self.inner.plugin.get()
    }

    fn live(&self) -> MutexGuard<'_, Live> {
        self.inner
            .live
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// Lists parties from storage (backing [`crate::plugins::KernelPartiesReader`]).
    pub(crate) async fn store_list(
        &self,
        limit: u64,
    ) -> Result<Vec<(Party, Option<String>)>, DbError> {
        self.inner.store.list(limit).await
    }

    /// Reads one party from storage (backing [`crate::plugins::KernelPartiesReader`]).
    pub(crate) async fn store_get(&self, id: PartyId) -> Result<Option<Party>, DbError> {
        self.inner.store.get(id).await
    }

    /// Reads party messages from storage (backing [`crate::plugins::KernelPartiesReader`]).
    pub(crate) async fn store_messages(&self, id: PartyId) -> Result<Vec<PartyMessage>, DbError> {
        self.inner.store.messages(id).await
    }

    /// Reads recent persona casts from storage (backing [`crate::plugins::KernelPartiesReader`]).
    pub(crate) async fn store_recent_casts(
        &self,
        limit: u64,
    ) -> Result<Vec<Vec<Persona>>, DbError> {
        self.inner.store.recent_casts(limit).await
    }

    /// Pauses what was left running: at start-up.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn pause_left_running(&self) -> Result<u64, DbError> {
        let paused = self
            .inner
            .store
            .pause_running(RESTARTED, self.inner.clock.now())
            .await?;
        if paused > 0
            && let Some(plugin) = self.plugin()
            && let Ok(rows) = self.inner.store.list(LIST_LIMIT).await
        {
            for (party, _) in rows {
                plugin.notify_party_snapshot(&party);
            }
        }
        Ok(paused)
    }

    /// Every change in every party, as it happens.
    #[must_use]
    pub fn subscribe(&self) -> broadcast::Receiver<PartyNews> {
        self.inner.feed.subscribe()
    }

    fn push(&self, party: PartyId, event: api::PartyEvent) {
        let _unheard = self.inner.feed.send(PartyNews { party, event });
    }

    async fn push_party(&self, id: PartyId) -> Result<Option<Party>, DbError> {
        let maybe = self.inner.store.get(id).await?;
        if let Some(party) = &maybe {
            let view = self.view(party, None);
            self.push(id, api::PartyEvent::Party { party: Some(view) });
        }
        Ok(maybe)
    }

    /// `party` as the app sees it, with who is speaking now.
    fn view(&self, party: &Party, last: Option<String>) -> api::Party {
        let speaking = self.live().speaking.get(&party.id).cloned();
        orchestration::format_party_view(party, speaking, last)
    }

    /// The list: the parties, the presets, the person's own past personas and the models.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn page(&self) -> Result<api::PartiesPage, DbError> {
        let parties = self
            .inner
            .store
            .list(LIST_LIMIT)
            .await?
            .into_iter()
            .map(|(party, last)| self.view(&party, last))
            .collect();
        let casts = self.inner.store.recent_casts(100).await?;
        let recent = orchestration::collect_recent_personas(&casts);
        let defaults = self.plugin().filter(|p| p.is_initialized()).map_or_else(
            orchestration::default_party_defaults,
            PartiesPlugin::defaults_override,
        );
        Ok(orchestration::build_parties_page(parties, recent, defaults))
    }

    /// Party `id` and its talk.
    ///
    /// # Errors
    ///
    /// [`PartyError::NotFound`], [`PartyError::Database`].
    pub async fn get(&self, id: PartyId) -> Result<PartyPage, PartyError> {
        let party = self.party(id).await?;
        let messages = self.inner.store.messages(id).await?;
        Ok(PartyPage {
            party: self.view(&party, None),
            messages: messages
                .iter()
                .map(orchestration::format_party_line)
                .collect(),
        })
    }

    async fn party(&self, id: PartyId) -> Result<Party, PartyError> {
        self.inner.store.get(id).await?.ok_or(PartyError::NotFound)
    }

    async fn current(&self, id: PartyId) -> Result<api::Party, PartyError> {
        Ok(self.view(&self.party(id).await?, None))
    }

    /// Makes a party and, with `start`, sets it talking.
    ///
    /// # Errors
    ///
    /// [`PartyError::Refused`] for a party the rules don't take, [`PartyError::Database`].
    pub async fn create(&self, new: &NewParty, start: bool) -> Result<api::Party, PartyError> {
        let plan = party::plan(new)?;
        let status = if start {
            PartyStatus::Running
        } else {
            PartyStatus::Paused
        };
        let opening = NewPartyMessage::host(MessageKind::Say, plan.topic.clone());
        let made = self
            .inner
            .store
            .create(&plan, status, &opening, self.inner.clock.now())
            .await?;
        tracing::info!(
            party = made.id.get(),
            cast = %orchestration::format_cast_log(&made.personas),
            "a party started"
        );
        if let Some(plugin) = self.plugin() {
            plugin.notify_party_snapshot(&made);
            plugin
                .record_lifecycle_event(
                    made.id.get(),
                    "created",
                    &made.title,
                    &format!("Started with {} personas", made.personas.len()),
                )
                .await;
        }
        if start {
            self.drive(made.id);
        }
        Ok(self.view(&made, None))
    }

    /// The person's words join the talk (`steer`: a direction everyone follows). A party that
    /// waits (paused, done or stopped) starts again to answer them.
    ///
    /// # Errors
    ///
    /// [`PartyError::NotFound`], [`PartyError::Refused`] for blank or long words,
    /// [`PartyError::Database`].
    pub async fn say(&self, id: PartyId, text: &str, kind: &str) -> Result<api::Party, PartyError> {
        let party = self.party(id).await?;
        let text = party::said(text)?;
        let kind = orchestration::parse_message_kind(kind);
        let added = self
            .inner
            .store
            .add_message(
                id,
                &NewPartyMessage::host(kind, text),
                self.inner.clock.now(),
            )
            .await?;
        self.push(
            id,
            api::PartyEvent::Message {
                message: orchestration::format_party_line(&added),
            },
        );
        if party.status == PartyStatus::Running {
            self.current(id).await
        } else {
            self.resume(id).await
        }
    }

    /// Pauses a running party: the turn being said finishes, then it waits.
    ///
    /// # Errors
    ///
    /// [`PartyError::NotFound`], [`PartyError::Database`].
    pub async fn pause(&self, id: PartyId) -> Result<api::Party, PartyError> {
        let party = self.party(id).await?;
        if party.status == PartyStatus::Running {
            let why = orchestration::format_pause_why(self.live().speaking.get(&id));
            self.set_status(id, PartyStatus::Paused, why.as_deref())
                .await?;
        }
        self.current(id).await
    }

    /// Stops a running or paused party, and cuts the turn in flight (what was said is kept).
    ///
    /// # Errors
    ///
    /// [`PartyError::NotFound`], [`PartyError::Database`].
    pub async fn stop(&self, id: PartyId) -> Result<api::Party, PartyError> {
        let party = self.party(id).await?;
        if matches!(party.status, PartyStatus::Running | PartyStatus::Paused) {
            self.set_status(id, PartyStatus::Stopped, Some("Stopped by you"))
                .await?;
        }
        if let Some(turn) = self.live().turns.get(&id) {
            turn.cancel();
        }
        self.current(id).await
    }

    /// Sets a party talking again. One that reached a cap gets room for more: 10 more turns,
    /// half its token cap again.
    ///
    /// # Errors
    ///
    /// [`PartyError::NotFound`], [`PartyError::Database`].
    pub async fn resume(&self, id: PartyId) -> Result<api::Party, PartyError> {
        let party = self.party(id).await?;
        if party.status != PartyStatus::Running {
            let (turns, tokens) = party::resumed_caps(&party);
            self.inner
                .store
                .set_caps(id, Some(turns), Some(tokens))
                .await?;
            self.set_status(id, PartyStatus::Running, None).await?;
        }
        // Read the party before the talk starts, so the reply says how it stands now: with a
        // quick model the turns could all be said, and the party done, before a later read.
        let now = self.current(id).await?;
        self.drive(id);
        Ok(now)
    }

    /// Sets a party's caps (turns 1 to 200, tokens 5,000 to 5,000,000); one left out stays.
    ///
    /// # Errors
    ///
    /// [`PartyError::NotFound`], [`PartyError::Database`].
    pub async fn caps(
        &self,
        id: PartyId,
        turns: Option<f64>,
        tokens: Option<f64>,
    ) -> Result<api::Party, PartyError> {
        let turns = turns.filter(|t| !t.is_nan()).map(party::caps_turns);
        let tokens = tokens.filter(|t| !t.is_nan()).map(party::caps_tokens);
        if !self.inner.store.set_caps(id, turns, tokens).await? {
            return Err(PartyError::NotFound);
        }
        if let Some(updated) = self.push_party(id).await?
            && let Some(plugin) = self.plugin()
        {
            plugin.notify_party_snapshot(&updated);
        }
        self.current(id).await
    }

    /// Deletes a party and its talk, cutting the turn in flight.
    ///
    /// # Errors
    ///
    /// [`PartyError::NotFound`], [`PartyError::Database`].
    pub async fn delete(&self, id: PartyId) -> Result<(), PartyError> {
        if let Some(turn) = self.live().turns.get(&id) {
            turn.cancel();
        }
        if self.inner.store.delete(id).await? {
            if let Some(plugin) = self.plugin() {
                plugin.notify_party_deleted(id);
                plugin
                    .record_lifecycle_event(
                        id.get(),
                        "deleted",
                        &format!("Party {}", id.get()),
                        "Deleted by owner",
                    )
                    .await;
            }
            Ok(())
        } else {
            Err(PartyError::NotFound)
        }
    }

    /// The list in a few words a line, for the assistant.
    ///
    /// # Errors
    ///
    /// [`DbError`].
    pub async fn list_text(&self) -> Result<String, DbError> {
        let parties = self.inner.store.list(LIST_LIMIT).await?;
        Ok(orchestration::format_list_text(&parties))
    }

    /// One party's talk in full, for the assistant.
    ///
    /// # Errors
    ///
    /// [`PartyError::NotFound`], [`PartyError::Database`].
    pub async fn party_text(&self, id: PartyId) -> Result<String, PartyError> {
        let p = self.party(id).await?;
        let said = self.inner.store.messages(id).await?;
        Ok(orchestration::format_party_text(&p, &said))
    }

    async fn set_status(
        &self,
        id: PartyId,
        status: PartyStatus,
        why: Option<&str>,
    ) -> Result<(), DbError> {
        self.inner
            .store
            .set_status(id, status, why, self.inner.clock.now())
            .await?;
        if let Some(updated) = self.push_party(id).await?
            && let Some(plugin) = self.plugin()
        {
            plugin.notify_party_snapshot(&updated);
            plugin
                .record_lifecycle_event(
                    id.get(),
                    status.as_str(),
                    &updated.title,
                    why.unwrap_or(status.as_str()),
                )
                .await;
        }
        Ok(())
    }

    /// Starts the talk on its own task, unless it is being driven already (the loop sees the
    /// new state at its next turn).
    fn drive(&self, id: PartyId) {
        if !self.live().driving.insert(id) {
            return;
        }
        let service = self.clone();
        self.inner.tracker.spawn(async move {
            if let Err(error) = service.talk(id).await {
                tracing::warn!(party = id.get(), %error, "a party's talk failed");
                let running = matches!(
                    service.inner.store.get(id).await,
                    Ok(Some(p)) if p.status == PartyStatus::Running
                );
                if running {
                    let why = orchestration::format_talk_error_why(&error.to_string());
                    if let Err(error) = service
                        .set_status(id, PartyStatus::Paused, Some(&why))
                        .await
                    {
                        tracing::error!(party = id.get(), %error, "could not pause a party");
                    }
                }
            }
            let mut live = service.live();
            live.driving.remove(&id);
            live.speaking.remove(&id);
            live.turns.remove(&id);
        });
    }

    /// Turn after turn while the party runs.
    async fn talk(&self, id: PartyId) -> Result<(), DbError> {
        while let Some(p) = self.inner.store.get(id).await? {
            if p.status != PartyStatus::Running || self.inner.stopping.is_cancelled() {
                return Ok(());
            }
            if let Some(why) = party::cap_reached(&p) {
                return self.set_status(id, PartyStatus::Done, Some(&why)).await;
            }
            let said = self.inner.store.messages(id).await?;
            let Some((who, end)) = self.next(&p, &said).await? else {
                return Ok(());
            };
            let still = self.inner.store.get(id).await?;
            if still.is_none_or(|p| p.status != PartyStatus::Running) {
                return Ok(());
            }
            if end {
                return self
                    .set_status(id, PartyStatus::Done, Some("They reached the end of it"))
                    .await;
            }
            self.speak(&p, &who, &said).await?;
        }
        Ok(())
    }

    /// Who speaks next and whether the talk has ended: by the rules, or the supervisor's pick
    /// (the next in turn when it fails or gives none).
    async fn next(
        &self,
        p: &Party,
        said: &[PartyMessage],
    ) -> Result<Option<(Persona, bool)>, DbError> {
        Ok(match party::next(p, said) {
            None => None,
            Some(Next::Speaks(who)) => Some((who, false)),
            Some(Next::Ask {
                choices,
                may_end,
                fallback,
            }) => match self.supervise(p, said, &choices, may_end).await {
                Ok((pick, end)) => Some((pick.unwrap_or(fallback), end && may_end)),
                Err(error) => {
                    tracing::warn!(party = p.id.get(), %error, "the supervisor failed; the next in turn speaks");
                    Some((fallback, false))
                }
            },
        })
    }

    async fn supervise(
        &self,
        p: &Party,
        said: &[PartyMessage],
        choices: &[Persona],
        may_end: bool,
    ) -> Result<(Option<Persona>, bool), SuperviseError> {
        let (system, user) = party::supervisor_prompt(p, said, choices, may_end);
        let request = ChatRequest {
            model: party::SUPERVISOR_MODEL.to_owned(),
            system,
            lines: vec![ChatLine::user(user)],
            max_tokens: Some(party::SUPERVISOR_MAX_TOKENS),
            sampling: Map::new(),
        };
        let reply = self
            .inner
            .model
            .chat(request, &|_| {}, &self.inner.stopping)
            .await?;
        let cost = party::price(party::SUPERVISOR_MODEL, reply.tokens_in, reply.tokens_out);
        self.inner
            .store
            .add_use(
                p.id,
                false,
                u64::from(reply.tokens_in) + u64::from(reply.tokens_out),
                cost,
            )
            .await?;
        Ok(orchestration::read_supervisor_pick(&reply.text, choices))
    }

    /// One persona's turn: streamed to `speaking` as it is written, then stored and counted.
    /// A turn cut by a stop keeps what was said; a failed one pauses the party.
    async fn speak(&self, p: &Party, who: &Persona, said: &[PartyMessage]) -> Result<(), DbError> {
        let stop = self.inner.stopping.child_token();
        let speaking = api::Speaking {
            who: emberhut_api::ids::PersonaId::new(who.id.clone()),
            name: who.name.clone(),
            text: String::new(),
        };
        {
            let mut live = self.live();
            live.turns.insert(p.id, stop.clone());
            live.speaking.insert(p.id, speaking.clone());
        }
        self.push(
            p.id,
            api::PartyEvent::Speaking {
                speaking: Some(speaking),
            },
        );
        let (system, user) = party::speaker_prompt(p, who, said);
        let request = ChatRequest {
            model: who.model.clone(),
            system,
            lines: vec![ChatLine::user(user)],
            max_tokens: Some(party::TURN_MAX_TOKENS),
            sampling: Map::new(),
        };
        let written = Mutex::new((String::new(), None::<tokio::time::Instant>));
        let pieces = |piece: ChatPiece| {
            let ChatPiece::Text(text) = piece else {
                return;
            };
            let mut written = written.lock().unwrap_or_else(PoisonError::into_inner);
            written.0.push_str(&text);
            let now = tokio::time::Instant::now();
            let speaking = api::Speaking {
                who: emberhut_api::ids::PersonaId::new(who.id.clone()),
                name: who.name.clone(),
                text: party::clean(&who.name, &written.0),
            };
            self.live().speaking.insert(p.id, speaking.clone());
            if written
                .1
                .is_none_or(|at| now.duration_since(at) >= SPEAKING_EVERY)
            {
                written.1 = Some(now);
                self.push(
                    p.id,
                    api::PartyEvent::Speaking {
                        speaking: Some(speaking),
                    },
                );
            }
        };
        let answer = self.inner.model.chat(request, &pieces, &stop).await;
        let text = written
            .into_inner()
            .unwrap_or_else(PoisonError::into_inner)
            .0;
        {
            let mut live = self.live();
            live.speaking.remove(&p.id);
            live.turns.remove(&p.id);
        }
        self.push(p.id, api::PartyEvent::Speaking { speaking: None });
        let (tokens_in, tokens_out, cut) = match answer {
            Ok(reply) => (reply.tokens_in, reply.tokens_out, false),
            Err(_) if stop.is_cancelled() => (0, 0, true),
            Err(error) => {
                if !text.trim().is_empty() {
                    let line = orchestration::turn_line(who, text.trim().to_owned(), 0, 0.0, true);
                    self.add(p.id, &line).await?;
                }
                let why = orchestration::format_speak_error_why(&who.name, &error.to_string());
                return self.set_status(p.id, PartyStatus::Paused, Some(&why)).await;
            }
        };
        let words = party::clean(&who.name, &text);
        let cost = party::price(&who.model, tokens_in, tokens_out);
        let tokens = u64::from(tokens_in) + u64::from(tokens_out);
        self.inner.store.add_use(p.id, true, tokens, cost).await?;
        if !words.is_empty() || cut {
            let words = if words.is_empty() {
                "…".to_owned()
            } else {
                words
            };
            self.add(
                p.id,
                &orchestration::turn_line(who, words, tokens, cost, cut),
            )
            .await?;
        }
        if let Some(updated) = self.push_party(p.id).await?
            && let Some(plugin) = self.plugin()
        {
            plugin.notify_party_snapshot(&updated);
        }
        Ok(())
    }

    async fn add(&self, id: PartyId, line: &NewPartyMessage) -> Result<(), DbError> {
        let added = self
            .inner
            .store
            .add_message(id, line, self.inner.clock.now())
            .await?;
        self.push(
            id,
            api::PartyEvent::Message {
                message: orchestration::format_party_line(&added),
            },
        );
        Ok(())
    }

    /// Resolves once no party is being driven (for tests).
    pub async fn idle(&self) {
        while !self.live().driving.is_empty() {
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        }
    }
}

/// Why the supervisor gave no pick.
#[derive(Debug, thiserror::Error)]
enum SuperviseError {
    #[error(transparent)]
    Model(#[from] ChatModelError),
    #[error(transparent)]
    Database(#[from] DbError),
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_supervisor_s_pick_is_read_from_its_json() {
        let cast: Vec<Persona> = party::presets().into_iter().take(2).collect();
        let (pick, end) = orchestration::read_supervisor_pick(
            "Sure: {\"next\": \"skeptic\", \"end\": true} done",
            &cast,
        );
        assert_eq!(pick.map(|p| p.name), Some("Victor".to_owned()));
        assert!(end);
        assert_eq!(
            orchestration::read_supervisor_pick("no json", &cast),
            (None, false)
        );
        assert_eq!(
            orchestration::read_supervisor_pick("{\"next\": \"nobody\"}", &cast).0,
            None
        );
    }

    #[test]
    fn a_preset_named_alone_takes_its_role() {
        let draft = cast_from_tool("victor", None, None);
        assert_eq!(draft.name, "Victor");
        assert!(draft.role.starts_with("A skeptic"));
        let own = cast_from_tool("Ann", Some("A poet."), Some("claude-haiku-5-5"));
        assert_eq!(
            (own.role.as_str(), own.model.as_str()),
            ("A poet.", "claude-haiku-5-5")
        );
    }
}
