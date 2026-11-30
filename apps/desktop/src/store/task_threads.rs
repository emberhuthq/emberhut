//! Task thread lookups, branching messages into tasks, and promoting untracked direct runner
//! sessions into anchored task threads.

use std::sync::Arc;

use emberhut_api::ids::{MessageId, RoomId, SessionId, TaskId};
use emberhut_api::task_thread::{
    AnchorThread, BranchTaskReply, BranchTaskRequest, ThreadMeta, TrackSessionReply,
    TrackSessionRequest,
};
use gpui_kit::{AppContext as _, Context, Task};

use super::tasks::pages::PageStatus;
use super::{Store, status, update_or_log};
use crate::backend::Error;

impl Store {
    /// Metadata for the currently open room when it is a task thread (`None` in ordinary rooms or
    /// while waiting for another room's state).
    #[must_use]
    pub(crate) fn thread_meta(&self) -> Option<&ThreadMeta> {
        self.state
            .as_ref()
            .and_then(|state| state.thread.as_ref())
            .filter(|thread| thread.room == self.room)
    }

    /// All task thread summaries visible to Sessions / parent lookups from the latest state.
    #[must_use]
    pub(crate) fn task_threads(&self) -> &[AnchorThread] {
        self.state
            .as_ref()
            .map_or(&[], |state| state.task_threads.as_slice())
    }

    /// Resolves the task thread room backing `task`, when `task` has an anchored thread.
    #[must_use]
    pub(crate) fn thread_room_of_task(&self, task: TaskId) -> Option<RoomId> {
        let state = self.state.as_ref();
        state
            .and_then(|s| {
                s.issues
                    .iter()
                    .find(|issue| issue.id == task)
                    .and_then(|issue| issue.thread_room)
            })
            .or_else(|| {
                state.and_then(|s| {
                    s.task_threads
                        .iter()
                        .find(|thread| thread.task == task)
                        .map(|thread| thread.room)
                })
            })
            .or_else(|| {
                state.and_then(|s| {
                    s.rooms
                        .iter()
                        .find(|room| room.task == Some(task))
                        .map(|room| room.id)
                })
            })
            .or_else(|| match self.tasks.page_status(task) {
                PageStatus::Ready(page) => page.thread.as_ref().map(|thread| thread.room),
                _ => None,
            })
    }

    /// Display name for `room` (using the ember's name for Main, the room's own name otherwise).
    #[must_use]
    pub(crate) fn room_name(&self, room: RoomId) -> String {
        if room == RoomId::MAIN {
            return self.ember_name().to_owned();
        }
        self.state
            .as_ref()
            .and_then(|state| state.rooms.iter().find(|row| row.id == room))
            .filter(|row| !row.name.trim().is_empty())
            .map_or_else(|| "Room".to_owned(), |row| row.name.clone())
    }

    /// Candidate parent rooms shown when promoting an untracked direct session ("Track as task"):
    /// excludes task threads and archived rooms, with Main first.
    #[must_use]
    pub(crate) fn track_target_rooms(&self) -> Vec<(RoomId, String)> {
        let Some(state) = self.state.as_ref() else {
            return vec![(RoomId::MAIN, self.ember_name().to_owned())];
        };
        let switcher = self.switcher();
        let mut out = Vec::new();
        if let Some(main) = switcher.main() {
            out.push((main.id, self.ember_name().to_owned()));
        } else {
            out.push((RoomId::MAIN, self.ember_name().to_owned()));
        }
        for row in switcher.listed() {
            out.push((row.id, row.name.clone()));
        }
        if out.is_empty() {
            for row in &state.rooms {
                if row.task.is_none() && row.active {
                    out.push((row.id, self.room_name(row.id)));
                }
            }
        }
        out
    }

    /// Branches `message` into a new task and its anchored task thread, then opens that thread.
    pub(crate) fn branch_message(
        &mut self,
        message: MessageId,
        request: BranchTaskRequest,
        cx: &mut Context<'_, Self>,
    ) -> Task<Result<BranchTaskReply, String>> {
        let (backend, kicker) = (Arc::clone(&self.backend), self.kicker.clone());
        let sending = self.in_flight.start();
        let task = cx.background_spawn(async move {
            let reply = backend.branch_message(message, &request);
            drop(sending);
            reply
        });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            match result {
                Ok(reply) => {
                    let room = reply.room;
                    update_or_log(&this, cx, |store, cx| {
                        store.switch_room(room, cx);
                    });
                    kicker.kick();
                    Ok(reply)
                }
                Err(error) => {
                    log::info!("couldn't branch message {message}: {error}");
                    Err(format!("Couldn't branch task: {}", error_reason(&error)))
                }
            }
        })
    }

    /// Promotes untracked runner `session` into a task thread anchored in `request.room`, then
    /// opens that thread without restarting the session.
    pub(crate) fn track_session(
        &mut self,
        session: SessionId,
        request: TrackSessionRequest,
        cx: &mut Context<'_, Self>,
    ) -> Task<Result<TrackSessionReply, String>> {
        let (backend, kicker) = (Arc::clone(&self.backend), self.kicker.clone());
        let sending = self.in_flight.start();
        let target_session = session.clone();
        let task = cx.background_spawn(async move {
            let reply = backend.track_session(&target_session, &request);
            drop(sending);
            reply
        });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            match result {
                Ok(reply) => {
                    let room = reply.room;
                    update_or_log(&this, cx, |store, cx| {
                        store.switch_room(room, cx);
                    });
                    kicker.kick();
                    Ok(reply)
                }
                Err(error) => {
                    log::info!("couldn't track session {session}: {error}");
                    Err(format!("Couldn't track session: {}", error_reason(&error)))
                }
            }
        })
    }

    /// Derives a concise task title proposal from a room message's text.
    #[must_use]
    pub(crate) fn branch_title_from_text(text: &str) -> String {
        let first = text
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .unwrap_or("Follow-up task");
        let cleaned = first.trim_start_matches(['#', '*', '-', '>', ' ']);
        let title = if cleaned.is_empty() { first } else { cleaned };
        let mut out: String = title.chars().take(80).collect();
        if title.chars().count() > 80 {
            out.push('…');
        }
        out
    }

    /// Whether `session` is an untracked direct session eligible for "Track as task".
    #[must_use]
    pub(crate) fn is_untracked_direct_session(session: &emberhut_api::work::RunnerSession) -> bool {
        session.direct && session.tasks.is_empty()
    }
}

fn error_reason(error: &Error) -> String {
    error
        .server_message()
        .map_or_else(|| status::problem(error), str::to_owned)
}
