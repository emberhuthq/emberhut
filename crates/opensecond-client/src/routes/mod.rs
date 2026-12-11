//! How a client picks a route to a machine (`docs/connect.md`): the routes it keeps, the race
//! between them, moving back to a better one, hold-downs, and which routes may carry tokens
//! over plain `http`.
//!
//! [`Routes`] is a [`Transport`](crate::transport::Transport) in front of the route in use,
//! so a [`Client`](crate::Client) built [with it](crate::Client::with_transport) doesn't know
//! which route a request takes. Each kind of route is checked by a [`RouteDialer`]:
//! [`DirectDialer`] probes the direct ones (`loopback`, `lan`, `vpn`, `public`); the caller
//! gives the dialers for `ssh` and `relay`, whose transports (a forward, a sealed session) are
//! their own business. Time comes from a [`Clock`] and the network from a [`NetworkView`], so
//! both can stand in for the real ones in tests.

mod clock;
mod dialer;
mod engine;
mod known;
mod network;
mod race;
mod relay;

#[cfg(test)]
mod tests;

pub use clock::{Clock, SystemClock};
pub use dialer::{Dialers, DirectDialer, RouteDialer, RouteFailure};
pub use engine::{RouteState, RouteStatus, Routes, RoutesError};
pub use known::{HoldDown, KEPT_UNANSWERED, KnownRoute, RouteSource, rank};
pub use network::{
    NetworkFingerprint, NetworkView, NoNetworkView, carries_token, may_carry_tokens,
};
pub use race::Timings;
pub use relay::{RelayDialer, RelayTrust};
