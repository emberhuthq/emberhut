//! The network the device is on, and which routes may carry tokens over plain `http`
//! (`docs/connect.md`, "Tokens over plain HTTP").

use std::fmt;
use std::net::IpAddr;

use http::header::AUTHORIZATION;
use opensecond_api::connect::RouteKind;
use opensecond_api::paths;
use opensecond_identity::{Host, Scheme};

use super::known::KnownRoute;
use crate::transport::Request;

/// What identifies the network the device is on, so that a plain-HTTP grant made on it holds
/// only there. Each platform composes its own (the gateway's hardware address, the Wi-Fi
/// network's name and access point); this crate only compares them.
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct NetworkFingerprint(String);

impl NetworkFingerprint {
    /// The fingerprint whose text is `text`.
    #[must_use]
    pub fn new(text: impl Into<String>) -> Self {
        Self(text.into())
    }

    /// Its text.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Shown without its text, which may name the person's Wi-Fi network.
impl fmt::Debug for NetworkFingerprint {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("NetworkFingerprint(..)")
    }
}

/// What the device knows of the network it is on, for the plain-HTTP rule.
pub trait NetworkView: Send + Sync + fmt::Debug {
    /// The current network's fingerprint; none when the device can't tell networks apart (a
    /// phone without location permission), which makes no grant hold.
    fn fingerprint(&self) -> Option<NetworkFingerprint>;

    /// Whether the device's own route to `address` goes through a VPN interface that is up and
    /// whose range holds it.
    fn vpn_route_holds(&self, address: IpAddr) -> bool;
}

/// A device that knows nothing of its network: no fingerprint, so no grant holds, and no VPN.
#[derive(Debug, Clone, Copy, Default)]
pub struct NoNetworkView;

impl NetworkView for NoNetworkView {
    fn fingerprint(&self) -> Option<NetworkFingerprint> {
        None
    }

    fn vpn_route_holds(&self, _: IpAddr) -> bool {
        false
    }
}

/// Whether `request` carries a token: an `Authorization` header, or a refresh token in the
/// body of a renewal.
#[must_use]
pub fn carries_token(request: &Request<'_>) -> bool {
    request.headers().contains_key(AUTHORIZATION) || request.path().path() == paths::REFRESH
}

/// Whether `route` may carry tokens on the network `network` sees now:
///
/// - over `https`, any direct route;
/// - over plain `http`, only `loopback` (on a loopback address), a `vpn` address while the
///   device's route to it goes through a VPN, and a `lan` route with a grant for the current
///   network. `public` and VPN names must be `https`;
/// - `relay` routes, whose transport is a sealed session the relay can't read, and `ssh`
///   routes, whose forward is encrypted, always.
#[must_use]
pub fn may_carry_tokens(route: &KnownRoute, network: &dyn NetworkView) -> bool {
    match route.kind {
        RouteKind::Relay | RouteKind::Ssh => return true,
        RouteKind::Loopback | RouteKind::Lan | RouteKind::Vpn | RouteKind::Public => {}
        _ => return false,
    }
    let Some((scheme, host)) = scheme_and_host(&route.url) else {
        return false;
    };
    if scheme == Scheme::Https {
        return true;
    }
    match route.kind {
        RouteKind::Loopback => host.address().map_or_else(
            || host.name().eq_ignore_ascii_case("localhost"),
            |address| address.is_loopback(),
        ),
        RouteKind::Vpn => host
            .address()
            .is_some_and(|address| network.vpn_route_holds(address)),
        RouteKind::Lan => network
            .fingerprint()
            .is_some_and(|current| route.grants.contains(&current)),
        _ => false,
    }
}

/// A URL's scheme (`http` or `https`) and its host in normal form.
pub(crate) fn scheme_and_host(url: &str) -> Option<(Scheme, Host)> {
    let (scheme, rest) = url.split_once("://")?;
    let scheme = if scheme.eq_ignore_ascii_case("https") {
        Scheme::Https
    } else if scheme.eq_ignore_ascii_case("http") {
        Scheme::Http
    } else {
        return None;
    };
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..end];
    if authority.contains('@') {
        return None;
    }
    Host::normalize(authority, scheme)
        .ok()
        .map(|host| (scheme, host))
}
