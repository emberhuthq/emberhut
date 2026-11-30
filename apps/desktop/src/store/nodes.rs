//! Node card editing and sideways link management backed by `/api/rooms/{id}/card` and
//! `/api/rooms/{id}/links`.

use std::sync::Arc;

use emberhut_api::ids::RoomId;
use emberhut_api::node::{
    CARD_MAX_CHARS, LinkKind, NodeCard, NodeLink, SetNodeCardRequest, SetNodeLinkRequest,
};
use gpui_kit::{AppContext as _, Context};

use super::{Store, update_or_log};

/// Per-room transient status for node card & sideways-link mutations.
#[derive(Debug, Default)]
pub(crate) struct NodeState {
    pub(super) busy: bool,
    pub(super) problem: Option<String>,
}

impl NodeState {
    pub(super) fn reset(&mut self) {
        self.busy = false;
        self.problem = None;
    }
}

impl Store {
    /// Distilled node card of the currently open room, from its latest state poll or mutation.
    #[must_use]
    pub(crate) fn node_card(&self) -> Option<&NodeCard> {
        self.state
            .as_ref()
            .and_then(|state| state.node_card.as_ref())
            .filter(|card| card.room == self.room)
    }

    /// Sideways links connected to the currently open room.
    #[must_use]
    pub(crate) fn node_links(&self) -> &[NodeLink] {
        self.state
            .as_ref()
            .filter(|state| state.room == self.room)
            .map_or(&[], |state| state.node_links.as_slice())
    }

    /// Whether a card or link mutation is currently in flight.
    #[must_use]
    pub(crate) const fn node_busy(&self) -> bool {
        self.nodes.busy
    }

    /// Last validation or server error from saving a card or changing a link.
    #[must_use]
    pub(crate) fn node_problem(&self) -> Option<&str> {
        self.nodes.problem.as_deref()
    }

    /// Clears the transient node card/link error banner.
    pub(crate) fn clear_node_problem(&mut self, cx: &mut Context<'_, Self>) {
        self.nodes.problem = None;
        cx.notify();
    }

    /// Candidate destination nodes for creating a new sideways link from [`Self::room`].
    #[must_use]
    pub(crate) fn link_targets(&self) -> Vec<(RoomId, String)> {
        let Some(state) = self.state.as_ref() else {
            return Vec::new();
        };
        let mut out = Vec::new();
        let switcher = self.switcher();
        if self.room != RoomId::MAIN {
            out.push((RoomId::MAIN, self.ember_name().to_owned()));
        }
        for row in switcher.listed() {
            if row.id != self.room {
                out.push((row.id, row.name.clone()));
            }
        }
        for row in &state.rooms {
            if !row.is_main()
                && row.task.is_none()
                && row.active
                && row.id != self.room
                && !out.iter().any(|(id, _)| *id == row.id)
            {
                out.push((row.id, row.name.clone()));
            }
        }
        for thread in &state.task_threads {
            if thread.room != self.room && !out.iter().any(|(id, _)| *id == thread.room) {
                out.push((thread.room, format!("{} · {}", thread.key, thread.title)));
            }
        }
        out
    }

    /// Saves or replaces the current room's distilled node card (`<= 1 500` chars).
    pub(crate) fn save_node_card(&mut self, summary: &str, cx: &mut Context<'_, Self>) {
        if self.nodes.busy {
            return;
        }
        let trimmed = summary.trim();
        if trimmed.is_empty() {
            self.nodes.problem = Some("Card summary cannot be empty.".to_owned());
            cx.notify();
            return;
        }
        if trimmed.chars().count() > CARD_MAX_CHARS {
            self.nodes.problem = Some(format!("Card summary exceeds {CARD_MAX_CHARS} characters."));
            cx.notify();
            return;
        }
        let room = self.room;
        let request = SetNodeCardRequest {
            summary: trimmed.to_owned(),
        };
        self.nodes.busy = true;
        self.nodes.problem = None;
        cx.notify();
        let (backend, kicker) = (Arc::clone(&self.backend), self.kicker.clone());
        cx.spawn(async move |this, cx| {
            let reply = cx
                .background_spawn(async move { backend.set_room_card(room, &request) })
                .await;
            update_or_log(&this, cx, |store, cx| {
                store.nodes.busy = false;
                match reply {
                    Ok(card) => {
                        if let Some(state) = store.state.as_mut().filter(|s| s.room == room) {
                            state.node_card = Some(card);
                        }
                        store.nodes.problem = None;
                        kicker.kick();
                    }
                    Err(error) => {
                        store.nodes.problem = Some(error.to_string());
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// Adds or updates a sideways link from the current room to `to`.
    pub(crate) fn add_node_link(
        &mut self,
        to: RoomId,
        kind: LinkKind,
        note: Option<String>,
        cx: &mut Context<'_, Self>,
    ) {
        if self.nodes.busy {
            return;
        }
        let room = self.room;
        let clean_note = note.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty());
        let request = SetNodeLinkRequest {
            to,
            kind,
            note: clean_note,
        };
        self.nodes.busy = true;
        self.nodes.problem = None;
        cx.notify();
        let (backend, kicker) = (Arc::clone(&self.backend), self.kicker.clone());
        cx.spawn(async move |this, cx| {
            let reply = cx
                .background_spawn(async move { backend.set_room_link(room, &request) })
                .await;
            update_or_log(&this, cx, |store, cx| {
                store.nodes.busy = false;
                match reply {
                    Ok(saved) => {
                        if let Some(state) = store.state.as_mut().filter(|s| s.room == room) {
                            if let Some(existing) =
                                state.node_links.iter_mut().find(|l| l.id == saved.link.id)
                            {
                                *existing = saved.link;
                            } else {
                                state.node_links.push(saved.link);
                            }
                        }
                        store.nodes.problem = None;
                        kicker.kick();
                    }
                    Err(error) => {
                        store.nodes.problem = Some(error.to_string());
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// Removes sideways link `link_id` connected to the current room.
    pub(crate) fn drop_node_link(&mut self, link_id: i64, cx: &mut Context<'_, Self>) {
        if self.nodes.busy {
            return;
        }
        let room = self.room;
        self.nodes.busy = true;
        self.nodes.problem = None;
        cx.notify();
        let (backend, kicker) = (Arc::clone(&self.backend), self.kicker.clone());
        cx.spawn(async move |this, cx| {
            let reply = cx
                .background_spawn(async move { backend.drop_room_link(room, link_id) })
                .await;
            update_or_log(&this, cx, |store, cx| {
                store.nodes.busy = false;
                match reply {
                    Ok(_) => {
                        if let Some(state) = store.state.as_mut().filter(|s| s.room == room) {
                            state.node_links.retain(|l| l.id != link_id);
                        }
                        store.nodes.problem = None;
                        kicker.kick();
                    }
                    Err(error) => {
                        store.nodes.problem = Some(error.to_string());
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }
}
