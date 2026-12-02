//! A room's active account and usage or provider status (`GET /api/rooms/{id}/account`,
//! `POST /api/rooms/{id}/account`, and `State.roomAccount`).
//!
//! Fetches the room's account options when the runtime popover opens, or when the state poll
//! disagrees with the cached page for the open room. Choosing an account shows optimistically
//! for up to [`HOLD`] while the change completes on the server.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

use emberhut_api::ids::RoomId;
use emberhut_api::room_account::{
    AccountMode, RoomAccountBadge, RoomAccountChange, RoomAccountOption, RoomAccountPage,
};
use gpui_kit::AppContext as _;
use gpui_kit::Context;

use crate::backend::Error;
use crate::store::{Store, update_or_log};

/// How long an optimistic account switch holds over the last polled state badge.
const HOLD: Duration = Duration::from_secs(10);

/// Per-room account cache, in-flight state, optimistic choice, and last error.
#[derive(Debug, Default)]
pub(crate) struct RoomAccounts {
    pages: HashMap<RoomId, RoomAccountPage>,
    loading: HashSet<RoomId>,
    changing: HashSet<RoomId>,
    fetched_for: Option<(RoomId, Option<RoomAccountBadge>)>,
    asked: Option<AskedAccount>,
    problem: Option<String>,
}

#[derive(Debug)]
struct AskedAccount {
    room: RoomId,
    badge: RoomAccountBadge,
    at: Instant,
}

impl RoomAccounts {
    fn shown(
        &self,
        room: RoomId,
        state: Option<&RoomAccountBadge>,
        now: Instant,
    ) -> Option<RoomAccountBadge> {
        let asked = self
            .asked
            .as_ref()
            .filter(|asked| asked.room == room && now.duration_since(asked.at) < HOLD);
        asked.map_or_else(|| state.cloned(), |asked| Some(asked.badge.clone()))
    }
}

fn find_default_option(page: &RoomAccountPage) -> Option<&RoomAccountOption> {
    page.default_pin
        .as_ref()
        .and_then(|pin| page.accounts.iter().find(|account| account.id == *pin))
        .or_else(|| page.accounts.iter().find(|account| account.best))
        .or_else(|| page.accounts.first())
}

/// Optimistic header badge immediately after `change`, given the cached `page`.
fn badge_after(page: &RoomAccountPage, change: &RoomAccountChange) -> RoomAccountBadge {
    let mut badge = page.current.clone();
    if let Some(id) = &change.account {
        if let Some(option) = page.accounts.iter().find(|account| account.id == *id) {
            badge.mode = AccountMode::Pinned;
            badge.own = true;
            badge.account_id = Some(option.id.clone());
            badge.label.clone_from(&option.name);
            badge.used_5h = option.used_5h;
            badge.resets_5h.clone_from(&option.resets_5h);
            badge.used_7d = option.used_7d;
            badge.resets_7d.clone_from(&option.resets_7d);
            badge.limited_until.clone_from(&option.limited_until);
            badge.limited_why.clone_from(&option.limited_why);
            badge.available =
                option.logged_in && option.limited_until.is_none() && option.available_on_target;
        }
    } else {
        badge.mode = page.default_mode.clone();
        badge.own = false;
        badge.label.clone_from(&page.default_label);
        if let Some(option) = find_default_option(page) {
            badge.account_id = Some(option.id.clone());
            badge.used_5h = option.used_5h;
            badge.resets_5h.clone_from(&option.resets_5h);
            badge.used_7d = option.used_7d;
            badge.resets_7d.clone_from(&option.resets_7d);
            badge.limited_until.clone_from(&option.limited_until);
            badge.limited_why.clone_from(&option.limited_why);
            badge.available =
                option.logged_in && option.limited_until.is_none() && option.available_on_target;
        }
    }
    badge
}

fn page_matches_badge(page: &RoomAccountPage, badge: &RoomAccountBadge) -> bool {
    page.current.provider == badge.provider
        && page.current.mode == badge.mode
        && page.current.own == badge.own
        && page.current.account_id == badge.account_id
        && page.current.used_5h == badge.used_5h
        && page.current.used_7d == badge.used_7d
        && page.current.limited_until == badge.limited_until
}

fn read_problem(error: &Error) -> String {
    match error {
        Error::Unreachable(_) => "Can't reach the server".to_owned(),
        Error::Refused {
            status: Some(404), ..
        } => "The server is on older code: account switching comes with its next update".to_owned(),
        other => other.server_message().map_or_else(
            || "Couldn't read the room's accounts".to_owned(),
            str::to_owned,
        ),
    }
}

fn change_problem(error: &Error) -> String {
    let why = error
        .server_message()
        .map_or_else(|| error.to_string(), str::to_owned);
    format!("Account not changed: {why}")
}

impl Store {
    /// The open room's account and usage summary: the optimistic selection while it holds,
    /// else the state poll's badge; fallback-synthesized when only a cached page exists.
    #[must_use]
    pub(crate) fn room_account_badge(&self) -> Option<RoomAccountBadge> {
        let room = self.room();
        let state = self
            .state
            .as_ref()
            .and_then(|state| state.room_account.as_ref());
        self.settings
            .room_accounts
            .shown(room, state, Instant::now())
            .or_else(|| {
                self.settings
                    .room_accounts
                    .pages
                    .get(&room)
                    .map(|page| page.current.clone())
            })
    }

    /// Cached account options page for `room`.
    #[must_use]
    pub(crate) fn room_account_page(&self, room: RoomId) -> Option<&RoomAccountPage> {
        self.settings.room_accounts.pages.get(&room)
    }

    /// Whether `room`'s account options are currently loading.
    #[must_use]
    pub(crate) fn room_account_loading(&self, room: RoomId) -> bool {
        self.settings.room_accounts.loading.contains(&room)
    }

    /// Whether an account update for `room` is in flight.
    #[must_use]
    pub(crate) fn room_account_changing(&self, room: RoomId) -> bool {
        self.settings.room_accounts.changing.contains(&room)
    }

    /// Why the last room-account read or write failed.
    #[must_use]
    pub(crate) fn room_account_problem(&self) -> Option<&str> {
        self.settings.room_accounts.problem.as_deref()
    }

    /// Fetches `room`'s account & usage page unless a fetch is already in flight.
    pub(crate) fn load_room_account(&mut self, room: RoomId, cx: &mut Context<'_, Self>) {
        let accounts = &mut self.settings.room_accounts;
        if !accounts.loading.insert(room) {
            return;
        }
        accounts.problem = None;
        let backend = Arc::clone(&self.backend);
        cx.spawn(async move |this, cx| {
            let reply = cx
                .background_spawn(async move { backend.room_account(room) })
                .await;
            update_or_log(&this, cx, |store, cx| {
                let accounts = &mut store.settings.room_accounts;
                accounts.loading.remove(&room);
                match reply {
                    Ok(page) => {
                        accounts.problem = None;
                        let current = page.current.clone();
                        accounts.pages.insert(room, page);
                        if store.room == room
                            && let Some(state) = store.state.as_mut()
                        {
                            state.room_account = Some(current);
                        }
                    }
                    Err(error) => accounts.problem = Some(read_problem(&error)),
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// Refreshes the cached account page when the polled `State.roomAccount` changes for the
    /// open room (for example after a usage check or an update from another device).
    pub(in crate::store) fn room_account_follows_state(&mut self, cx: &mut Context<'_, Self>) {
        let Some(state) = self.state.as_ref() else {
            return;
        };
        let Some(badge) = state.room_account.clone() else {
            return;
        };
        let room = self.room();
        let accounts = &mut self.settings.room_accounts;
        let agrees = accounts
            .pages
            .get(&room)
            .is_some_and(|page| page_matches_badge(page, &badge));
        let now = (room, Some(badge));
        if !agrees && accounts.fetched_for.as_ref() != Some(&now) {
            accounts.fetched_for = Some(now);
            self.load_room_account(room, cx);
        }
    }

    /// Pins `room` to `account` or reverts to the workspace default (`None`). Updates the
    /// room's header badge immediately, saves on the server, and rolls back on refusal.
    pub(crate) fn choose_room_account(
        &mut self,
        room: RoomId,
        account: Option<String>,
        cx: &mut Context<'_, Self>,
    ) {
        let change = RoomAccountChange { account };
        let accounts = &mut self.settings.room_accounts;
        let at = Instant::now();
        if let Some(page) = accounts.pages.get(&room) {
            accounts.asked = Some(AskedAccount {
                room,
                badge: badge_after(page, &change),
                at,
            });
        }
        accounts.changing.insert(room);
        accounts.problem = None;
        let (backend, kicker) = (Arc::clone(&self.backend), self.kicker.clone());
        cx.spawn(async move |this, cx| {
            let sent = change.clone();
            let done = cx
                .background_spawn(async move { backend.set_room_account(room, &sent) })
                .await;
            kicker.kick();
            update_or_log(&this, cx, |store, cx| {
                let accounts = &mut store.settings.room_accounts;
                accounts.changing.remove(&room);
                let is_latest = accounts
                    .asked
                    .as_ref()
                    .is_none_or(|asked| asked.room != room || asked.at == at);
                if !is_latest {
                    return;
                }
                match done {
                    Ok(page) => {
                        let current = page.current.clone();
                        accounts.asked = Some(AskedAccount {
                            room,
                            badge: current.clone(),
                            at,
                        });
                        accounts.pages.insert(room, page);
                        if store.room == room
                            && let Some(state) = store.state.as_mut()
                        {
                            state.room_account = Some(current);
                        }
                    }
                    Err(error) => {
                        accounts.asked = None;
                        accounts.problem = Some(change_problem(&error));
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
    use std::sync::Arc;

    use emberhut_api::room_account::ProviderStatus;
    use gpui_kit::TestAppContext;
    use serde_json::json;

    use super::*;
    use crate::backend::Backend;
    use crate::backend::fake::{Call, FakeBackend};
    use crate::fixtures::state;

    fn sample_page(room: RoomId) -> RoomAccountPage {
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
                account_id: Some("max-1".to_owned()),
                label: "Auto · Max 1".to_owned(),
                target_machine: None,
                used_5h: Some(28.0),
                resets_5h: None,
                used_7d: Some(19.0),
                resets_7d: None,
                limited_until: None,
                limited_why: None,
                available: true,
                fallback_label: None,
                checked: None,
                provider_info: None,
            },
            selectable: true,
            provider_info: None,
            accounts: vec![
                RoomAccountOption {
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
                },
                RoomAccountOption {
                    id: "max-2".to_owned(),
                    name: "Max 2".to_owned(),
                    provider: "claude".to_owned(),
                    scope: "any".to_owned(),
                    logged_in: true,
                    used_5h: Some(82.0),
                    resets_5h: None,
                    used_7d: Some(41.0),
                    resets_7d: None,
                    limited_until: None,
                    limited_why: None,
                    best: false,
                    available_on_target: true,
                    unavailable_why: None,
                    places: vec!["Server".to_owned()],
                    checked: None,
                },
            ],
            checked: None,
        }
    }

    #[test]
    fn optimistic_badge_switches_to_pinned_and_back_to_default() {
        let page = sample_page(RoomId::new(2));
        let pinned = badge_after(
            &page,
            &RoomAccountChange {
                account: Some("max-2".to_owned()),
            },
        );
        assert!(pinned.own);
        assert_eq!(pinned.mode, AccountMode::Pinned);
        assert_eq!(pinned.label, "Max 2");
        assert_eq!(pinned.used_5h, Some(82.0));

        let cleared = badge_after(&page, &RoomAccountChange { account: None });
        assert!(!cleared.own);
        assert_eq!(cleared.mode, AccountMode::Auto);
        assert_eq!(cleared.label, "Auto (Max 1)");
        assert_eq!(cleared.used_5h, Some(28.0));
    }

    #[gpui_kit::test]
    fn choosing_and_clearing_room_account_updates_store_and_reverts_on_refusal(
        cx: &mut TestAppContext,
    ) {
        let room = RoomId::new(2);
        let backend = Arc::new(FakeBackend::new([]));
        backend
            .replies
            .set_room_account_page(room, sample_page(room));
        let shared = Arc::clone(&backend) as Arc<dyn Backend>;
        let store = cx.new(|_| Store::for_tests(shared));

        store.update(cx, |store, cx| {
            store.switch_room(room, cx);
            store.load_room_account(room, cx);
        });
        cx.run_until_parked();

        store.read_with(cx, |store, _| {
            let page = store.room_account_page(room).expect("page loaded");
            assert_eq!(page.accounts.len(), 2);
            assert_eq!(store.room_account_badge().unwrap().label, "Auto · Max 1");
        });

        store.update(cx, |store, cx| {
            store.choose_room_account(room, Some("max-2".to_owned()), cx);
        });
        // Optimistic update before background task finishes:
        store.read_with(cx, |store, _| {
            let badge = store.room_account_badge().unwrap();
            assert_eq!(badge.label, "Max 2");
            assert!(badge.own);
        });
        cx.run_until_parked();
        assert!(backend.calls().contains(&Call::SetRoomAccount(
            room,
            RoomAccountChange {
                account: Some("max-2".to_owned()),
            }
        )));

        // Refusal clears optimistic state and exposes problem:
        backend
            .replies
            .push_room_account_change(Err(Error::Refused {
                status: Some(409),
                message: Some("Account not signed in".to_owned()),
            }));
        store.update(cx, |store, cx| {
            store.choose_room_account(room, None, cx);
        });
        cx.run_until_parked();
        store.read_with(cx, |store, _| {
            assert_eq!(
                store.room_account_problem(),
                Some("Account not changed: Account not signed in")
            );
            assert_eq!(store.room_account_badge().unwrap().label, "Max 2");
        });

        // Queued read failure surfaces problem text:
        backend
            .replies
            .push_room_account_read(Err(Error::Unreachable("offline".into())));
        store.update(cx, |store, cx| {
            store.load_room_account(room, cx);
        });
        cx.run_until_parked();
        store.read_with(cx, |store, _| {
            assert_eq!(store.room_account_problem(), Some("Can't reach the server"));
        });
    }

    #[gpui_kit::test]
    fn non_usage_provider_page_loads_cleanly_without_quota_numbers(cx: &mut TestAppContext) {
        let room = RoomId::new(3);
        let backend = Arc::new(FakeBackend::new([]));
        backend.replies.set_room_account_page(
            room,
            RoomAccountPage {
                room,
                provider: "gemini".to_owned(),
                own: None,
                default_mode: AccountMode::ProviderManaged,
                default_pin: None,
                default_label: "Google AI Ultra".to_owned(),
                current: RoomAccountBadge {
                    provider: "gemini".to_owned(),
                    mode: AccountMode::ProviderManaged,
                    own: false,
                    account_id: None,
                    label: "Google AI Ultra".to_owned(),
                    target_machine: None,
                    used_5h: None,
                    resets_5h: None,
                    used_7d: None,
                    resets_7d: None,
                    limited_until: None,
                    limited_why: None,
                    available: true,
                    fallback_label: None,
                    checked: None,
                    provider_info: Some(emberhut_api::room_account::ProviderAccountInfo {
                        kind: "gemini".to_owned(),
                        label: "Google AI Ultra".to_owned(),
                        plan: Some("Google AI Ultra".to_owned()),
                        auth_mode: Some("CLI session".to_owned()),
                        status: ProviderStatus::Connected,
                        note: Some("Quota is managed by Google.".to_owned()),
                        supports_usage: false,
                    }),
                },
                selectable: false,
                provider_info: None,
                accounts: Vec::new(),
                checked: None,
            },
        );
        let shared = Arc::clone(&backend) as Arc<dyn Backend>;
        let store = cx.new(|_| Store::for_tests(shared));

        store.update(cx, |store, cx| {
            store.switch_room(room, cx);
            store.take_state_for_tests(
                state(json!({
                    "room": 3,
                    "roomAccount": {
                        "provider": "gemini",
                        "mode": "providerManaged",
                        "own": false,
                        "label": "Google AI Ultra",
                        "available": true
                    }
                })),
                cx,
            );
        });
        cx.run_until_parked();
        store.read_with(cx, |store, _| {
            let page = store.room_account_page(room).expect("gemini page loaded");
            assert!(!page.selectable);
            assert_eq!(page.accounts.len(), 0);
            assert_eq!(store.room_account_badge().unwrap().used_5h, None);
        });
    }
}
