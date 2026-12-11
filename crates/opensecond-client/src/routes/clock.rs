//! The time [`Routes`](super::Routes) keeps its timers by.

use std::fmt;
use std::time::{Instant, SystemTime};

/// A source of time, so the timers of [`Routes`](super::Routes) (the backoff, moving back,
/// hold-downs, the relay's waits) can be driven in tests without waiting for them.
///
/// A race's own waits (the head start and the probes' timeout) are measured from
/// [`now`](Self::now) but waited for on the thread's own timer, so a clock's `now` should keep
/// pace with real time between the jumps a test makes.
pub trait Clock: Send + Sync + fmt::Debug {
    /// The time now, for timers.
    fn now(&self) -> Instant;

    /// The time now on the calendar, for what is kept beside the session (when a route last
    /// answered, when its hold-down ends).
    fn system_time(&self) -> SystemTime;

    /// Blocks until [`now`](Self::now) is `deadline` or later.
    fn sleep_until(&self, deadline: Instant);
}

/// The system's clocks.
#[derive(Debug, Clone, Copy, Default)]
pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> Instant {
        Instant::now()
    }

    fn system_time(&self) -> SystemTime {
        SystemTime::now()
    }

    fn sleep_until(&self, deadline: Instant) {
        let wait = deadline.saturating_duration_since(Instant::now());
        if !wait.is_zero() {
            std::thread::sleep(wait);
        }
    }
}
