//! One race, as a state machine over timed events (`docs/connect.md`, "The race" and "Moving
//! back"): which checks start when, which route is taken, when a better one is moved to, and
//! when the race is over. It keeps no clock and starts no thread, so a timeline of answers
//! gives the same steps every time.

use std::cmp::{Ordering, Reverse};
use std::time::{Duration, Instant};

/// The numbers of `docs/connect.md`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub struct Timings {
    /// How long after its start a race takes the best route that has answered: 500 ms.
    pub head_start: Duration,
    /// How long a race waits for any answer: 2.5 s.
    pub timeout: Duration,
    /// How often the routes ranked above the one in use are checked: 60 s.
    pub move_back: Duration,
    /// How long two failed requests may be apart to hold a route down: 5 minutes.
    pub failure_window: Duration,
    /// The first hold-down: 10 minutes, doubled each time.
    pub hold_down: Duration,
    /// The longest hold-down: an hour.
    pub hold_down_max: Duration,
    /// How long a route carries requests before its hold-downs are forgotten: 10 minutes.
    pub hold_down_reset: Duration,
    /// How often `ssh` is tried while the relay is in use: 5 minutes.
    pub ssh_while_relayed: Duration,
    /// The longest wait between failed races: 60 s.
    pub backoff_max: Duration,
    /// The wait between failed races before doubling: 2 s.
    pub backoff_base: Duration,
}

impl Default for Timings {
    fn default() -> Self {
        Self {
            head_start: Duration::from_millis(500),
            timeout: Duration::from_millis(2500),
            move_back: Duration::from_secs(60),
            failure_window: Duration::from_mins(5),
            hold_down: Duration::from_mins(10),
            hold_down_max: Duration::from_hours(1),
            hold_down_reset: Duration::from_mins(10),
            ssh_while_relayed: Duration::from_mins(5),
            backoff_max: Duration::from_secs(60),
            backoff_base: Duration::from_secs(2),
        }
    }
}

impl Timings {
    /// The same timings with this head start and probe timeout (for tests of the threads that
    /// run a race, whose waits are real).
    #[must_use]
    pub fn with_race(mut self, head_start: Duration, timeout: Duration) -> Self {
        self.head_start = head_start;
        self.timeout = timeout;
        self
    }

    /// The window the wait before the next race is drawn from after `failed` failed races in a
    /// row: `min(60 s, 2 s × 2^failed)`.
    #[must_use]
    pub fn backoff_window(&self, failed: u32) -> Duration {
        let doubled = 2_u32
            .checked_pow(failed)
            .and_then(|factor| self.backoff_base.checked_mul(factor));
        doubled.map_or(self.backoff_max, |window| window.min(self.backoff_max))
    }

    /// The length of a route's hold-down after `times` before it in a row: 10 minutes doubled
    /// `times` times, up to an hour.
    #[must_use]
    pub fn hold_down_for(&self, times: u32) -> Duration {
        let doubled = 2_u32
            .checked_pow(times)
            .and_then(|factor| self.hold_down.checked_mul(factor));
        doubled.map_or(self.hold_down_max, |length| length.min(self.hold_down_max))
    }
}

/// A route in a race.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Candidate {
    /// The caller's name for it, given back in [`Step`]s.
    pub(crate) id: u64,
    /// Its rank, best first.
    pub(crate) rank: u8,
    /// Its place in the person's order (`u32::MAX` when it has none).
    pub(crate) order: u32,
    /// When it last carried a request.
    pub(crate) last_used: Option<Instant>,
    /// Whether its check starts only once no better-ranked route answered within the head
    /// start (`ssh`, whose forward is a process of its own).
    pub(crate) deferred: bool,
}

/// What the race asks of its runner.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Step {
    /// Start checking this route.
    Start(u64),
    /// Take this route: the race's first choice.
    Choose(u64),
    /// Move to this route, which is ranked above the one taken.
    Move(u64),
    /// No route answered: the machine is unreachable.
    Unreachable,
    /// The race is over: nothing it still waits for could change the choice.
    Done,
}

/// How a race began.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Mode {
    /// Every route, from no choice.
    Full,
    /// Only the routes ranked above the one in use, which is kept unless one answers
    /// (`docs/connect.md`, "Moving back").
    MoveBack {
        /// The rank of the route in use.
        in_use: u8,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Check {
    /// Not started yet (a deferred check before the head start).
    Waiting,
    /// Started, with no outcome yet.
    Checking,
    /// Answered, at this time.
    Answered(Instant),
    /// Failed, timed out, or never started.
    Over,
}

/// One race.
#[derive(Debug)]
pub(crate) struct Race {
    candidates: Vec<Candidate>,
    checks: Vec<Check>,
    head_start_at: Instant,
    deadline: Instant,
    mode: Mode,
    /// The candidate taken (its index), once there is one.
    chosen: Option<usize>,
    head_start_passed: bool,
    done: bool,
}

impl Race {
    /// A race of `candidates`, starting at `start`. Its first steps come from
    /// [`begin`](Self::begin).
    pub(crate) fn new(
        candidates: Vec<Candidate>,
        start: Instant,
        timings: &Timings,
        mode: Mode,
    ) -> Self {
        let checks = vec![Check::Waiting; candidates.len()];
        Self {
            candidates,
            checks,
            head_start_at: start + timings.head_start,
            deadline: start + timings.timeout,
            mode,
            chosen: None,
            head_start_passed: false,
            done: false,
        }
    }

    /// The time every check must answer by.
    pub(crate) fn deadline(&self) -> Instant {
        self.deadline
    }

    /// The first steps: the checks that start at once.
    pub(crate) fn begin(&mut self, now: Instant) -> Vec<Step> {
        let mut steps = Vec::new();
        for (index, candidate) in self.candidates.iter().enumerate() {
            if !candidate.deferred {
                self.checks[index] = Check::Checking;
                steps.push(Step::Start(candidate.id));
            }
        }
        self.settle(now, &mut steps);
        steps
    }

    /// The route `id` answered at `now`.
    pub(crate) fn answered(&mut self, id: u64, now: Instant) -> Vec<Step> {
        self.outcome(id, now, true)
    }

    /// The route `id` failed at `now`.
    pub(crate) fn failed(&mut self, id: u64, now: Instant) -> Vec<Step> {
        self.outcome(id, now, false)
    }

    /// Time passed: it is `now`.
    pub(crate) fn tick(&mut self, now: Instant) -> Vec<Step> {
        let mut steps = Vec::new();
        self.settle(now, &mut steps);
        steps
    }

    /// When the race next needs a [`tick`](Self::tick), if it isn't over: the head start, or
    /// the deadline.
    pub(crate) fn next_wake(&self) -> Option<Instant> {
        if self.done {
            None
        } else if self.head_start_passed {
            Some(self.deadline)
        } else {
            Some(self.head_start_at)
        }
    }

    /// Whether the race is over.
    pub(crate) fn is_done(&self) -> bool {
        self.done
    }

    fn outcome(&mut self, id: u64, now: Instant, answered: bool) -> Vec<Step> {
        let mut steps = Vec::new();
        if self.done || now > self.deadline {
            self.settle(now, &mut steps);
            return steps;
        }
        if let Some(index) = self.candidates.iter().position(|c| c.id == id)
            && self.checks[index] == Check::Checking
        {
            self.checks[index] = if answered {
                Check::Answered(now)
            } else {
                Check::Over
            };
        }
        self.settle(now, &mut steps);
        steps
    }

    /// The rank the race's choice holds now: the route taken, or the route in use while moving
    /// back.
    fn held_rank(&self) -> Option<u8> {
        match (self.chosen, self.mode) {
            (Some(index), _) => Some(self.candidates[index].rank),
            (None, Mode::MoveBack { in_use }) => Some(in_use),
            (None, Mode::Full) => None,
        }
    }

    fn pending(&self) -> impl Iterator<Item = &Candidate> {
        self.candidates
            .iter()
            .zip(&self.checks)
            .filter(|(_, check)| matches!(check, Check::Waiting | Check::Checking))
            .map(|(candidate, _)| candidate)
    }

    /// The best of the routes that answered: the best rank, then the person's order, then the
    /// first to answer, then the most recently used.
    fn best_answered(&self) -> Option<usize> {
        (0..self.candidates.len())
            .filter(|&index| matches!(self.checks[index], Check::Answered(..)))
            .min_by(|&a, &b| self.compare(a, b))
    }

    fn compare(&self, a: usize, b: usize) -> Ordering {
        let key = |index: usize| {
            let candidate = &self.candidates[index];
            let answer = match self.checks[index] {
                Check::Answered(at) => Some(at),
                _ => None,
            };
            (
                candidate.rank,
                candidate.order,
                answer,
                Reverse(candidate.last_used),
            )
        };
        key(a).cmp(&key(b))
    }

    fn settle(&mut self, now: Instant, steps: &mut Vec<Step>) {
        if self.done {
            return;
        }
        if now >= self.deadline {
            for check in &mut self.checks {
                if matches!(check, Check::Waiting | Check::Checking) {
                    *check = Check::Over;
                }
            }
        }
        if now >= self.head_start_at {
            self.head_start_passed = true;
        }
        let best = self.best_answered();
        match (self.held_rank(), best) {
            (None, Some(best)) => {
                let candidate = self.candidates[best];
                // Every route still checking comes after it (by rank, then the person's
                // order): the head start can't change the choice, so it is taken at once.
                let unbeatable = self
                    .pending()
                    .all(|other| (candidate.rank, candidate.order) < (other.rank, other.order));
                if self.head_start_passed || unbeatable {
                    self.chosen = Some(best);
                    steps.push(Step::Choose(candidate.id));
                }
            }
            (Some(held), Some(best)) if self.candidates[best].rank < held => {
                self.chosen = Some(best);
                steps.push(Step::Move(self.candidates[best].id));
            }
            _ => {}
        }
        // A deferred check starts once the head start passed with nothing better taken.
        self.start_deferred(steps);
        let over = match self.held_rank() {
            Some(held) => self.pending().all(|other| other.rank >= held),
            None => self.pending().next().is_none(),
        };
        if over {
            if self.held_rank().is_none() {
                steps.push(Step::Unreachable);
            }
            self.done = true;
            steps.push(Step::Done);
        }
    }

    /// Starts the deferred checks once no better-ranked route answered within the head start;
    /// a deferred check that a better-ranked answer makes pointless is never started.
    fn start_deferred(&mut self, steps: &mut Vec<Step>) {
        let best_rank = self
            .best_answered()
            .map(|index| self.candidates[index].rank);
        let held = self.held_rank();
        for index in 0..self.candidates.len() {
            if self.checks[index] != Check::Waiting {
                continue;
            }
            let rank = self.candidates[index].rank;
            let beaten =
                best_rank.is_some_and(|best| best < rank) || held.is_some_and(|held| held <= rank);
            // Every better-ranked check is over without an answer: waiting longer can't help.
            let nothing_better_left = self
                .candidates
                .iter()
                .zip(&self.checks)
                .filter(|(other, _)| other.rank < rank)
                .all(|(_, check)| *check == Check::Over);
            if beaten {
                if self.head_start_passed || held.is_some_and(|held| held <= rank) {
                    self.checks[index] = Check::Over;
                }
            } else if self.head_start_passed || nothing_better_left {
                self.checks[index] = Check::Checking;
                steps.push(Step::Start(self.candidates[index].id));
            }
        }
    }
}
