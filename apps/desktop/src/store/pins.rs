//! Room pinned messages: reading the active room's pinned list and pinning/unpinning with
//! immediate optimistic feedback and poll kickoff.

use std::collections::HashSet;
use std::sync::Arc;

use emberhut_api::chat::{FileKind, PinnedMessage};
use emberhut_api::ids::MessageId;
use emberhut_api::time::Timestamp;
use emberhut_core::message::preview;
use gpui_kit::{AppContext as _, Context};

use super::{Store, update_or_log};

const PREVIEW_CHARS: usize = 160;

impl Store {
    /// Pinned messages of the open room, newest-pinned first.
    #[must_use]
    pub(crate) fn pinned(&self) -> &[PinnedMessage] {
        self.state
            .as_ref()
            .filter(|state| state.room == self.room)
            .map_or(&[], |state| state.pinned.as_slice())
    }

    /// Monotonic revision bumped whenever pinned state changes, so virtualized rows remeasure.
    #[must_use]
    pub(crate) const fn pinned_revision(&self) -> u64 {
        self.pinned_revision
    }

    /// Pins `message_id` in its room, applying optimistic feedback before the request settles.
    pub(crate) fn pin_message(&mut self, message_id: MessageId, cx: &mut Context<'_, Self>) {
        let room = self.room;
        let held = self
            .chats
            .messages(room)
            .iter()
            .find(|message| message.id == message_id)
            .cloned();
        if held.as_ref().is_some_and(|message| message.event) {
            return;
        }
        let prev_pinned = self
            .state
            .as_ref()
            .filter(|state| state.room == room)
            .map(|state| state.pinned.clone());

        if let Some(state) = self.state.as_mut().filter(|state| state.room == room)
            && !state.pinned.iter().any(|entry| entry.id == message_id)
            && let Some(message) = &held
        {
            let one_line: String = message
                .text
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ");
            let file = message
                .files
                .iter()
                .find(|file| file.kind != FileKind::File)
                .or_else(|| message.files.first())
                .cloned();
            let now = Timestamp::from(jiff::Timestamp::now().to_string());
            state.pinned.insert(
                0,
                PinnedMessage {
                    id: message.id,
                    mine: message.mine,
                    at: message.at.clone(),
                    pinned_at: now,
                    text: preview(&one_line, PREVIEW_CHARS),
                    file,
                },
            );
        }
        self.chats.set_pinned(room, message_id, true);
        self.pinned_revision = self.pinned_revision.wrapping_add(1);
        cx.notify();

        let (backend, kicker) = (Arc::clone(&self.backend), self.kicker.clone());
        cx.spawn(async move |this, cx| {
            let reply = cx
                .background_spawn(async move { backend.pin_message(message_id) })
                .await;
            update_or_log(&this, cx, |store, cx| {
                match reply {
                    Ok(reply) => {
                        let ids: HashSet<MessageId> =
                            reply.pinned.iter().map(|entry| entry.id).collect();
                        store.chats.sync_pinned(reply.room, &ids);
                        if let Some(state) = store
                            .state
                            .as_mut()
                            .filter(|state| state.room == reply.room)
                        {
                            state.pinned = reply.pinned;
                        }
                        store.pinned_revision = store.pinned_revision.wrapping_add(1);
                        kicker.kick();
                    }
                    Err(error) => {
                        if let Some(prev) = prev_pinned {
                            let ids: HashSet<MessageId> =
                                prev.iter().map(|entry| entry.id).collect();
                            store.chats.sync_pinned(room, &ids);
                            if let Some(state) =
                                store.state.as_mut().filter(|state| state.room == room)
                            {
                                state.pinned = prev;
                            }
                        } else {
                            store.chats.set_pinned(room, message_id, false);
                        }
                        store.pinned_revision = store.pinned_revision.wrapping_add(1);
                        store.show_action_problem(format!("Could not pin message: {error}"), cx);
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    /// Unpins `message_id` from its room, applying optimistic feedback before the request settles.
    pub(crate) fn unpin_message(&mut self, message_id: MessageId, cx: &mut Context<'_, Self>) {
        let room = self.room;
        let prev_pinned = self
            .state
            .as_ref()
            .filter(|state| state.room == room)
            .map(|state| state.pinned.clone());

        if let Some(state) = self.state.as_mut().filter(|state| state.room == room) {
            state.pinned.retain(|entry| entry.id != message_id);
        }
        self.chats.set_pinned(room, message_id, false);
        self.pinned_revision = self.pinned_revision.wrapping_add(1);
        cx.notify();

        let (backend, kicker) = (Arc::clone(&self.backend), self.kicker.clone());
        cx.spawn(async move |this, cx| {
            let reply = cx
                .background_spawn(async move { backend.unpin_message(message_id) })
                .await;
            update_or_log(&this, cx, |store, cx| {
                match reply {
                    Ok(reply) => {
                        let ids: HashSet<MessageId> =
                            reply.pinned.iter().map(|entry| entry.id).collect();
                        store.chats.sync_pinned(reply.room, &ids);
                        if let Some(state) = store
                            .state
                            .as_mut()
                            .filter(|state| state.room == reply.room)
                        {
                            state.pinned = reply.pinned;
                        }
                        store.pinned_revision = store.pinned_revision.wrapping_add(1);
                        kicker.kick();
                    }
                    Err(error) => {
                        if let Some(prev) = prev_pinned {
                            let ids: HashSet<MessageId> =
                                prev.iter().map(|entry| entry.id).collect();
                            store.chats.sync_pinned(room, &ids);
                            if let Some(state) =
                                store.state.as_mut().filter(|state| state.room == room)
                            {
                                state.pinned = prev;
                            }
                        }
                        store.pinned_revision = store.pinned_revision.wrapping_add(1);
                        store.show_action_problem(format!("Could not unpin message: {error}"), cx);
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }
}
