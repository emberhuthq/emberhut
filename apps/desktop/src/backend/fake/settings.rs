//! The fake's answers to the user's changes and the pages behind Settings: queued per route,
//! with a plain default once a queue is empty. The ember's model is kept as a server would:
//! [`sample_models`] to begin with, each change applied to it.

use std::collections::{HashMap, VecDeque};
use std::sync::{Mutex, PoisonError};

use emberhut_api::chrome::ChromeReply;
use emberhut_api::ember_model::{
    EmberModel, EmberModelChange, ModelChoice, ModelOption, Provider, RoomModel,
};
use emberhut_api::ember_name::{EmberName, clean_name};
use emberhut_api::facts::FactsPage;
use emberhut_api::ids::{MessageId, RoomId};
use emberhut_api::room_account::{
    AccountMode, ProviderAccountInfo, ProviderStatus, RoomAccountBadge, RoomAccountChange,
    RoomAccountOption, RoomAccountPage,
};
use emberhut_api::room_target::{RoomTarget, RoomTargetChange, RoomTargetPage, TargetBadge};
use emberhut_api::switches::SwitchPage;
use emberhut_api::tasks_model::{TasksModel, TasksModelChange};
use emberhut_api::trace::MessageTrace;

use crate::backend::{Attachment, Error};

/// The queued answers.
#[derive(Debug, Default)]
pub(crate) struct SettingsReplies {
    settings: Mutex<VecDeque<Result<(), Error>>>,
    switches: Mutex<VecDeque<Result<SwitchPage, Error>>>,
    facts: Mutex<VecDeque<Result<FactsPage, Error>>>,
    chrome: Mutex<VecDeque<Result<ChromeReply, Error>>>,
    names: Mutex<VecDeque<Result<EmberName, Error>>>,
    exports: Mutex<VecDeque<Result<Attachment, Error>>>,
    /// The ember's model as it stands (none: [`sample_models`]).
    models: Mutex<Option<EmberModel>>,
    model_changes: Mutex<VecDeque<Result<EmberModel, Error>>>,
    /// The tasks' default model (none: each runner's own).
    tasks_default: Mutex<Option<ModelChoice>>,
    room_targets: Mutex<HashMap<RoomId, RoomTargetPage>>,
    room_target_reads: Mutex<VecDeque<Result<RoomTargetPage, Error>>>,
    room_target_changes: Mutex<VecDeque<Result<RoomTargetPage, Error>>>,
    room_accounts: Mutex<HashMap<RoomId, RoomAccountPage>>,
    room_account_reads: Mutex<VecDeque<Result<RoomAccountPage, Error>>>,
    room_account_changes: Mutex<VecDeque<Result<RoomAccountPage, Error>>>,
    message_traces: Mutex<HashMap<MessageId, Result<MessageTrace, String>>>,
}

#[must_use]
fn default_account_page(room: RoomId) -> RoomAccountPage {
    let account = RoomAccountOption {
        id: "max-1".to_owned(),
        name: "Max 1".to_owned(),
        provider: "claude".to_owned(),
        scope: "any".to_owned(),
        logged_in: true,
        used_5h: Some(28.0),
        resets_5h: None,
        used_7d: Some(19.0),
        resets_7d: None,
        limited_until: None,
        limited_why: None,
        best: true,
        available_on_target: true,
        unavailable_why: None,
        places: vec!["Server".to_owned()],
        checked: None,
    };
    RoomAccountPage {
        room,
        provider: "claude".to_owned(),
        own: None,
        default_mode: AccountMode::Auto,
        default_pin: None,
        default_label: "Auto (Max 1)".to_owned(),
        current: RoomAccountBadge {
            provider: "claude".to_owned(),
            mode: AccountMode::Auto,
            own: false,
            account_id: Some(account.id.clone()),
            label: "Auto · Max 1".to_owned(),
            target_machine: None,
            used_5h: account.used_5h,
            resets_5h: account.resets_5h.clone(),
            used_7d: account.used_7d,
            resets_7d: account.resets_7d.clone(),
            limited_until: None,
            limited_why: None,
            available: true,
            fallback_label: None,
            checked: None,
            provider_info: Some(ProviderAccountInfo {
                kind: "claude".to_owned(),
                label: "Max 1".to_owned(),
                plan: Some("max".to_owned()),
                auth_mode: Some("Subscription".to_owned()),
                status: ProviderStatus::Connected,
                note: None,
                supports_usage: true,
            }),
        },
        selectable: true,
        provider_info: None,
        accounts: vec![account],
        checked: None,
    }
}

#[must_use]
fn default_target_page(room: RoomId) -> RoomTargetPage {
    RoomTargetPage {
        room,
        target: RoomTarget::Auto,
        current: TargetBadge::server(),
        pinnable: room != RoomId::MAIN,
        why: (room == RoomId::MAIN).then(|| "Main stays on the server.".to_owned()),
        huts: Vec::new(),
        unavailable: Vec::new(),
    }
}

/// The tasks' model as a server with [`sample_models`] gives it: its options (on the runners'
/// own accounts), the default as kept.
#[must_use]
pub(crate) fn tasks_model_of(default: Option<ModelChoice>) -> TasksModel {
    let options: Vec<ModelOption> = sample_models()
        .options
        .into_iter()
        .map(|option| ModelOption {
            accounts: Vec::new(),
            ..option
        })
        .collect();
    let label = default.as_ref().map_or_else(
        || "Each runner's default".to_owned(),
        |choice| {
            options
                .iter()
                .find(|o| o.model == choice.model)
                .map_or_else(|| choice.model.clone(), |o| o.label.clone())
        },
    );
    TasksModel {
        default,
        label,
        options,
    }
}

/// A choice of `model` from `provider`, on its usual account.
fn choice(provider: Provider, model: &str) -> ModelChoice {
    ModelChoice {
        provider,
        model: model.to_owned(),
        account: None,
    }
}

/// The ember's model on a server with Claude and Gemini: Claude Opus 5.5 for every room but
/// room 2, which chose Gemini Neon; Sonnet and Neon besides.
#[must_use]
pub(crate) fn sample_models() -> EmberModel {
    let option = |provider, model: &str, label: &str, accounts: &[&str]| ModelOption {
        provider,
        model: model.to_owned(),
        label: label.to_owned(),
        accounts: accounts
            .iter()
            .map(|account| (*account).to_owned())
            .collect(),
        available: true,
        why: None,
    };
    let opus = choice(Provider::Claude, "claude-opus-5-5");
    let neon = choice(Provider::Gemini, "gemini-pro-orchestrator-neon");
    EmberModel {
        default: opus.clone(),
        label: "Claude Opus 5.5".to_owned(),
        options: vec![
            option(
                Provider::Claude,
                "claude-opus-5-5",
                "Claude Opus 5.5",
                &["work", "personal"],
            ),
            option(
                Provider::Claude,
                "claude-sonnet-5-5",
                "Claude Sonnet 5.5",
                &["work", "personal"],
            ),
            option(
                Provider::Gemini,
                "gemini-pro-orchestrator-neon",
                "Gemini Neon",
                &["Google AI Pro"],
            ),
        ],
        rooms: vec![
            RoomModel {
                room: RoomId::MAIN,
                name: "Main".to_owned(),
                own: None,
                current: opus,
                label: "Claude Opus 5.5".to_owned(),
            },
            RoomModel {
                room: RoomId::new(2),
                name: "Release run".to_owned(),
                own: Some(neon.clone()),
                current: neon,
                label: "Gemini Neon".to_owned(),
            },
        ],
    }
}

/// `models` after `change`, as the server applies it; a choice that isn't an option is
/// refused, as is putting the default back on itself.
fn apply(mut models: EmberModel, change: &EmberModelChange) -> Result<EmberModel, Error> {
    let refused = |message: &str| Error::Refused {
        status: Some(400),
        message: Some(message.to_owned()),
    };
    let label = |models: &EmberModel, choice: &ModelChoice| {
        models
            .options
            .iter()
            .find(|option| option.provider == choice.provider && option.model == choice.model)
            .map(|option| option.label.clone())
    };
    if let Some(choice) = &change.choice
        && label(&models, choice).is_none()
    {
        return Err(refused("That model isn't one of the options"));
    }
    match (change.room, &change.choice) {
        (None, None) => return Err(refused("The default needs a model")),
        (None, Some(choice)) => {
            models.label = label(&models, choice).unwrap_or_default();
            models.default = choice.clone();
        }
        (Some(room), choice) => {
            let row = models
                .rooms
                .iter_mut()
                .find(|row| row.room == room)
                .ok_or_else(|| refused("No such room"))?;
            row.own = choice.clone();
        }
    }
    let (default, default_label) = (models.default.clone(), models.label.clone());
    let labels: Vec<Option<String>> = models
        .rooms
        .iter()
        .map(|row| row.own.as_ref().and_then(|own| label(&models, own)))
        .collect();
    for (row, own_label) in models.rooms.iter_mut().zip(labels) {
        if let (Some(own), Some(own_label)) = (&row.own, own_label) {
            row.current = own.clone();
            row.label = own_label;
        } else {
            row.current = default.clone();
            row.label.clone_from(&default_label);
        }
    }
    Ok(models)
}

fn push<T>(queue: &Mutex<VecDeque<T>>, reply: T) {
    queue
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .push_back(reply);
}

fn pop<T>(queue: &Mutex<VecDeque<T>>) -> Option<T> {
    queue
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .pop_front()
}

impl SettingsReplies {
    /// Queues the answer to the next change (by default they go through).
    pub(crate) fn push_settings(&self, reply: Result<(), Error>) {
        push(&self.settings, reply);
    }

    /// Queues the answer to the next read or change of the switches (by default the server
    /// has none: 404).
    pub(crate) fn push_switches(&self, reply: Result<SwitchPage, Error>) {
        push(&self.switches, reply);
    }

    /// Queues the answer to the next read of the facts (by default there are none).
    pub(crate) fn push_facts(&self, reply: Result<FactsPage, Error>) {
        push(&self.facts, reply);
    }

    /// Queues the answer to the next Chrome change (by default no profile and no link).
    pub(crate) fn push_chrome(&self, reply: Result<ChromeReply, Error>) {
        push(&self.chrome, reply);
    }

    /// Queues the answer to the next rename (by default the name is taken as the server
    /// would keep it).
    pub(crate) fn push_rename(&self, reply: Result<EmberName, Error>) {
        push(&self.names, reply);
    }

    pub(super) fn rename(&self, name: Option<&str>) -> Result<EmberName, Error> {
        pop(&self.names).unwrap_or_else(|| {
            let kept = clean_name(name.unwrap_or_default()).map_err(|refusal| Error::Refused {
                status: Some(400),
                message: Some(refusal.to_string()),
            })?;
            Ok(EmberName::new(kept, None))
        })
    }

    /// Queues the answer to the next export of what is known (by default a small zip with the
    /// server's name for it).
    pub(crate) fn push_memory_export(&self, reply: Result<Attachment, Error>) {
        push(&self.exports, reply);
    }

    /// Sets the ember's model as it stands, for the next reads and changes.
    pub(crate) fn set_models(&self, models: EmberModel) {
        *self.models.lock().unwrap_or_else(PoisonError::into_inner) = Some(models);
    }

    /// Queues the answer to the next change of the ember's model (by default the change is
    /// applied as the server would).
    pub(crate) fn push_model_change(&self, reply: Result<EmberModel, Error>) {
        push(&self.model_changes, reply);
    }

    pub(super) fn ember_model(&self) -> EmberModel {
        let models = self.models.lock().unwrap_or_else(PoisonError::into_inner);
        models.clone().unwrap_or_else(sample_models)
    }

    pub(super) fn set_ember_model(&self, change: &EmberModelChange) -> Result<EmberModel, Error> {
        if let Some(reply) = pop(&self.model_changes) {
            return reply;
        }
        let mut models = self.models.lock().unwrap_or_else(PoisonError::into_inner);
        let after = apply(models.clone().unwrap_or_else(sample_models), change)?;
        *models = Some(after.clone());
        Ok(after)
    }

    /// Sets the tasks' default model, for the next reads.
    pub(crate) fn set_tasks_default(&self, choice: Option<ModelChoice>) {
        *self
            .tasks_default
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = choice;
    }

    pub(super) fn tasks_model(&self) -> TasksModel {
        let default = self
            .tasks_default
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone();
        tasks_model_of(default)
    }

    pub(super) fn set_tasks_model(&self, change: &TasksModelChange) -> TasksModel {
        self.set_tasks_default(change.choice.clone());
        self.tasks_model()
    }

    /// Sets the target page `room` sees for the next reads and changes.
    pub(crate) fn set_room_target_page(&self, room: RoomId, page: RoomTargetPage) {
        self.room_targets
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(room, page);
    }

    /// Sets the persisted trace returned for `id`.
    pub(crate) fn set_message_trace(&self, id: MessageId, reply: Result<MessageTrace, String>) {
        self.message_traces
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(id, reply);
    }

    pub(super) fn room_target(&self, room: RoomId) -> Result<RoomTargetPage, Error> {
        if let Some(reply) = pop(&self.room_target_reads) {
            return reply;
        }
        let targets = self
            .room_targets
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        Ok(targets
            .get(&room)
            .cloned()
            .unwrap_or_else(|| default_target_page(room)))
    }

    pub(super) fn set_room_target(
        &self,
        room: RoomId,
        change: &RoomTargetChange,
    ) -> Result<RoomTargetPage, Error> {
        if let Some(reply) = pop(&self.room_target_changes) {
            return reply;
        }
        let mut targets = self
            .room_targets
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let mut page = targets
            .get(&room)
            .cloned()
            .unwrap_or_else(|| default_target_page(room));
        if change.server_once {
            page.current.waiting = false;
        } else if let Some(target) = &change.target {
            page.target = target.clone();
            page.current = match target {
                RoomTarget::Auto => TargetBadge::server(),
                RoomTarget::Pinned(pinned) => {
                    let hut = page
                        .huts
                        .iter()
                        .find(|h| h.machine == pinned.machine)
                        .map_or_else(|| pinned.machine.as_str().to_owned(), |h| h.label.clone());
                    let folder = pinned
                        .cwd
                        .trim_end_matches('/')
                        .rsplit('/')
                        .next()
                        .filter(|s| !s.is_empty())
                        .unwrap_or(&pinned.cwd);
                    TargetBadge {
                        label: format!("{hut} · {folder}"),
                        machine: Some(pinned.machine.clone()),
                        folder: Some(pinned.cwd.clone()),
                        online: page
                            .huts
                            .iter()
                            .find(|h| h.machine == pinned.machine)
                            .is_none_or(|h| h.online),
                        own: true,
                        waiting: false,
                    }
                }
            };
        }
        targets.insert(room, page.clone());
        Ok(page)
    }

    /// Sets the account page `room` sees for the next reads and changes.
    pub(crate) fn set_room_account_page(&self, room: RoomId, page: RoomAccountPage) {
        self.room_accounts
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(room, page);
    }

    /// Queues the next reply to `room_account`.
    pub(crate) fn push_room_account_read(&self, reply: Result<RoomAccountPage, Error>) {
        self.room_account_reads
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push_back(reply);
    }

    /// Queues the next reply to `set_room_account`.
    pub(crate) fn push_room_account_change(&self, reply: Result<RoomAccountPage, Error>) {
        self.room_account_changes
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push_back(reply);
    }

    pub(super) fn room_account(&self, room: RoomId) -> Result<RoomAccountPage, Error> {
        if let Some(reply) = pop(&self.room_account_reads) {
            return reply;
        }
        let accounts = self
            .room_accounts
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        Ok(accounts
            .get(&room)
            .cloned()
            .unwrap_or_else(|| default_account_page(room)))
    }

    pub(super) fn set_room_account(
        &self,
        room: RoomId,
        change: &RoomAccountChange,
    ) -> Result<RoomAccountPage, Error> {
        if let Some(reply) = pop(&self.room_account_changes) {
            return reply;
        }
        let mut accounts = self
            .room_accounts
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let mut page = accounts
            .get(&room)
            .cloned()
            .unwrap_or_else(|| default_account_page(room));
        page.own.clone_from(&change.account);
        if let Some(id) = &change.account {
            if let Some(option) = page.accounts.iter().find(|account| account.id == *id) {
                page.current.mode = AccountMode::Pinned;
                page.current.own = true;
                page.current.account_id = Some(option.id.clone());
                page.current.label.clone_from(&option.name);
                page.current.used_5h = option.used_5h;
                page.current.resets_5h.clone_from(&option.resets_5h);
                page.current.used_7d = option.used_7d;
                page.current.resets_7d.clone_from(&option.resets_7d);
                page.current.limited_until.clone_from(&option.limited_until);
                page.current.limited_why.clone_from(&option.limited_why);
                page.current.available = option.logged_in
                    && option.limited_until.is_none()
                    && option.available_on_target;
            }
        } else {
            let chosen = page
                .default_pin
                .as_ref()
                .and_then(|pin| page.accounts.iter().find(|account| account.id == *pin))
                .or_else(|| page.accounts.iter().find(|account| account.best))
                .or_else(|| page.accounts.first());
            page.current.mode = page.default_mode.clone();
            page.current.own = false;
            page.current.label.clone_from(&page.default_label);
            if let Some(option) = chosen {
                page.current.account_id = Some(option.id.clone());
                page.current.used_5h = option.used_5h;
                page.current.resets_5h.clone_from(&option.resets_5h);
                page.current.used_7d = option.used_7d;
                page.current.resets_7d.clone_from(&option.resets_7d);
                page.current.limited_until.clone_from(&option.limited_until);
                page.current.limited_why.clone_from(&option.limited_why);
                page.current.available = option.logged_in
                    && option.limited_until.is_none()
                    && option.available_on_target;
            }
        }
        accounts.insert(room, page.clone());
        Ok(page)
    }

    pub(super) fn message_trace(&self, id: MessageId) -> Result<MessageTrace, Error> {
        let traces = self
            .message_traces
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        match traces.get(&id) {
            Some(Ok(trace)) => Ok(trace.clone()),
            Some(Err(message)) => Err(Error::Refused {
                status: Some(500),
                message: Some(message.clone()),
            }),
            None => Err(Error::Refused {
                status: Some(404),
                message: Some("trace not found".to_owned()),
            }),
        }
    }

    pub(super) fn settings(&self) -> Result<(), Error> {
        pop(&self.settings).unwrap_or(Ok(()))
    }

    pub(super) fn switches(&self) -> Result<SwitchPage, Error> {
        pop(&self.switches).unwrap_or_else(|| {
            Err(Error::Refused {
                status: Some(404),
                message: None,
            })
        })
    }

    pub(super) fn facts(&self) -> Result<FactsPage, Error> {
        pop(&self.facts).unwrap_or_else(|| Ok(FactsPage::default()))
    }

    pub(super) fn memory_export(&self) -> Result<Attachment, Error> {
        pop(&self.exports).unwrap_or_else(|| {
            Ok(Attachment {
                name: Some("memory-export.zip".to_owned()),
                bytes: b"PK".to_vec(),
            })
        })
    }

    pub(super) fn chrome(&self) -> Result<ChromeReply, Error> {
        pop(&self.chrome).unwrap_or_else(|| {
            Ok(ChromeReply {
                ok: true,
                chrome: Vec::new(),
                chrome_pairing: Vec::new(),
                chrome_latest: None,
                pairing: None,
            })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_change_is_applied_as_the_server_would() {
        let neon = choice(Provider::Gemini, "gemini-pro-orchestrator-neon");
        let sonnet = choice(Provider::Claude, "claude-sonnet-5-5");
        let back = EmberModelChange {
            room: Some(RoomId::new(2)),
            choice: None,
        };
        let models = apply(sample_models(), &back).unwrap();
        assert!(models.rooms.iter().all(|row| row.own.is_none()));
        assert!(
            models
                .rooms
                .iter()
                .all(|row| row.label == "Claude Opus 5.5")
        );
        let new_default = EmberModelChange {
            room: None,
            choice: Some(sonnet.clone()),
        };
        let models = apply(sample_models(), &new_default).unwrap();
        assert_eq!(models.label, "Claude Sonnet 5.5");
        let labels: Vec<&str> = models.rooms.iter().map(|row| row.label.as_str()).collect();
        assert_eq!(
            labels,
            ["Claude Sonnet 5.5", "Gemini Neon"],
            "room 2 keeps its own"
        );
        assert_eq!(models.rooms[1].current, neon);
        let unknown = EmberModelChange {
            room: None,
            choice: Some(choice(Provider::Claude, "claude-next")),
        };
        assert!(apply(sample_models(), &unknown).is_err());
    }
}
