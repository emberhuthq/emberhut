//! Persisted setting for what sending a message does while a room is busy (`queue` vs
//! `interrupt`). The UI reflects a change at once until the server state catches up, or for
//! [`HOLD`] at most.

use std::sync::Arc;
use std::time::{Duration, Instant};

use emberhut_api::settings::SettingsAction;
use emberhut_api::talk::BusySendMode;
use gpui_kit::AppContext as _;
use gpui_kit::Context;

use crate::backend::Error;
use crate::store::{Store, update_or_log};

/// How long an optimistic choice counts over the polled server state.
const HOLD: Duration = Duration::from_secs(10);

/// Optimistic state and last failure for `busySendMode`.
#[derive(Debug, Default)]
pub(crate) struct BusySendModeSetting {
    asked: Option<(BusySendMode, Instant)>,
    problem: Option<String>,
}

impl BusySendModeSetting {
    #[must_use]
    fn current(&self, server: Option<BusySendMode>, now: Instant) -> BusySendMode {
        match self.asked {
            Some((mode, at)) if now.duration_since(at) < HOLD => mode,
            _ => server.unwrap_or_default(),
        }
    }
}

fn problem(error: &Error) -> String {
    let why = error
        .server_message()
        .map_or_else(|| error.to_string(), str::to_owned);
    format!("Sending while working not saved: {why}")
}

impl Store {
    /// Active behavior when sending a message in a busy room (`Queue` by default).
    #[must_use]
    pub(crate) fn busy_send_mode(&self) -> BusySendMode {
        let server = self.state.as_ref().and_then(|state| state.busy_send_mode);
        self.settings.busy_send_mode.current(server, Instant::now())
    }

    /// Why saving the busy-send preference failed, if the last attempt failed.
    #[must_use]
    pub(crate) fn busy_send_mode_problem(&self) -> Option<&str> {
        self.settings.busy_send_mode.problem.as_deref()
    }

    /// Updates how sending a message behaves while a room is working.
    pub(crate) fn set_busy_send_mode(&mut self, mode: BusySendMode, cx: &mut Context<'_, Self>) {
        let setting = &mut self.settings.busy_send_mode;
        setting.asked = Some((mode, Instant::now()));
        setting.problem = None;
        let (backend, kicker) = (Arc::clone(&self.backend), self.kicker.clone());
        cx.spawn(async move |this, cx| {
            let done = cx
                .background_spawn(
                    async move { backend.settings(SettingsAction::BusySendMode(mode)) },
                )
                .await;
            kicker.kick();
            update_or_log(&this, cx, |store, cx| {
                if let Err(error) = done {
                    let setting = &mut store.settings.busy_send_mode;
                    setting.asked = None;
                    setting.problem = Some(problem(&error));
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
    use super::*;

    #[test]
    fn what_was_asked_counts_until_hold_expires() {
        let now = Instant::now();
        let asked = BusySendModeSetting {
            asked: Some((BusySendMode::Interrupt, now)),
            problem: None,
        };
        assert_eq!(
            asked.current(Some(BusySendMode::Queue), now + Duration::from_secs(1)),
            BusySendMode::Interrupt
        );
        assert_eq!(
            asked.current(Some(BusySendMode::Queue), now + HOLD),
            BusySendMode::Queue
        );
        assert_eq!(
            BusySendModeSetting::default().current(None, now),
            BusySendMode::Queue
        );
    }
}
