//! [`Routes`]: the transport in front of the route in use, which runs the races, the moves,
//! the hold-downs and the plain-HTTP rule.

use std::borrow::Cow;
use std::collections::HashMap;
use std::fmt;
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError, Weak};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime};

use opensecond_api::connect::{RouteKind, RouteList};
use opensecond_api::sealed;

use super::clock::Clock;
use super::dialer::{Dialers, RouteDialer, RouteFailure};
use super::known::{HoldDown, KnownRoute, RouteSource};
use super::network::{NetworkView, carries_token, may_carry_tokens};
use super::race::{Candidate, Mode, Race, Step, Timings};
use crate::transport::{
    Answer, FaultAction, Request, RouteFault, Timeouts, Transport, TransportError,
    TransportErrorKind,
};

/// Why [`Routes`] sent a request nowhere.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum RoutesError {
    /// No route answered the last race.
    #[error("can't reach the machine on any route")]
    Unreachable,
    /// A route answered, but none that may carry a token: a local network's plain `http`
    /// without a grant for this network, or a VPN address the device doesn't reach through
    /// its VPN.
    #[error("the routes that answered aren't encrypted, so they can't carry this request")]
    Unencrypted,
}

impl RoutesError {
    /// The reason in `error`, when [`Routes`] refused to send the request.
    #[must_use]
    pub fn of(error: &TransportError) -> Option<&Self> {
        error.inner().downcast_ref()
    }
}

/// A route's state, as Connections shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum RouteState {
    /// Requests go to it.
    InUse,
    /// It answered its last check.
    Answers,
    /// It didn't answer its last check.
    NoAnswer,
    /// It failed requests and is left out of races until `until`.
    HeldDown {
        /// When it is raced again.
        until: SystemTime,
    },
    /// It may not carry tokens on this network, being plain `http` ("skipped because
    /// unencrypted"); its probe may still answer.
    SkippedUnencrypted,
    /// This build can't check it: a kind with no dialer, or a relay route whose machine speaks
    /// no sealed version this build does.
    Unsupported,
    /// Not checked yet.
    NotChecked,
}

/// One route's status, for Connections.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct RouteStatus {
    /// Its kind.
    pub kind: RouteKind,
    /// Its URL.
    pub url: String,
    /// Its label from the advertisement, if any.
    pub label: Option<String>,
    /// Where it was learned.
    pub source: RouteSource,
    /// Its state.
    pub state: RouteState,
    /// When it was last checked.
    pub last_checked: Option<SystemTime>,
    /// Why its last check failed ("the machine answered as 127.0.0.1:18990"), if it did.
    pub failure: Option<String>,
}

/// The transport in front of a machine's routes (`docs/connect.md`).
///
/// It races the routes it knows, each checked by the [`RouteDialer`] for its kind, and sends
/// each request on the route the race took, through the transport that route's check gave.
/// It races again when the route in use fails ([`TransportError`]s, a cut sealed session, the
/// relay's `offline`), on [`network_changed`](Self::network_changed) and on
/// [`foreground`](Self::foreground); while the route in use is ranked below the best known it
/// checks the better ones every 60 s and moves to one that answers. Routes that fail two
/// requests within 5 minutes are held down. Requests that carry a token go only to routes that
/// may carry it ([`may_carry_tokens`]).
///
/// A request that failed with [`TransportErrorKind::NotSent`] is sent once more, on the route
/// chosen next, when it has a copy ([`Request::try_clone`]); never after it may have been sent.
///
/// Its timers (the race after a failed one, moving back) run on
/// [`tick`](Self::tick), which every request calls, and which
/// [`spawn_timers`](Self::spawn_timers) calls when they are due.
pub struct Routes {
    inner: Arc<Inner>,
}

struct Inner {
    clock: Arc<dyn Clock>,
    network: Arc<dyn NetworkView>,
    dialers: Dialers,
    timings: Timings,
    state: Mutex<State>,
    changed: Condvar,
}

#[derive(Debug, Default)]
struct State {
    entries: Vec<Entry>,
    next_id: u64,
    /// The route requests go to.
    in_use: Option<u64>,
    /// The race being run, if any.
    race: Option<Running>,
    /// How many races began: the current race's number.
    races: u64,
    /// How many times the route in use changed.
    route_changes: u64,
    /// Failed races in a row.
    failed_races: u32,
    /// When to race again after a failed race.
    next_race: Option<Instant>,
    /// When to check the routes ranked above the one in use.
    next_move_back: Option<Instant>,
    /// After a network change, until the race is over: no request carries a token.
    tokens_held: bool,
    /// Whether the first race began.
    started: bool,
    /// When `ssh` was last tried.
    last_ssh: Option<Instant>,
}

#[derive(Debug, Clone, Copy)]
struct Running {
    number: u64,
    mode: Mode,
}

struct Entry {
    id: u64,
    known: KnownRoute,
    transport: Option<Arc<dyn Transport>>,
    answered: Option<bool>,
    failure: Option<String>,
    last_checked: Option<SystemTime>,
    last_used: Option<Instant>,
    failures: Vec<Instant>,
    held_times: u32,
    held_until: Option<Instant>,
    carrying_since: Option<Instant>,
    paused_until: Option<Instant>,
}

impl fmt::Debug for Entry {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Entry")
            .field("id", &self.id)
            .field("kind", &self.known.kind)
            .field("url", &self.known.url)
            .field("answered", &self.answered)
            .field("held_until", &self.held_until)
            .finish_non_exhaustive()
    }
}

/// The route a request goes to.
struct Target {
    id: u64,
    transport: Arc<dyn Transport>,
}

/// What to do after one attempt.
enum Verdict {
    /// The request is over, answered or failed.
    Done(Result<Answer, TransportError>),
    /// Nothing was sent: send it again, on the same route after `wait`, or on the route
    /// chosen next.
    Again {
        error: TransportError,
        same: Option<Duration>,
    },
}

/// A route check a race starts.
#[derive(Clone)]
struct Job {
    id: u64,
    route: KnownRoute,
    dialer: Arc<dyn RouteDialer>,
}

impl Routes {
    /// A transport over `routes`, each checked by the dialer `dialers` has for its kind,
    /// timed by `clock`, with `network` for the plain-HTTP rule, and `docs/connect.md`'s
    /// timings. No race runs until [`start`](Self::start) or the first request.
    #[must_use]
    pub fn new(
        routes: Vec<KnownRoute>,
        dialers: Dialers,
        clock: Arc<dyn Clock>,
        network: Arc<dyn NetworkView>,
    ) -> Self {
        Self::with_timings(routes, dialers, clock, network, Timings::default())
    }

    /// The same, with other timings.
    #[must_use]
    pub fn with_timings(
        routes: Vec<KnownRoute>,
        dialers: Dialers,
        clock: Arc<dyn Clock>,
        network: Arc<dyn NetworkView>,
        timings: Timings,
    ) -> Self {
        let now = clock.now();
        let wall = clock.system_time();
        let mut state = State::default();
        for route in routes {
            state.add(route, now, wall);
        }
        Self {
            inner: Arc::new(Inner {
                clock,
                network,
                dialers,
                timings,
                state: Mutex::new(state),
                changed: Condvar::new(),
            }),
        }
    }

    /// Runs the first race, unless one has begun.
    pub fn start(&self) {
        let mut state = self.inner.lock();
        if !state.started {
            state.started = true;
            Inner::begin(&self.inner, &mut state, Mode::Full);
        }
    }

    /// The device's network changed: no request carries a token until a new race is over, and
    /// the race starts now.
    pub fn network_changed(&self) {
        let mut state = self.inner.lock();
        state.started = true;
        state.tokens_held = true;
        if state.in_use.take().is_some() {
            state.route_changes += 1;
        }
        Inner::begin(&self.inner, &mut state, Mode::Full);
        drop(state);
        self.inner.changed.notify_all();
    }

    /// The app came to the foreground: a race starts, unless one is running.
    pub fn foreground(&self) {
        let mut state = self.inner.lock();
        state.started = true;
        if !state.race.is_some_and(|race| race.mode == Mode::Full) {
            Inner::begin(&self.inner, &mut state, Mode::Full);
        }
    }

    /// Races now, as "Try again" does, unless a race is running.
    pub fn race_now(&self) {
        self.foreground();
    }

    /// Runs the timers that are due: a race after a failed one, and the check of the routes
    /// ranked above the one in use.
    pub fn tick(&self) {
        let mut state = self.inner.lock();
        if !state.started || state.race.is_some() {
            return;
        }
        let now = self.inner.clock.now();
        match state.in_use {
            None if state.next_race.is_some_and(|at| at <= now) => {
                state.next_race = None;
                Inner::begin(&self.inner, &mut state, Mode::Full);
            }
            Some(id) if state.next_move_back.is_some_and(|at| at <= now) => {
                state.next_move_back = Some(now + self.inner.timings.move_back);
                let Some(rank) = state.entry(id).and_then(|entry| entry.known.rank()) else {
                    return;
                };
                let better = state.entries.iter().any(|entry| {
                    entry.known.rank().is_some_and(|other| other < rank)
                        && self.inner.raceable(entry, now)
                });
                if better {
                    Inner::begin(&self.inner, &mut state, Mode::MoveBack { in_use: rank });
                }
            }
            _ => {}
        }
    }

    /// When [`tick`](Self::tick) next has work, if it will.
    #[must_use]
    pub fn next_due(&self) -> Option<Instant> {
        let state = self.inner.lock();
        if state.race.is_some() {
            return None;
        }
        match state.in_use {
            None => state.next_race,
            Some(_) => state.next_move_back,
        }
    }

    /// A thread that calls [`tick`](Self::tick) when it is due (checking at least every
    /// second), until these routes are dropped.
    ///
    /// # Errors
    ///
    /// The operating system's error when no thread could be made.
    pub fn spawn_timers(&self) -> std::io::Result<JoinHandle<()>> {
        let weak: Weak<Inner> = Arc::downgrade(&self.inner);
        thread::Builder::new()
            .name("opensecond-routes".to_owned())
            .spawn(move || {
                while let Some(inner) = weak.upgrade() {
                    let routes = Self { inner };
                    routes.tick();
                    let now = routes.inner.clock.now();
                    let wake = routes
                        .next_due()
                        .map_or(now + Duration::from_secs(1), |due| {
                            due.clamp(now, now + Duration::from_secs(1))
                        });
                    let clock = Arc::clone(&routes.inner.clock);
                    drop(routes);
                    clock.sleep_until(wake.max(now + Duration::from_millis(10)));
                }
            })
    }

    /// Adds and updates routes from the machine's route list. It never removes one; a relay
    /// route keeps the list's sealed versions, and a new `lan` route takes the grants of the
    /// `lan` routes already known.
    pub fn learn(&self, list: &RouteList) {
        let now = self.inner.clock.now();
        let wall = self.inner.clock.system_time();
        let mut state = self.inner.lock();
        let lan_grants: Vec<_> = state
            .entries
            .iter()
            .filter(|entry| entry.known.kind == RouteKind::Lan)
            .flat_map(|entry| entry.known.grants.iter().cloned())
            .collect();
        for route in &list.routes {
            if !route.kind.is_known() {
                continue;
            }
            let found = state
                .entries
                .iter()
                .find(|entry| entry.known.kind == route.kind && entry.known.url == route.url)
                .map(|entry| entry.id);
            let id = found.unwrap_or_else(|| {
                let mut known = KnownRoute::new(
                    route.kind.clone(),
                    route.url.clone(),
                    RouteSource::Advertised,
                );
                if route.kind == RouteKind::Lan {
                    for grant in &lan_grants {
                        known = known.with_grant(grant.clone());
                    }
                }
                state.add(known, now, wall)
            });
            let Some(known) = state.entry_mut(id).map(|entry| &mut entry.known) else {
                continue;
            };
            known.label.clone_from(&route.label);
            known.last_advertised = Some(wall);
            if route.kind == RouteKind::Relay {
                known.sealed = Some(list.sealed.clone());
            }
        }
    }

    /// Grants the `lan` route at `url` plain HTTP on the network the device is on now ("Use
    /// this local network without encryption", or a pairing over it). False when the device
    /// can't tell networks apart, or knows no such route.
    #[must_use = "false when nothing was granted"]
    pub fn grant_current_network(&self, url: &str) -> bool {
        let Some(network) = self.inner.network.fingerprint() else {
            return false;
        };
        let mut state = self.inner.lock();
        let mut granted = false;
        for entry in &mut state.entries {
            if entry.known.kind == RouteKind::Lan && entry.known.url == url {
                entry.known = entry.known.clone().with_grant(network.clone());
                granted = true;
            }
        }
        granted
    }

    /// Every route's status, in the order they were learned.
    #[must_use]
    pub fn snapshot(&self) -> Vec<RouteStatus> {
        let now = self.inner.clock.now();
        let wall = self.inner.clock.system_time();
        let state = self.inner.lock();
        state
            .entries
            .iter()
            .map(|entry| {
                let status = if state.in_use == Some(entry.id) {
                    RouteState::InUse
                } else if let Some(until) = entry.held_until.filter(|&until| until > now) {
                    RouteState::HeldDown {
                        until: wall + (until - now),
                    }
                } else if !self.inner.supported(entry) {
                    RouteState::Unsupported
                } else if !may_carry_tokens(&entry.known, &*self.inner.network) {
                    RouteState::SkippedUnencrypted
                } else {
                    match entry.answered {
                        Some(true) => RouteState::Answers,
                        Some(false) => RouteState::NoAnswer,
                        None => RouteState::NotChecked,
                    }
                };
                RouteStatus {
                    kind: entry.known.kind.clone(),
                    url: entry.known.url.clone(),
                    label: entry.known.label.clone(),
                    source: entry.known.source,
                    state: status,
                    last_checked: entry.last_checked,
                    failure: entry.failure.clone(),
                }
            })
            .collect()
    }

    /// The label of the route in use ("Local network", "OpenSecond relay"), if one is.
    #[must_use]
    pub fn in_use_label(&self) -> Option<String> {
        let state = self.inner.lock();
        let id = state.in_use?;
        state.entry(id).map(|entry| entry.known.in_use_label())
    }

    /// The kind of the route in use, if one is.
    #[must_use]
    pub fn in_use_kind(&self) -> Option<RouteKind> {
        let state = self.inner.lock();
        let id = state.in_use?;
        state.entry(id).map(|entry| entry.known.kind.clone())
    }

    /// How many times the route in use has changed: when it differs from what the live stream
    /// opened on, the stream reopens on the new route.
    #[must_use]
    pub fn route_changes(&self) -> u64 {
        self.inner.lock().route_changes
    }

    /// Waits up to `timeout` for the route in use to change from the one counted `seen`
    /// ([`route_changes`](Self::route_changes)), and gives the count then.
    #[must_use]
    pub fn wait_route_change(&self, seen: u64, timeout: Duration) -> u64 {
        let state = self.inner.lock();
        let (state, _) = self
            .inner
            .changed
            .wait_timeout_while(state, timeout, |state| state.route_changes == seen)
            .unwrap_or_else(PoisonError::into_inner);
        state.route_changes
    }

    /// Waits up to `timeout` for the race running to be over; true when none runs then.
    #[must_use]
    pub fn wait_for_race(&self, timeout: Duration) -> bool {
        let state = self.inner.lock();
        let (state, _) = self
            .inner
            .changed
            .wait_timeout_while(state, timeout, |state| state.race.is_some())
            .unwrap_or_else(PoisonError::into_inner);
        state.race.is_none()
    }

    /// The routes as they are to be kept beside the session: what was learned, when each last
    /// answered, and their hold-downs.
    #[must_use]
    pub fn known(&self) -> Vec<KnownRoute> {
        let now = self.inner.clock.now();
        let wall = self.inner.clock.system_time();
        let state = self.inner.lock();
        state
            .entries
            .iter()
            .map(|entry| {
                let mut known = entry.known.clone();
                known.hold_down = (entry.held_times > 0).then(|| HoldDown {
                    times: entry.held_times,
                    until: entry
                        .held_until
                        .map_or(wall, |until| wall + until.saturating_duration_since(now)),
                });
                known
            })
            .collect()
    }

    /// The route a request goes to: the route in use, once no race it must wait for runs.
    fn pick(&self, token: bool) -> Result<Target, TransportError> {
        let refuse =
            |error: RoutesError| TransportError::new(error).with_kind(TransportErrorKind::NotSent);
        let give_up = Instant::now() + self.inner.timings.timeout;
        let mut state = self.inner.lock();
        loop {
            if !state.started {
                state.started = true;
                Inner::begin(&self.inner, &mut state, Mode::Full);
            }
            let racing = state.race.is_some_and(|race| race.mode == Mode::Full);
            let left = give_up.saturating_duration_since(Instant::now());
            if racing && !left.is_zero() && ((token && state.tokens_held) || state.in_use.is_none())
            {
                state = self
                    .inner
                    .changed
                    .wait_timeout(state, left)
                    .unwrap_or_else(PoisonError::into_inner)
                    .0;
                continue;
            }
            if token && state.tokens_held {
                return Err(refuse(RoutesError::Unreachable));
            }
            let now = self.inner.clock.now();
            let in_use = state
                .in_use
                .and_then(|id| state.entry(id))
                .filter(|entry| !token || may_carry_tokens(&entry.known, &*self.inner.network));
            if let Some(entry) = in_use
                && let Some(transport) = &entry.transport
            {
                if let Some(until) = entry.paused_until.filter(|&until| until > now) {
                    drop(state);
                    self.inner.clock.sleep_until(until);
                    state = self.inner.lock();
                    continue;
                }
                return Ok(Target {
                    id: entry.id,
                    transport: Arc::clone(transport),
                });
            }
            // A request without a token may use a route that answered but can't carry one
            // (pairing over the local network).
            let answered = state
                .entries
                .iter()
                .filter(|entry| entry.held_until.is_none_or(|until| until <= now))
                .filter_map(|entry| Some((entry, entry.transport.as_ref()?)))
                .min_by_key(|(entry, _)| (entry.known.rank(), entry.known.order));
            return match answered {
                Some((entry, transport)) if !token => Ok(Target {
                    id: entry.id,
                    transport: Arc::clone(transport),
                }),
                Some(_)
                    if state.entries.iter().any(|entry| {
                        entry.transport.is_some()
                            && !may_carry_tokens(&entry.known, &*self.inner.network)
                    }) =>
                {
                    Err(refuse(RoutesError::Unencrypted))
                }
                _ => Err(refuse(RoutesError::Unreachable)),
            };
        }
    }

    /// Records how one attempt went on `target`, and says whether to send again.
    fn judge(&self, target: &Target, result: Result<Answer, TransportError>) -> Verdict {
        let error = match result {
            Ok(answer) => {
                self.inner.carried(target.id);
                return Verdict::Done(Ok(answer));
            }
            Err(error) if error.kind() == TransportErrorKind::Body => {
                return Verdict::Done(Err(error));
            }
            Err(error) => error,
        };
        let unsent = error.kind() == TransportErrorKind::NotSent;
        let action = error
            .route_fault()
            .as_ref()
            .map_or(FaultAction::Fail, RouteFault::action);
        match action {
            FaultAction::Fail => {
                Inner::fail(&self.inner, target.id);
                if unsent {
                    Verdict::Again { error, same: None }
                } else {
                    Verdict::Done(Err(error))
                }
            }
            FaultAction::RetryAfter(wait) => {
                self.inner.pause(target.id, wait);
                if unsent {
                    Verdict::Again {
                        error,
                        same: Some(wait),
                    }
                } else {
                    Verdict::Done(Err(error))
                }
            }
            FaultAction::Reconnect if unsent => Verdict::Again {
                error,
                same: Some(Duration::ZERO),
            },
            FaultAction::Reconnect => Verdict::Done(Err(error)),
        }
    }
}

impl Transport for Routes {
    fn send(&self, request: Request<'_>, timeouts: Timeouts) -> Result<Answer, TransportError> {
        self.tick();
        let token = carries_token(&request);
        let target = self.pick(token)?;
        let Some(copy) = request.try_clone() else {
            let result = target.transport.send(request, timeouts);
            return match self.judge(&target, result) {
                Verdict::Done(result) => result,
                Verdict::Again { error, .. } => Err(error),
            };
        };
        let first = target.transport.send(copy, timeouts);
        let (error, same) = match self.judge(&target, first) {
            Verdict::Done(result) => return result,
            Verdict::Again { error, same } => (error, same),
        };
        let next = match same {
            Some(wait) => {
                if !wait.is_zero() {
                    let clock = &self.inner.clock;
                    clock.sleep_until(clock.now() + wait);
                }
                target
            }
            None => match self.pick(token) {
                Ok(next) => next,
                Err(_) => return Err(error),
            },
        };
        let result = next.transport.send(request, timeouts);
        match self.judge(&next, result) {
            Verdict::Done(result) => result,
            Verdict::Again { error, .. } => Err(error),
        }
    }

    fn base_url(&self) -> Cow<'_, str> {
        let state = self.inner.lock();
        let entry = state
            .in_use
            .and_then(|id| state.entry(id))
            .or_else(|| state.entries.first());
        Cow::Owned(entry.map_or_default(|entry| entry.known.url.clone()))
    }
}

impl fmt::Debug for Routes {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let state = self.inner.lock();
        f.debug_struct("Routes")
            .field("routes", &state.entries)
            .field("in_use", &state.in_use)
            .field("racing", &state.race.is_some())
            .finish_non_exhaustive()
    }
}

impl State {
    fn add(&mut self, known: KnownRoute, now: Instant, wall: SystemTime) -> u64 {
        let id = self.next_id;
        self.next_id += 1;
        let (held_times, held_until) = match known.hold_down {
            Some(hold) => (
                hold.times,
                hold.until
                    .duration_since(wall)
                    .ok()
                    .filter(|left| !left.is_zero())
                    .map(|left| now + left),
            ),
            None => (0, None),
        };
        self.entries.push(Entry {
            id,
            known,
            transport: None,
            answered: None,
            failure: None,
            last_checked: None,
            last_used: None,
            failures: Vec::new(),
            held_times,
            held_until,
            carrying_since: None,
            paused_until: None,
        });
        id
    }

    fn entry(&self, id: u64) -> Option<&Entry> {
        self.entries.iter().find(|entry| entry.id == id)
    }

    fn entry_mut(&mut self, id: u64) -> Option<&mut Entry> {
        self.entries.iter_mut().find(|entry| entry.id == id)
    }

    fn in_use_kind(&self) -> Option<&RouteKind> {
        self.in_use
            .and_then(|id| self.entry(id))
            .map(|entry| &entry.known.kind)
    }
}

impl Inner {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Whether this build can check `entry`: a kind it ranks, with a dialer, and for a relay
    /// route from a route list, a sealed version both speak.
    fn supported(&self, entry: &Entry) -> bool {
        let known = &entry.known;
        let speaks = |versions: &Vec<u8>| versions.iter().any(|v| sealed::VERSIONS.contains(v));
        known.rank().is_some()
            && self.dialers.get(&known.kind).is_some()
            && (known.kind != RouteKind::Relay || known.sealed.as_ref().is_none_or(speaks))
    }

    /// Whether `entry` may run in a race at `now` and be taken: supported, not held down, and
    /// able to carry tokens on this network.
    fn raceable(&self, entry: &Entry, now: Instant) -> bool {
        self.supported(entry)
            && entry.held_until.is_none_or(|until| until <= now)
            && may_carry_tokens(&entry.known, &*self.network)
    }

    /// Begins a race, in place of any running.
    fn begin(this: &Arc<Self>, state: &mut State, mode: Mode) {
        state.races += 1;
        let number = state.races;
        let now = this.clock.now();
        let relayed = state.in_use_kind() == Some(&RouteKind::Relay);
        let ssh_due = state
            .last_ssh
            .is_none_or(|last| now >= last + this.timings.ssh_while_relayed);
        let mut candidates = Vec::new();
        let mut jobs = HashMap::new();
        let mut side = Vec::new();
        for entry in &state.entries {
            let (Some(rank), Some(dialer)) =
                (entry.known.rank(), this.dialers.get(&entry.known.kind))
            else {
                continue;
            };
            if !this.supported(entry) || entry.held_until.is_some_and(|until| until > now) {
                continue;
            }
            if let Mode::MoveBack { in_use } = mode
                && rank >= in_use
            {
                continue;
            }
            let ssh = entry.known.kind == RouteKind::Ssh;
            if ssh && relayed && !ssh_due {
                continue;
            }
            let job = Job {
                id: entry.id,
                route: entry.known.clone(),
                dialer: Arc::clone(dialer),
            };
            if may_carry_tokens(&entry.known, &*this.network) {
                candidates.push(Candidate {
                    id: entry.id,
                    rank,
                    order: entry.known.order.unwrap_or(u32::MAX),
                    last_used: entry.last_used,
                    deferred: ssh,
                });
                jobs.insert(entry.id, job);
            } else if mode == Mode::Full {
                // Checked for Connections, never taken for requests with a token.
                side.push(job);
            }
        }
        state.race = Some(Running { number, mode });
        let race = Race::new(candidates, now, &this.timings, mode);
        let runner = Arc::clone(this);
        let spawned = thread::Builder::new()
            .name("opensecond-race".to_owned())
            .spawn(move || runner.run(number, race, &jobs, side, now));
        if spawned.is_err() {
            state.race = None;
            state.tokens_held = false;
        }
    }

    /// Runs race `number` to its end.
    fn run(
        self: &Arc<Self>,
        number: u64,
        mut race: Race,
        jobs: &HashMap<u64, Job>,
        side: Vec<Job>,
        start: Instant,
    ) {
        let deadline = race.deadline();
        let (answers, arrived) = mpsc::channel();
        for job in side {
            self.check(number, job, deadline, None);
        }
        let mut steps = race.begin(start);
        loop {
            for step in steps.drain(..) {
                match step {
                    Step::Start(id) => {
                        if let Some(job) = jobs.get(&id) {
                            if job.route.kind == RouteKind::Ssh {
                                self.lock().last_ssh = Some(self.clock.now());
                            }
                            self.check(number, job.clone(), deadline, Some(answers.clone()));
                        }
                    }
                    Step::Choose(id) | Step::Move(id) => self.take(number, id),
                    Step::Unreachable => self.unreachable(number),
                    Step::Done => {
                        self.over(number);
                        return;
                    }
                }
            }
            if !self.is_running(number) {
                return;
            }
            let Some(wake) = race.next_wake() else {
                return;
            };
            let wait = wake.saturating_duration_since(self.clock.now());
            steps = match arrived.recv_timeout(wait) {
                Ok((id, true)) => race.answered(id, self.clock.now()),
                Ok((id, false)) => race.failed(id, self.clock.now()),
                Err(_) => race.tick(self.clock.now().max(wake)),
            };
            if race.is_done() && steps.is_empty() {
                return;
            }
        }
    }

    /// Checks one route on a thread of its own, records what it found, and tells the race.
    fn check(
        self: &Arc<Self>,
        number: u64,
        job: Job,
        deadline: Instant,
        answers: Option<Sender<(u64, bool)>>,
    ) {
        let inner = Arc::clone(self);
        let id = job.id;
        let told = answers.clone();
        let spawned = thread::Builder::new()
            .name("opensecond-check".to_owned())
            .spawn(move || {
                let result = job.dialer.check(&job.route, deadline);
                let answered = result.is_ok();
                inner.record(number, job.id, result);
                if let Some(told) = told {
                    told.send((job.id, answered)).ok();
                }
            });
        if spawned.is_err()
            && let Some(answers) = answers
        {
            answers.send((id, false)).ok();
        }
    }

    fn record(&self, number: u64, id: u64, result: Result<Arc<dyn Transport>, RouteFailure>) {
        let wall = self.clock.system_time();
        let mut state = self.lock();
        if state.races != number {
            return;
        }
        let Some(entry) = state.entry_mut(id) else {
            return;
        };
        entry.last_checked = Some(wall);
        match result {
            Ok(transport) => {
                entry.transport = Some(transport);
                entry.answered = Some(true);
                entry.failure = None;
                entry.known.last_answered = Some(wall);
            }
            Err(failure) => {
                entry.answered = Some(false);
                entry.failure = Some(failure.to_string());
            }
        }
    }

    fn is_running(&self, number: u64) -> bool {
        self.lock().race.is_some_and(|race| race.number == number)
    }

    /// Race `number` took route `id`.
    fn take(&self, number: u64, id: u64) {
        let now = self.clock.now();
        let mut state = self.lock();
        if state.race.is_none_or(|race| race.number != number) {
            return;
        }
        if state
            .entry(id)
            .is_none_or(|entry| entry.transport.is_none())
        {
            return;
        }
        if state.in_use != Some(id) {
            if let Some(old) = state.in_use.and_then(|old| state.entry_mut(old)) {
                old.carrying_since = None;
            }
            state.in_use = Some(id);
            state.route_changes += 1;
        }
        state.failed_races = 0;
        state.next_race = None;
        let rank = state.entry(id).and_then(|entry| entry.known.rank());
        state.next_move_back = rank
            .filter(|&rank| rank > 0)
            .map(|_| now + self.timings.move_back);
        if let Some(entry) = state.entry_mut(id) {
            entry.last_used = Some(now);
        }
        drop(state);
        self.changed.notify_all();
    }

    /// Race `number` found no route: the next one waits a random time in the backoff window.
    fn unreachable(&self, number: u64) {
        let now = self.clock.now();
        let mut state = self.lock();
        if state.race.is_none_or(|race| race.number != number) {
            return;
        }
        if state.in_use.take().is_some() {
            state.route_changes += 1;
        }
        state.failed_races = state.failed_races.saturating_add(1);
        let window = self.timings.backoff_window(state.failed_races);
        state.next_race = Some(now + jitter(window));
        drop(state);
        self.changed.notify_all();
    }

    /// Race `number` is over.
    fn over(&self, number: u64) {
        let mut state = self.lock();
        if state.race.is_none_or(|race| race.number != number) {
            return;
        }
        state.race = None;
        state.tokens_held = false;
        drop(state);
        self.changed.notify_all();
    }

    /// Route `id` carried a request.
    fn carried(&self, id: u64) {
        let now = self.clock.now();
        let mut state = self.lock();
        let reset = self.timings.hold_down_reset;
        if let Some(entry) = state.entry_mut(id) {
            entry.last_used = Some(now);
            let since = *entry.carrying_since.get_or_insert(now);
            if now.saturating_duration_since(since) >= reset {
                entry.held_times = 0;
            }
        }
    }

    /// Route `id` failed a request: it may be held down, and when it was in use a race starts.
    fn fail(this: &Arc<Self>, id: u64) {
        let now = this.clock.now();
        let mut state = this.lock();
        let timings = this.timings;
        let Some(entry) = state.entry_mut(id) else {
            return;
        };
        entry.carrying_since = None;
        entry
            .failures
            .retain(|&at| now.saturating_duration_since(at) < timings.failure_window);
        entry.failures.push(now);
        if entry.failures.len() >= 2 {
            entry.held_until = Some(now + timings.hold_down_for(entry.held_times));
            entry.held_times = entry.held_times.saturating_add(1);
            entry.failures.clear();
        }
        if state.in_use == Some(id) {
            state.in_use = None;
            state.route_changes += 1;
            // A race still running may already have made its choice: this one replaces it.
            Inner::begin(this, &mut state, Mode::Full);
            drop(state);
            this.changed.notify_all();
        }
    }

    /// Route `id` is to be tried again only after `wait`.
    fn pause(&self, id: u64, wait: Duration) {
        let until = self.clock.now() + wait;
        if let Some(entry) = self.lock().entry_mut(id) {
            entry.paused_until = Some(until);
        }
    }
}

/// A random wait from 0 to `window`.
pub(super) fn jitter(window: Duration) -> Duration {
    let mut bytes = [0_u8; 8];
    if getrandom::getrandom(&mut bytes).is_err() {
        return window;
    }
    let nanos = u64::try_from(window.as_nanos()).unwrap_or(u64::MAX);
    match nanos.checked_add(1) {
        Some(span) => Duration::from_nanos(u64::from_le_bytes(bytes) % span),
        None => Duration::from_nanos(u64::from_le_bytes(bytes)),
    }
}
