//! Adaptive 60fps text reveal pacer for streaming assistant responses.
//!
//! Smooths bursty 30ms SSE chunks into steady frame-paced character/word progression while
//! automatically speeding up when a large backlog builds, and snaps immediately when Reduce Motion
//! is enabled.

use std::time::{Duration, Instant};

/// Minimum frame delta clamped for deterministic catch-up math.
const MIN_DT: Duration = Duration::from_millis(1);
/// Maximum frame delta so focus changes or stalls don't over-jump unfairly.
const MAX_DT: Duration = Duration::from_millis(50);
/// Default frame delta on the first tick before a prior timestamp exists.
const INITIAL_DT: Duration = Duration::from_millis(16);
/// Baseline reveal rate in bytes/second during calm token streaming.
const BASE_RATE_PER_SEC: f64 = 110.0;
/// Backlog multiplier (bytes/second per buffered byte) so long bursts catch up smoothly.
const CATCH_UP_GAIN: f64 = 7.5;

/// Frame-by-frame text reveal pacer scoped to a single turn.
#[derive(Clone, Debug, Default)]
pub(crate) struct TextPacer {
    turn_id: Option<u64>,
    target: String,
    shown_bytes: usize,
    last_tick: Option<Instant>,
}

impl TextPacer {
    /// Clears revealed progress back to empty.
    pub(crate) fn reset(&mut self) {
        self.turn_id = None;
        self.target.clear();
        self.shown_bytes = 0;
        self.last_tick = None;
    }

    /// Synchronizes the pacer with the latest server text for `turn_id`.
    pub(crate) fn sync(&mut self, turn_id: Option<u64>, target: &str, reduced_motion: bool) {
        let same_turn = self.turn_id == turn_id;
        let prefix_intact = self.shown_bytes <= target.len()
            && self.shown_bytes <= self.target.len()
            && target.is_char_boundary(self.shown_bytes)
            && target.as_bytes()[..self.shown_bytes] == self.target.as_bytes()[..self.shown_bytes];

        if !same_turn || !prefix_intact {
            self.turn_id = turn_id;
            self.shown_bytes = 0;
            self.last_tick = None;
        }
        if self.target != target {
            self.target.clear();
            self.target.push_str(target);
        }
        if reduced_motion {
            self.shown_bytes = self.target.len();
            self.last_tick = None;
        }
    }

    /// Advances the revealed prefix at `now`, returning `true` when the visible slice changed.
    pub(crate) fn tick(&mut self, now: Instant, reduced_motion: bool) -> bool {
        if self.shown_bytes >= self.target.len() {
            self.last_tick = None;
            return false;
        }
        if reduced_motion {
            self.shown_bytes = self.target.len();
            self.last_tick = None;
            return true;
        }

        let dt = self
            .last_tick
            .map_or(INITIAL_DT, |prev| now.saturating_duration_since(prev))
            .clamp(MIN_DT, MAX_DT);
        self.last_tick = Some(now);

        let remaining = self.target.len() - self.shown_bytes;
        #[expect(
            clippy::cast_precision_loss,
            reason = "remaining streaming buffer size is small prose text"
        )]
        let rate = BASE_RATE_PER_SEC + (remaining as f64) * CATCH_UP_GAIN;
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "step is positive and bounded below buffer size"
        )]
        let step = (rate * dt.as_secs_f64()).ceil().max(1.0) as usize;
        let mut next = (self.shown_bytes.saturating_add(step)).min(self.target.len());
        while next < self.target.len() && !self.target.is_char_boundary(next) {
            next += 1;
        }

        let changed = next != self.shown_bytes;
        self.shown_bytes = next;
        if self.shown_bytes >= self.target.len() {
            self.last_tick = None;
        }
        changed
    }

    /// Currently revealed UTF-8 prefix.
    #[must_use]
    pub(crate) fn visible(&self) -> &str {
        &self.target[..self.shown_bytes.min(self.target.len())]
    }

    /// Whether buffered characters remain waiting to be revealed.
    #[must_use]
    pub(crate) fn is_catching_up(&self) -> bool {
        self.shown_bytes < self.target.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adaptive_reveal_catches_up_on_utf8_boundaries() {
        let mut pacer = TextPacer::default();
        let t0 = Instant::now();
        let text = "Hello ✨ world! This is a smooth streaming sentence.";
        pacer.sync(Some(1), text, false);
        assert_eq!(pacer.visible(), "");
        assert!(pacer.is_catching_up());

        assert!(pacer.tick(t0, false));
        assert_ne!(pacer.visible(), "");
        assert!(pacer.visible().len() < text.len());

        let mut t = t0;
        for _ in 0..80 {
            t += Duration::from_millis(16);
            pacer.tick(t, false);
        }
        assert_eq!(pacer.visible(), text);
        assert!(!pacer.is_catching_up());
    }

    #[test]
    fn reduced_motion_snaps_immediately() {
        let mut pacer = TextPacer::default();
        pacer.sync(Some(2), "Immediate response", true);
        assert_eq!(pacer.visible(), "Immediate response");
        assert!(!pacer.is_catching_up());
    }

    #[test]
    fn turn_change_or_shrink_resets_progress() {
        let mut pacer = TextPacer::default();
        let t0 = Instant::now();
        pacer.sync(Some(1), "First turn words", false);
        pacer.tick(t0, false);
        assert_ne!(pacer.visible(), "");

        pacer.sync(Some(2), "Second turn", false);
        assert_eq!(pacer.visible(), "");
    }
}
