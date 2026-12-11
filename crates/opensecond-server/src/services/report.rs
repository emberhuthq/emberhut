//! Report mode's notes kernel shim delegating hourly peer deduplication and digest tracking to
//! `opensecond-plugin-briefings`.

use std::net::IpAddr;
use std::sync::Arc;

use opensecond_core::Clock;
use opensecond_plugin_briefings::report::ReportTracker;

/// When each address was last noted, backed by [`ReportTracker`].
#[derive(Clone, Debug)]
pub struct ReportLog {
    clock: Arc<dyn Clock>,
    tracker: ReportTracker,
}

impl ReportLog {
    /// A log that tells the time with `clock` using a standalone [`ReportTracker`].
    #[must_use]
    pub fn new(clock: Arc<dyn Clock>) -> Self {
        Self::with_tracker(clock, ReportTracker::new())
    }

    /// A log sharing `tracker` with [`opensecond_plugin_briefings::BriefingsPlugin`].
    #[must_use]
    pub fn with_tracker(clock: Arc<dyn Clock>, tracker: ReportTracker) -> Self {
        Self { clock, tracker }
    }

    /// Notes that a request from `peer` (when known) to `path` had no session; `true` when it
    /// was logged, `false` when that address was logged within the hour.
    pub fn note(&self, peer: Option<IpAddr>, path: &str) -> bool {
        let now = self.clock.now();
        if !self.tracker.note_at(now, peer, path) {
            return false;
        }
        let address = peer.map_or_else(|| "an unknown address".to_owned(), |ip| ip.to_string());
        tracing::info!(
            %address,
            path,
            "report mode: a request had no session; enforcing would refuse it"
        );
        true
    }
}

#[cfg(test)]
mod tests {
    use std::net::Ipv4Addr;

    use jiff::{SignedDuration, Timestamp};
    use opensecond_core::ManualClock;

    use super::*;

    #[test]
    fn each_address_is_noted_once_an_hour() {
        let clock = Arc::new(ManualClock::new(
            Timestamp::from_second(1_800_000_000).unwrap(),
        ));
        let log = ReportLog::new(Arc::clone(&clock) as Arc<dyn Clock>);
        let here = Some(IpAddr::V4(Ipv4Addr::LOCALHOST));
        assert!(log.note(here, "/api/state"));
        assert!(!log.note(here, "/api/live"));
        assert!(log.note(None, "/api/state"), "another address");
        clock.advance(SignedDuration::from_mins(60));
        assert!(log.note(here, "/api/state"));
    }
}
