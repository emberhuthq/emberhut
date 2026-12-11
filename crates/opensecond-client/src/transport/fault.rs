//! Why a route stopped carrying requests: what a transport that reaches the machine through a
//! relay says when the relay or the sealed session ends a connection, so that
//! [`Routes`](crate::routes::Routes) can tell a route that failed from a connection that only
//! has to be made again (`docs/relay.md`, "The relay's own answers"; `docs/connect.md`, "The
//! race").

use std::error::Error as StdError;
use std::io;
use std::time::Duration;

use opensecond_api::relay::DeviceCloseCode;

use super::TransportError;

/// How long to wait before trying the same route again after the relay's `full`.
pub const FULL_WAIT: Duration = Duration::from_secs(5);

/// What ended a connection on a route, carried inside a [`TransportError`] (found again with
/// [`TransportError::route_fault`]).
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum RouteFault {
    /// The relay closed the connection with one of its own codes.
    #[error("the relay closed the connection ({})", code.reason().unwrap_or("no reason"))]
    RelayClosed {
        /// The relay's close code.
        code: DeviceCloseCode,
        /// The `retry=` seconds of `limit`, when the relay gave them.
        retry: Option<u32>,
    },
    /// The sealed session was cut: its stream ended without the session's own `close`.
    #[error("the sealed session was cut")]
    SessionCut,
    /// The relay refused the connection before it was upgraded.
    #[error("the relay refused the connection")]
    Refused,
    /// The sealed handshake failed.
    #[error("the sealed handshake failed")]
    Handshake,
    /// The machine closed the sealed session with its own code.
    #[error("the machine closed the sealed session ({})", code.name())]
    MachineClosed {
        /// The machine's close code.
        code: opensecond_sealed::CloseCode,
    },
}

/// How long to wait before trying the same route again after the machine's `busy` (the middle
/// of its 1 to 5 s).
pub(crate) const BUSY_WAIT: Duration = Duration::from_secs(3);

/// What a route does about a [`RouteFault`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FaultAction {
    /// The route fails, and a race starts.
    Fail,
    /// The route stays; it is tried again after the wait.
    RetryAfter(Duration),
    /// The route stays; the connection is made again on it.
    Reconnect,
}

impl RouteFault {
    /// What a route does about it: `limit` waits `retry` seconds, `full` 5 s and the machine's
    /// `busy` 3 s before the same route is tried again; `idle`, `moving`, a stream the machine
    /// ended, and the machine's `normal`, `going-away` and `lifetime` reconnect on the same
    /// route; every other code, a cut session, a refusal and a failed handshake fail the route.
    pub(crate) fn action(&self) -> FaultAction {
        match self {
            Self::RelayClosed { code, .. } if code.fails_route() => FaultAction::Fail,
            Self::RelayClosed {
                code: DeviceCloseCode::Limit,
                retry,
            } => {
                FaultAction::RetryAfter(retry.map_or(FULL_WAIT, |s| Duration::from_secs(s.into())))
            }
            Self::RelayClosed {
                code: DeviceCloseCode::Full,
                ..
            } => FaultAction::RetryAfter(FULL_WAIT),
            Self::RelayClosed {
                code: DeviceCloseCode::Idle | DeviceCloseCode::Moving | DeviceCloseCode::Normal,
                ..
            }
            | Self::MachineClosed {
                code:
                    opensecond_sealed::CloseCode::Normal
                    | opensecond_sealed::CloseCode::GoingAway
                    | opensecond_sealed::CloseCode::Lifetime,
            } => FaultAction::Reconnect,
            Self::MachineClosed {
                code: opensecond_sealed::CloseCode::Busy,
            } => FaultAction::RetryAfter(BUSY_WAIT),
            Self::RelayClosed { .. }
            | Self::SessionCut
            | Self::Refused
            | Self::Handshake
            | Self::MachineClosed { .. } => FaultAction::Fail,
        }
    }
}

impl TransportError {
    /// The [`RouteFault`] this failure carries, as the transport's own error or anywhere in its
    /// sources (an [`io::Error`]'s included), or the one a sealed session's
    /// [`SealedError`](super::sealed::SealedError) stands for; none for a failure that isn't
    /// one, such as a connection that couldn't be made.
    #[must_use]
    pub fn route_fault(&self) -> Option<RouteFault> {
        let mut next = Some(self.inner());
        while let Some(error) = next {
            if let Some(fault) = error.downcast_ref::<RouteFault>() {
                return Some(fault.clone());
            }
            if let Some(sealed) = super::sealed::SealedError::find(error) {
                return sealed.route_fault();
            }
            next = match error
                .downcast_ref::<io::Error>()
                .and_then(io::Error::get_ref)
            {
                Some(inner) => Some(inner as &(dyn StdError + 'static)),
                None => error.source(),
            };
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use std::fmt;

    use super::super::TransportErrorKind;
    use super::*;

    /// An error that has another as its source.
    #[derive(Debug)]
    struct Wrapping(RouteFault);

    impl fmt::Display for Wrapping {
        fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("wrapped")
        }
    }

    impl StdError for Wrapping {
        fn source(&self) -> Option<&(dyn StdError + 'static)> {
            Some(&self.0)
        }
    }

    #[test]
    fn a_fault_is_found_wherever_it_is_carried() {
        let direct = TransportError::new(RouteFault::SessionCut);
        assert_eq!(direct.route_fault(), Some(RouteFault::SessionCut));
        assert_eq!(direct.to_string(), "the sealed session was cut");

        let nested = TransportError::new(Wrapping(RouteFault::Refused));
        assert_eq!(nested.route_fault(), Some(RouteFault::Refused));

        let closed = RouteFault::RelayClosed {
            code: DeviceCloseCode::Offline,
            retry: None,
        };
        let read = io::Error::new(io::ErrorKind::ConnectionAborted, closed.clone());
        let failure = TransportError::from(read).with_kind(TransportErrorKind::NotSent);
        assert_eq!(failure.route_fault(), Some(closed.clone()));
        assert_eq!(
            closed.to_string(),
            "the relay closed the connection (offline)"
        );

        assert_eq!(TransportError::new("no route").route_fault(), None);
    }

    #[test]
    fn close_codes_say_what_happens_to_the_route() {
        let closed = |code, retry| RouteFault::RelayClosed { code, retry }.action();
        assert_eq!(closed(DeviceCloseCode::Offline, None), FaultAction::Fail);
        assert_eq!(closed(DeviceCloseCode::Reset, None), FaultAction::Fail);
        assert_eq!(closed(DeviceCloseCode::Timeout, None), FaultAction::Fail);
        assert_eq!(
            closed(DeviceCloseCode::Limit, Some(30)),
            FaultAction::RetryAfter(Duration::from_secs(30))
        );
        assert_eq!(
            closed(DeviceCloseCode::Full, None),
            FaultAction::RetryAfter(FULL_WAIT)
        );
        assert_eq!(closed(DeviceCloseCode::Idle, None), FaultAction::Reconnect);
        assert_eq!(
            closed(DeviceCloseCode::Moving, None),
            FaultAction::Reconnect
        );
        assert_eq!(RouteFault::SessionCut.action(), FaultAction::Fail);
        assert_eq!(RouteFault::Refused.action(), FaultAction::Fail);
        assert_eq!(RouteFault::Handshake.action(), FaultAction::Fail);
    }
}
