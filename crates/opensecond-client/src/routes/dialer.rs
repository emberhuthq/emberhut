//! Checking one route: the [`RouteDialer`] seam, and [`DirectDialer`], which probes a direct
//! route (`docs/api.md`, `GET /api/connect/probe`).

use std::collections::HashMap;
use std::fmt;
use std::io::Read;
use std::sync::Arc;
use std::time::{Duration, Instant};

use http::{Method, StatusCode};
use opensecond_api::connect::{PROBE, ProbeAnswer, ProbeError, RouteKind};
use opensecond_identity::{MachineId, Nonce};

use super::clock::Clock;
use super::known::KnownRoute;
use crate::transport::{Direct, Request, Timeouts, Transport, TransportError};

/// The most of a probe's answer that is read: far more than one ever is.
const PROBE_ANSWER_LIMIT: u64 = 16 * 1024;

/// Checks one route by `deadline` and, when it answers, gives the transport that reaches the
/// machine on it.
///
/// A direct route answers when its probe passes ([`DirectDialer`]); a `relay` route when its
/// sealed session opens; an `ssh` route when its forward runs and the probe through it passes.
/// [`Routes`](super::Routes) calls it on a thread of its own per route, and keeps the transport
/// for the requests that follow.
pub trait RouteDialer: Send + Sync + fmt::Debug {
    /// Checks `route`, giving up at `deadline`.
    ///
    /// # Errors
    ///
    /// A [`RouteFailure`] saying why the route doesn't answer.
    fn check(
        &self,
        route: &KnownRoute,
        deadline: Instant,
    ) -> Result<Arc<dyn Transport>, RouteFailure>;
}

/// Why a route didn't answer its check.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum RouteFailure {
    /// Its URL isn't one this kind of route can have.
    #[error("the route's address can't be used: {0}")]
    Address(String),
    /// The request didn't get through, or no answer came in time.
    #[error(transparent)]
    Transport(#[from] TransportError),
    /// The machine answered with another status than 200 (a legacy host's 404, a server
    /// shutting down's 503).
    #[error("the probe was answered {0}")]
    Status(u16),
    /// The answer isn't a probe answer.
    #[error("the probe's answer doesn't read: {0}")]
    Unreadable(String),
    /// Another machine answered, or the signature doesn't verify.
    #[error(transparent)]
    Probe(#[from] ProbeError),
    /// The machine answered, but not as reached on this route: its host and how it was
    /// reached, for showing why ("answered as 127.0.0.1:18990").
    #[error("the machine answered as {answered_as}")]
    Binding {
        /// The host the machine signed.
        answered_as: String,
    },
    /// No fresh nonce could be made.
    #[error("no random nonce could be made")]
    Random,
}

/// The dialer for each kind of route.
#[derive(Debug, Clone, Default)]
pub struct Dialers(HashMap<RouteKind, Arc<dyn RouteDialer>>);

impl Dialers {
    /// No dialers: every route is skipped.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// `dialer` for the direct kinds: `loopback`, `lan`, `vpn` and `public`.
    #[must_use]
    pub fn direct(dialer: &Arc<dyn RouteDialer>) -> Self {
        let mut dialers = Self::new();
        for kind in [
            RouteKind::Loopback,
            RouteKind::Lan,
            RouteKind::Vpn,
            RouteKind::Public,
        ] {
            dialers.0.insert(kind, Arc::clone(dialer));
        }
        dialers
    }

    /// The same dialers, with `dialer` for routes of `kind` (in place of any before).
    #[must_use]
    pub fn with(mut self, kind: RouteKind, dialer: Arc<dyn RouteDialer>) -> Self {
        self.0.insert(kind, dialer);
        self
    }

    /// The dialer for routes of `kind`, if there is one.
    #[must_use]
    pub fn get(&self, kind: &RouteKind) -> Option<&Arc<dyn RouteDialer>> {
        self.0.get(kind)
    }
}

/// Checks a direct route (`loopback`, `lan`, `vpn`, `public`) with the probe: `GET
/// /api/connect/probe?nonce=&kind=` with no token, answered within the deadline (at most
/// 2.5 s) by the pinned machine, with a signature over this probe's nonce and kind and a
/// binding to the route. The route's transport is then a [`Direct`] to its URL.
#[derive(Debug)]
pub struct DirectDialer {
    machine: MachineId,
    clock: Arc<dyn Clock>,
    timeout: Duration,
}

impl DirectDialer {
    /// A dialer that expects `machine` (its pinned key's id), timed by `clock`.
    #[must_use]
    pub fn new(machine: MachineId, clock: Arc<dyn Clock>) -> Self {
        Self {
            machine,
            clock,
            timeout: Duration::from_millis(2500),
        }
    }
}

impl RouteDialer for DirectDialer {
    fn check(
        &self,
        route: &KnownRoute,
        deadline: Instant,
    ) -> Result<Arc<dyn Transport>, RouteFailure> {
        let direct =
            Direct::new(&route.url).map_err(|error| RouteFailure::Address(error.to_string()))?;
        let kind = route
            .kind
            .probe_kind()
            .map_err(|error| RouteFailure::Address(error.to_string()))?;
        let nonce = Nonce::generate().map_err(|_| RouteFailure::Random)?;
        let path = format!("{PROBE}?nonce={nonce}&kind={kind}")
            .parse()
            .map_err(|error: http::uri::InvalidUri| RouteFailure::Address(error.to_string()))?;
        let wait = deadline
            .saturating_duration_since(self.clock.now())
            .min(self.timeout);
        let timeouts = Timeouts::default().with_connect(wait).with_total(wait);
        let mut answer = direct.send(Request::new(Method::GET, path), timeouts)?;
        if answer.status() != StatusCode::OK {
            return Err(RouteFailure::Status(answer.status().as_u16()));
        }
        let mut body = Vec::new();
        answer
            .body_mut()
            .take(PROBE_ANSWER_LIMIT)
            .read_to_end(&mut body)
            .map_err(TransportError::from)?;
        let probe: ProbeAnswer = serde_json::from_slice(&body)
            .map_err(|error| RouteFailure::Unreadable(error.to_string()))?;
        let verified = probe.verify(&self.machine, nonce, &kind)?;
        if !verified.binding_matches(&route.route()) {
            let statement = verified.statement();
            let answered_as = match statement.reached().local() {
                Some(local) => format!("{} on {local}", statement.host().as_str()),
                None => format!(
                    "{} ({})",
                    statement.host().as_str(),
                    statement.reached().via().as_str()
                ),
            };
            return Err(RouteFailure::Binding { answered_as });
        }
        Ok(Arc::new(direct))
    }
}
