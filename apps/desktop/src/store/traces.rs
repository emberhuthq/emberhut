//! Cached execution traces for assistant answers (`GET /api/messages/{id}/trace`).
//!
//! Traces are fetched lazily when the user expands a collapsed trace row under an answer;
//! bumping `revision` lets the virtualized chat list remeasure rows cleanly when a trace arrives.

use std::collections::HashMap;
use std::sync::Arc;

use emberhut_api::ids::MessageId;
use emberhut_api::trace::MessageTrace;
use gpui_kit::AppContext as _;
use gpui_kit::Context;

use crate::store::{Store, update_or_log};

/// Where fetching an answer's trace stands.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum TraceState {
    /// Fetching `GET /api/messages/{id}/trace`.
    Loading,
    /// Full persisted trace loaded.
    Loaded(MessageTrace),
    /// Fetch failed with a user-facing reason.
    Failed(String),
}

/// Per-message trace cache on [`Store`].
#[derive(Debug, Default)]
pub(crate) struct TraceCache {
    by_id: HashMap<MessageId, TraceState>,
    revision: u64,
}

impl Store {
    /// Incremented whenever any message's trace state finishes or retries, so views can
    /// remeasure expanded rows.
    #[must_use]
    pub(crate) const fn traces_revision(&self) -> u64 {
        self.traces.revision
    }

    /// Cached trace state for answer `id`.
    #[must_use]
    pub(crate) fn message_trace(&self, id: MessageId) -> Option<&TraceState> {
        self.traces.by_id.get(&id)
    }

    /// Fetches `id`'s trace unless already loading or loaded.
    pub(crate) fn load_message_trace(&mut self, id: MessageId, cx: &mut Context<'_, Self>) {
        if matches!(
            self.traces.by_id.get(&id),
            Some(TraceState::Loading | TraceState::Loaded(_))
        ) {
            return;
        }
        self.traces.by_id.insert(id, TraceState::Loading);
        self.traces.revision = self.traces.revision.wrapping_add(1);
        let backend = Arc::clone(&self.backend);
        cx.spawn(async move |this, cx| {
            let reply = cx
                .background_spawn(async move { backend.message_trace(id) })
                .await;
            update_or_log(&this, cx, |store, cx| {
                let next = match reply {
                    Ok(trace) => TraceState::Loaded(trace),
                    Err(error) => {
                        let msg = error
                            .server_message()
                            .map_or_else(|| error.to_string(), str::to_owned);
                        TraceState::Failed(msg)
                    }
                };
                store.traces.by_id.insert(id, next);
                store.traces.revision = store.traces.revision.wrapping_add(1);
                cx.notify();
            });
        })
        .detach();
        cx.notify();
    }
}
