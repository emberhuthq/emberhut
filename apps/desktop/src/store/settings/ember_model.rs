//! The ember's model (`/api/ember/model`, the state's `emberModel`): what thinks for the ember
//! in every room (the default), and a room's own choice over it. The page (the default, the
//! models to choose from, every room's) is fetched once the state says the server has one,
//! again when the state's word on the open room's model isn't the page's, and when Your
//! ember's page opens. A choice shows at once in the room's header: it counts until the state
//! agrees, or for [`HOLD`] at most. One the server refuses goes back, with the server's reason.

use std::sync::Arc;
use std::time::{Duration, Instant};

use gpui_kit::AppContext as _;
use gpui_kit::Context;

use crate::backend::Error;
use crate::store::{Store, update_or_log};
use emberhut_api::ember_model::{EmberModel, EmberModelChange, ModelBadge, ModelChoice};
use emberhut_api::ids::RoomId;

/// How long a choice counts over the state's word.
const HOLD: Duration = Duration::from_secs(10);

/// The models, as last fetched, the change on its way, and why the last fetch or change failed.
#[derive(Debug, Default)]
pub(crate) struct EmberModels {
    page: Option<EmberModel>,
    loading: bool,
    /// The open room and its model as the state said them when the page was last asked for.
    fetched_for: Option<(RoomId, Option<ModelBadge>)>,
    asked: Option<Asked>,
    problem: Option<String>,
}

/// A change on its way (or just made).
#[derive(Debug)]
struct Asked {
    /// The room (none: the default).
    room: Option<RoomId>,
    /// What the change makes the room's model (for the default: the model of every room
    /// without its own), when the page knew it.
    badge: Option<ModelBadge>,
    at: Instant,
}

impl EmberModels {
    /// The model `room` shows: the one just chosen while it counts, else the state's.
    fn shown(&self, room: RoomId, state: Option<&ModelBadge>, now: Instant) -> Option<ModelBadge> {
        let asked = self
            .asked
            .as_ref()
            .filter(|asked| now.duration_since(asked.at) < HOLD);
        match asked {
            Some(asked) if asked.room == Some(room) && asked.badge.is_some() => asked.badge.clone(),
            // A new default changes the rooms without their own.
            Some(asked) if asked.room.is_none() && !state.is_some_and(|badge| badge.own) => {
                asked.badge.clone().or_else(|| state.cloned())
            }
            _ => state.cloned(),
        }
    }
}

/// A model chosen, as a room's header would show it: its name from the options (its id when
/// it isn't one of them), whether the room chose it, and whether it can answer now.
#[must_use]
pub(crate) fn badge_of(page: &EmberModel, choice: &ModelChoice, own: bool) -> ModelBadge {
    let option = page
        .options
        .iter()
        .find(|option| option.provider == choice.provider && option.model == choice.model);
    ModelBadge {
        provider: choice.provider,
        model: choice.model.clone(),
        label: option.map_or_else(|| choice.model.clone(), |option| option.label.clone()),
        own,
        available: option.is_none_or(|option| option.available),
    }
}

/// The choice of an option: its provider and model, on the provider's usual account.
#[must_use]
pub(crate) fn choice_of(option: &emberhut_api::ember_model::ModelOption) -> ModelChoice {
    ModelChoice {
        provider: option.provider,
        model: option.model.clone(),
        account: None,
    }
}

/// Whether `choice` is the model `badge` says, whatever the account.
#[must_use]
pub(crate) fn is_model(choice: &ModelChoice, badge: &ModelBadge) -> bool {
    choice.provider == badge.provider && choice.model == badge.model
}

/// What `change` makes the model of the room it is for (for the default: of every room
/// without its own), from the page.
fn badge_after(page: &EmberModel, change: &EmberModelChange) -> Option<ModelBadge> {
    match (&change.choice, change.room) {
        (Some(choice), room) => Some(badge_of(page, choice, room.is_some())),
        (None, Some(_)) => Some(badge_of(page, &page.default, false)),
        (None, None) => None,
    }
}

/// Why the models couldn't be read.
fn read_problem(error: &Error) -> String {
    match error {
        Error::Unreachable(_) => "Can't reach the server".to_owned(),
        Error::Refused {
            status: Some(404), ..
        } => {
            "The server is on older code: choosing the model comes with its next update".to_owned()
        }
        other => other
            .server_message()
            .map_or_else(|| "Couldn't read the models".to_owned(), str::to_owned),
    }
}

/// Why the change didn't happen: `Not changed: <why>`.
fn change_problem(error: &Error) -> String {
    let why = error
        .server_message()
        .map_or_else(|| error.to_string(), str::to_owned);
    format!("Not changed: {why}")
}

impl Store {
    /// The models, as last fetched: the default, the options and every room's.
    #[must_use]
    pub(crate) fn ember_models(&self) -> Option<&EmberModel> {
        self.settings.models.page.as_ref()
    }

    /// Why the last fetch or change of the models failed.
    #[must_use]
    pub(crate) fn ember_models_problem(&self) -> Option<&str> {
        self.settings.models.problem.as_deref()
    }

    /// The open room's model, for its header: the one just chosen while it counts, else the
    /// state's; none from a server without models to choose.
    #[must_use]
    pub(crate) fn room_model(&self) -> Option<ModelBadge> {
        let state = self
            .state
            .as_ref()
            .and_then(|state| state.ember_model.as_ref());
        self.settings
            .models
            .shown(self.room(), state, Instant::now())
    }

    /// Fetches the models, unless a fetch is on its way.
    pub(crate) fn load_ember_models(&mut self, cx: &mut Context<'_, Self>) {
        let models = &mut self.settings.models;
        if models.loading {
            return;
        }
        models.loading = true;
        let backend = Arc::clone(&self.backend);
        cx.spawn(async move |this, cx| {
            let page = cx
                .background_spawn(async move { backend.ember_model() })
                .await;
            update_or_log(&this, cx, |store, cx| {
                let models = &mut store.settings.models;
                models.loading = false;
                match page {
                    Ok(page) => {
                        models.page = Some(page);
                        models.problem = None;
                    }
                    Err(error) => models.problem = Some(read_problem(&error)),
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// A fresh state came: the models are fetched when it first says the server has them,
    /// and again when its word on the open room's model isn't the page's (another device
    /// chose), once for each word.
    pub(in crate::store) fn ember_model_follows_state(&mut self, cx: &mut Context<'_, Self>) {
        let Some(state) = self.state.as_ref() else {
            return;
        };
        let Some(badge) = state.ember_model.clone() else {
            return;
        };
        let room = self.room();
        let models = &self.settings.models;
        let agrees = models.page.as_ref().is_some_and(|page| {
            page.rooms.iter().any(|row| {
                row.room == room && row.own.is_some() == badge.own && is_model(&row.current, &badge)
            })
        });
        let now = (room, Some(badge));
        if !agrees && models.fetched_for.as_ref() != Some(&now) {
            self.settings.models.fetched_for = Some(now);
            self.load_ember_models(cx);
        }
    }

    /// Chooses the model of `room` (none: the default for every room); `choice` none puts the
    /// room back on the default. Shown at once in the room's header, then saved on the server;
    /// a change the server refuses goes back, with its reason. Only the newest change's answer
    /// counts.
    pub(crate) fn choose_ember_model(
        &mut self,
        room: Option<RoomId>,
        choice: Option<ModelChoice>,
        cx: &mut Context<'_, Self>,
    ) {
        if room.is_none() && choice.is_none() {
            return;
        }
        let change = EmberModelChange { room, choice };
        let models = &mut self.settings.models;
        let at = Instant::now();
        models.asked = Some(Asked {
            room,
            badge: models
                .page
                .as_ref()
                .and_then(|page| badge_after(page, &change)),
            at,
        });
        models.problem = None;
        let (backend, kicker) = (Arc::clone(&self.backend), self.kicker.clone());
        cx.spawn(async move |this, cx| {
            let sent = change.clone();
            let done = cx
                .background_spawn(async move { backend.set_ember_model(&sent) })
                .await;
            kicker.kick();
            update_or_log(&this, cx, |store, cx| {
                let models = &mut store.settings.models;
                if models.asked.as_ref().is_none_or(|asked| asked.at != at) {
                    return;
                }
                match done {
                    Ok(page) => {
                        if let Some(asked) = &mut models.asked {
                            asked.badge = badge_after(&page, &change).or(asked.badge.take());
                        }
                        models.page = Some(page);
                    }
                    Err(error) => {
                        models.asked = None;
                        models.problem = Some(change_problem(&error));
                    }
                }
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }
}

#[cfg(test)]
mod tests {
    use emberhut_api::ember_model::{ModelOption, Provider};

    use super::*;

    fn choice(provider: Provider, model: &str) -> ModelChoice {
        ModelChoice {
            provider,
            model: model.to_owned(),
            account: None,
        }
    }

    fn page() -> EmberModel {
        let option = |provider, model: &str, label: &str, available| ModelOption {
            provider,
            model: model.to_owned(),
            label: label.to_owned(),
            accounts: Vec::new(),
            available,
            why: (!available).then(|| "Its plan's limit was reached".to_owned()),
        };
        EmberModel {
            default: choice(Provider::Claude, "claude-opus-5-5"),
            label: "Claude Opus 5.5".to_owned(),
            options: vec![
                option(Provider::Claude, "claude-opus-5-5", "Claude Opus 5.5", true),
                option(
                    Provider::Gemini,
                    "gemini-pro-orchestrator-neon",
                    "Gemini Neon",
                    false,
                ),
            ],
            rooms: Vec::new(),
        }
    }

    #[test]
    fn a_choice_is_named_from_the_options() {
        let page = page();
        let neon = badge_of(
            &page,
            &choice(Provider::Gemini, "gemini-pro-orchestrator-neon"),
            true,
        );
        assert_eq!(
            (neon.label.as_str(), neon.own, neon.available),
            ("Gemini Neon", true, false)
        );
        let unknown = badge_of(&page, &choice(Provider::Claude, "claude-next"), false);
        assert_eq!(
            (unknown.label.as_str(), unknown.available),
            ("claude-next", true),
            "its id, and not said to be down"
        );
        let back = EmberModelChange {
            room: Some(RoomId::new(2)),
            choice: None,
        };
        assert_eq!(
            badge_after(&page, &back).map(|badge| (badge.label, badge.own)),
            Some(("Claude Opus 5.5".to_owned(), false)),
            "back to the default"
        );
    }

    #[test]
    fn what_was_chosen_counts_for_a_while_in_its_room() {
        let page = page();
        let now = Instant::now();
        let opus = badge_of(&page, &page.default, false);
        let neon = badge_of(
            &page,
            &choice(Provider::Gemini, "gemini-pro-orchestrator-neon"),
            true,
        );
        let two = RoomId::new(2);
        let models = EmberModels {
            asked: Some(Asked {
                room: Some(two),
                badge: Some(neon.clone()),
                at: now,
            }),
            ..EmberModels::default()
        };
        assert_eq!(models.shown(two, Some(&opus), now), Some(neon.clone()));
        assert_eq!(
            models.shown(RoomId::MAIN, Some(&opus), now),
            Some(opus.clone()),
            "another room keeps its own"
        );
        assert_eq!(
            models.shown(two, Some(&opus), now + HOLD),
            Some(opus.clone()),
            "then the state's word"
        );
        let new_default = EmberModels {
            asked: Some(Asked {
                room: None,
                badge: Some(ModelBadge {
                    own: false,
                    ..neon.clone()
                }),
                at: now,
            }),
            ..EmberModels::default()
        };
        assert_eq!(
            new_default
                .shown(RoomId::MAIN, Some(&opus), now)
                .map(|badge| badge.label),
            Some("Gemini Neon".to_owned()),
            "a room on the default follows it"
        );
        assert_eq!(
            new_default.shown(two, Some(&neon), now),
            Some(neon),
            "a room with its own keeps it"
        );
        assert_eq!(EmberModels::default().shown(two, None, now), None);
    }

    #[test]
    fn a_failure_says_why() {
        let refused = Error::Refused {
            status: Some(400),
            message: Some("That model isn't one of the options".into()),
        };
        assert_eq!(
            change_problem(&refused),
            "Not changed: That model isn't one of the options"
        );
        assert_eq!(
            change_problem(&Error::Unreachable("down".into())),
            "Not changed: can't reach the server"
        );
        let older = Error::Refused {
            status: Some(404),
            message: None,
        };
        assert!(read_problem(&older).starts_with("The server is on older code"));
    }
}
