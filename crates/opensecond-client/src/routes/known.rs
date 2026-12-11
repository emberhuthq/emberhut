//! The routes a device keeps for a machine (`docs/connect.md`, "Learning and keeping routes").

use std::time::{Duration, SystemTime};

use opensecond_api::connect::{Route, RouteKind};

use super::network::NetworkFingerprint;

/// How long a route that is in no advertisement and hasn't answered is kept.
pub const KEPT_UNANSWERED: Duration = Duration::from_hours(30 * 24);

/// Where a device learned a route.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum RouteSource {
    /// The machine's advertisement (`GET /api/connect`).
    Advertised,
    /// The pairing link, or the address typed to pair.
    Link,
    /// Added by the person.
    Added,
    /// The account's list of machines (a relay route only).
    Account,
}

/// A route's hold-down: how many times in a row it was held down, and until when it is left
/// out of races.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HoldDown {
    /// How many hold-downs in a row: the next lasts 10 minutes doubled this many times, up to
    /// an hour.
    pub times: u32,
    /// When the current one ends.
    pub until: SystemTime,
}

/// One route a device keeps for a machine, beside its session.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct KnownRoute {
    /// Its kind.
    pub kind: RouteKind,
    /// Its URL.
    pub url: String,
    /// Its label from the advertisement (a VPN's name), if any.
    pub label: Option<String>,
    /// Where it was learned.
    pub source: RouteSource,
    /// The networks on which it may carry tokens over plain `http` (a `lan` route).
    pub grants: Vec<NetworkFingerprint>,
    /// The sealed versions named by the route list that advertised it; none for a route that
    /// came without a list (a pairing link, the account's list), which is tried at the highest
    /// version this build speaks.
    pub sealed: Option<Vec<u8>>,
    /// When an advertisement last listed it.
    pub last_advertised: Option<SystemTime>,
    /// When it last answered a race.
    pub last_answered: Option<SystemTime>,
    /// Its place in the person's order, which breaks ties between routes of the same rank;
    /// none sorts after every placed route.
    pub order: Option<u32>,
    /// Its hold-down, when one applies.
    pub hold_down: Option<HoldDown>,
}

impl KnownRoute {
    /// A route of `kind` at `url`, learned from `source`, with nothing else known yet.
    #[must_use]
    pub fn new(kind: RouteKind, url: impl Into<String>, source: RouteSource) -> Self {
        Self {
            kind,
            url: url.into(),
            label: None,
            source,
            grants: Vec::new(),
            sealed: None,
            last_advertised: None,
            last_answered: None,
            order: None,
            hold_down: None,
        }
    }

    /// The same route with this place in the person's order.
    #[must_use]
    pub fn with_order(mut self, order: u32) -> Self {
        self.order = Some(order);
        self
    }

    /// The same route with a plain-HTTP grant for `network`.
    #[must_use]
    pub fn with_grant(mut self, network: NetworkFingerprint) -> Self {
        if !self.grants.contains(&network) {
            self.grants.push(network);
        }
        self
    }

    /// The same route as named by a route list whose `sealed` is `versions`.
    #[must_use]
    pub fn with_sealed(mut self, versions: Vec<u8>) -> Self {
        self.sealed = Some(versions);
        self
    }

    /// The same route with this label.
    #[must_use]
    pub fn with_label(mut self, label: impl Into<String>) -> Self {
        self.label = Some(label.into());
        self
    }

    /// The route as the contract describes it, for checking a probe's binding.
    #[must_use]
    pub fn route(&self) -> Route {
        Route {
            kind: self.kind.clone(),
            url: self.url.clone(),
            label: self.label.clone(),
            up: true,
        }
    }

    /// Its rank, best first (`docs/connect.md`, "Route kinds"); none for a kind this version
    /// doesn't know, which is never raced.
    #[must_use]
    pub fn rank(&self) -> Option<u8> {
        rank(&self.kind)
    }

    /// Whether it may be dropped at `now`: learned from an advertisement, in none for 30 days,
    /// and unanswered as long. Routes added by the person stay until the person removes them.
    #[must_use]
    pub fn is_stale(&self, now: SystemTime) -> bool {
        let old = |time: Option<SystemTime>| {
            time.is_none_or(|time| {
                now.duration_since(time)
                    .is_ok_and(|age| age >= KEPT_UNANSWERED)
            })
        };
        self.source != RouteSource::Added && old(self.last_advertised) && old(self.last_answered)
    }

    /// The label the person sees for it while it is in use: "This Mac", "Local network", the
    /// VPN's name (or "VPN"), "Public address", "SSH" or "OpenSecond relay".
    #[must_use]
    pub fn in_use_label(&self) -> String {
        match &self.kind {
            RouteKind::Loopback => "This Mac".to_owned(),
            RouteKind::Lan => "Local network".to_owned(),
            RouteKind::Vpn => self.label.clone().unwrap_or_else(|| "VPN".to_owned()),
            RouteKind::Public => "Public address".to_owned(),
            RouteKind::Ssh => "SSH".to_owned(),
            RouteKind::Relay => "OpenSecond relay".to_owned(),
            other => other.as_str().to_owned(),
        }
    }
}

/// The rank of `kind`, best first: loopback 0, lan 1, vpn 2, public 3, ssh 4, relay 5.
#[must_use]
pub fn rank(kind: &RouteKind) -> Option<u8> {
    Some(match kind {
        RouteKind::Loopback => 0,
        RouteKind::Lan => 1,
        RouteKind::Vpn => 2,
        RouteKind::Public => 3,
        RouteKind::Ssh => 4,
        RouteKind::Relay => 5,
        _ => return None,
    })
}
