//! A room's execution target (`GET`/`POST /api/rooms/{id}/target`, the state's `roomTarget`):
//! whether turns run on the server (`auto`) or on a pinned hut + folder. Cached per room so the
//! model picker can disable target-incompatible models immediately and the target picker /
//! offline banner act with optimistic feedback.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

use emberhut_api::ids::{MachineId, RoomId};
use emberhut_api::room_target::{RoomTarget, RoomTargetChange, RoomTargetPage, TargetBadge};
use emberhut_api::runner::new_session::{FolderList, FolderQuery};
use gpui_kit::AppContext as _;
use gpui_kit::Context;

use crate::backend::Error;
use crate::store::{Store, update_or_log};

/// How long an optimistic choice counts over the state's word.
const HOLD: Duration = Duration::from_secs(10);

#[derive(Debug)]
struct AskedTarget {
    room: RoomId,
    badge: TargetBadge,
    at: Instant,
}

/// Cached room target pages, pending changes, and recent folder suggestions per hut.
#[derive(Debug, Default)]
pub(crate) struct RoomTargets {
    pages: HashMap<RoomId, RoomTargetPage>,
    loading: HashSet<RoomId>,
    fetched_for: Option<(RoomId, TargetBadge)>,
    asked: Option<AskedTarget>,
    problem: Option<String>,
    folders: HashMap<String, Vec<String>>,
    folders_loading: HashSet<String>,
}

impl RoomTargets {
    fn shown(
        &self,
        room: RoomId,
        state: Option<&TargetBadge>,
        now: Instant,
    ) -> Option<TargetBadge> {
        if let Some(asked) = self
            .asked
            .as_ref()
            .filter(|asked| asked.room == room && now.duration_since(asked.at) < HOLD)
        {
            return Some(asked.badge.clone());
        }
        state.cloned()
    }
}

/// Predicts the badge shown in the room's header while `POST /api/rooms/{id}/target` runs.
#[must_use]
pub(crate) fn badge_after(page: &RoomTargetPage, change: &RoomTargetChange) -> Option<TargetBadge> {
    if change.server_once {
        let mut badge = page.current.clone();
        badge.waiting = false;
        return Some(badge);
    }
    match change.target.as_ref()? {
        RoomTarget::Auto => Some(TargetBadge::server()),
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
            let online = page
                .huts
                .iter()
                .find(|h| h.machine == pinned.machine)
                .is_none_or(|h| h.online);
            Some(TargetBadge {
                label: format!("{hut} · {folder}"),
                machine: Some(pinned.machine.clone()),
                folder: Some(pinned.cwd.clone()),
                online,
                own: true,
                waiting: false,
            })
        }
    }
}

/// Collects recent, project, and child folder paths from `GET /api/runner/folders` without
/// duplicates, preserving order.
#[must_use]
pub(crate) fn collect_folders(list: &FolderList) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for folder in list
        .recent
        .iter()
        .chain(list.projects.iter())
        .chain(list.folders.iter())
    {
        let path = folder.path.trim();
        if !path.is_empty() && !out.iter().any(|seen| seen == path) {
            out.push(path.to_owned());
        }
    }
    out
}

fn target_problem(error: &Error) -> String {
    let why = error
        .server_message()
        .map_or_else(|| error.to_string(), str::to_owned);
    format!("Not changed: {why}")
}

impl Store {
    /// The open room's target badge, if known.
    #[must_use]
    pub(crate) fn room_target_badge(&self) -> Option<TargetBadge> {
        let state = self
            .state
            .as_ref()
            .and_then(|state| state.room_target.as_ref());
        self.settings
            .room_targets
            .shown(self.room(), state, Instant::now())
    }

    /// Cached target page for `room` (huts, pinnable flag, unavailable models).
    #[must_use]
    pub(crate) fn room_target_page(&self, room: RoomId) -> Option<&RoomTargetPage> {
        self.settings.room_targets.pages.get(&room)
    }

    /// Why the last target change failed, if any.
    #[must_use]
    pub(crate) fn room_target_problem(&self) -> Option<&str> {
        self.settings.room_targets.problem.as_deref()
    }

    /// Recent / known folder paths on `machine` from `GET /api/runner/folders`.
    #[must_use]
    pub(crate) fn hut_folders(&self, machine: &str) -> &[String] {
        self.settings
            .room_targets
            .folders
            .get(machine)
            .map_or(&[], Vec::as_slice)
    }

    /// Fetches `room`'s target page unless one is already in flight.
    pub(crate) fn load_room_target(&mut self, room: RoomId, cx: &mut Context<'_, Self>) {
        let targets = &mut self.settings.room_targets;
        if !targets.loading.insert(room) {
            return;
        }
        let backend = Arc::clone(&self.backend);
        cx.spawn(async move |this, cx| {
            let reply = cx
                .background_spawn(async move { backend.room_target(room) })
                .await;
            update_or_log(&this, cx, |store, cx| {
                let targets = &mut store.settings.room_targets;
                targets.loading.remove(&room);
                match reply {
                    Ok(page) => {
                        targets.pages.insert(room, page);
                    }
                    Err(error) => {
                        log::debug!("room_target({room}) failed: {error}");
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// Fetches starter/recent folders on `machine` unless already in flight.
    pub(crate) fn load_hut_folders(&mut self, machine: MachineId, cx: &mut Context<'_, Self>) {
        let key = machine.as_str().to_owned();
        let targets = &mut self.settings.room_targets;
        if !targets.folders_loading.insert(key.clone()) {
            return;
        }
        let backend = Arc::clone(&self.backend);
        cx.spawn(async move |this, cx| {
            let reply = cx
                .background_spawn(async move {
                    backend.runner_folders(&FolderQuery {
                        machine,
                        path: None,
                    })
                })
                .await;
            update_or_log(&this, cx, |store, cx| {
                let targets = &mut store.settings.room_targets;
                targets.folders_loading.remove(&key);
                if let Ok(list) = reply {
                    targets.folders.insert(key, collect_folders(&list));
                    cx.notify();
                }
            });
        })
        .detach();
    }

    /// Keeps `room`'s target page in sync with the open room's `state.roomTarget` badge so
    /// target-unavailable models are always known before opening the model picker.
    pub(in crate::store) fn room_target_follows_state(&mut self, cx: &mut Context<'_, Self>) {
        let Some(state) = self.state.as_ref() else {
            return;
        };
        let Some(badge) = state.room_target.clone() else {
            return;
        };
        let room = self.room();
        let targets = &self.settings.room_targets;
        let agrees = targets
            .pages
            .get(&room)
            .is_some_and(|page| page.current == badge);
        let now = (room, badge);
        if !agrees && targets.fetched_for.as_ref() != Some(&now) {
            self.settings.room_targets.fetched_for = Some(now);
            self.load_room_target(room, cx);
        }
    }

    /// Changes `room`'s execution target or triggers a one-time server answer (`server_once`).
    pub(crate) fn choose_room_target(
        &mut self,
        room: RoomId,
        change: RoomTargetChange,
        cx: &mut Context<'_, Self>,
    ) {
        let targets = &mut self.settings.room_targets;
        let at = Instant::now();
        targets.asked = targets
            .pages
            .get(&room)
            .and_then(|page| badge_after(page, &change))
            .map(|badge| AskedTarget { room, badge, at });
        targets.problem = None;
        let (backend, kicker) = (Arc::clone(&self.backend), self.kicker.clone());
        cx.spawn(async move |this, cx| {
            let sent = change.clone();
            let reply = cx
                .background_spawn(async move { backend.set_room_target(room, &sent) })
                .await;
            kicker.kick();
            update_or_log(&this, cx, |store, cx| {
                let targets = &mut store.settings.room_targets;
                if targets.asked.as_ref().is_some_and(|a| a.at != at) {
                    return;
                }
                match reply {
                    Ok(page) => {
                        targets.asked = Some(AskedTarget {
                            room,
                            badge: page.current.clone(),
                            at,
                        });
                        targets.fetched_for = Some((room, page.current.clone()));
                        targets.pages.insert(room, page);
                    }
                    Err(error) => {
                        targets.asked = None;
                        targets.problem = Some(target_problem(&error));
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
    use emberhut_api::room_target::{PinnedTarget, TargetHut};
    use emberhut_api::runner::new_session::Folder;

    use super::*;

    #[test]
    fn predicts_badge_for_pin_auto_and_server_once() {
        let page = RoomTargetPage {
            room: RoomId::new(2),
            target: RoomTarget::Auto,
            current: TargetBadge::server(),
            pinnable: true,
            why: None,
            huts: vec![TargetHut {
                machine: "workstation".into(),
                label: "Workstation".to_owned(),
                online: false,
                acp: false,
            }],
            unavailable: Vec::new(),
        };
        let pinned = badge_after(
            &page,
            &RoomTargetChange {
                target: Some(RoomTarget::Pinned(PinnedTarget {
                    machine: "workstation".into(),
                    cwd: "~/api/".to_owned(),
                    worktree: true,
                })),
                server_once: false,
            },
        )
        .unwrap();
        assert_eq!(pinned.label, "Workstation · api");
        assert!(!pinned.online);
        assert!(pinned.own);

        let auto = badge_after(
            &page,
            &RoomTargetChange {
                target: Some(RoomTarget::Auto),
                server_once: false,
            },
        )
        .unwrap();
        assert_eq!(auto, TargetBadge::server());

        let waiting_page = RoomTargetPage {
            current: TargetBadge {
                waiting: true,
                ..pinned
            },
            ..page
        };
        let once = badge_after(
            &waiting_page,
            &RoomTargetChange {
                target: None,
                server_once: true,
            },
        )
        .unwrap();
        assert!(!once.waiting);
    }

    #[test]
    fn collect_folders_deduplicates_preserving_priority() {
        let f = |path: &str| Folder {
            path: path.to_owned(),
            name: None,
            git: Some(true),
            used: None,
        };
        let list = FolderList {
            recent: vec![f("~/api"), f("~/web")],
            projects: vec![f("~/web"), f("~/docs")],
            folders: vec![f("~/api"), f("~/scratch")],
            ..FolderList::default()
        };
        assert_eq!(
            collect_folders(&list),
            vec!["~/api", "~/web", "~/docs", "~/scratch"]
        );
    }
}
