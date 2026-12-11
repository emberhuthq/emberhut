//! Why a sealed session failed or ended, as a type a caller can match on.
//!
//! Every [`TransportError`] a sealed session gives carries a [`SealedError`] in its source
//! chain: [`SealedError::find`] reads it back from the transport's error, from the
//! [`io::Error`] of an answer's body read, or from anything that wraps them.

use std::error::Error as StdError;
use std::fmt;
use std::time::Duration;

use opensecond_api::relay::{CloseReason, DeviceCloseCode};
use opensecond_sealed::CloseCode;

use super::super::{TransportError, TransportErrorKind};

/// Why a sealed session failed, or how it ended (`docs/sealed.md`, "Failures" and "Close
/// codes"; `docs/relay.md`, "The relay's own answers").
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum SealedError {
    /// `version`: no version both sides speak, or only one below this device's floor for the
    /// machine.
    #[error("the machine speaks no sealed version this device can use")]
    Version,
    /// `handshake`: message 2 didn't decrypt, or a key agreement gave zeros.
    #[error("the sealed handshake failed")]
    Handshake,
    /// `machine-key`: the machine's identity key isn't the pinned one, or doesn't give the
    /// route's id.
    #[error("the machine's key isn't the one this device knows")]
    MachineKey,
    /// `statement`: the machine's static statement didn't pass; `clock` when its time window
    /// failed, so one of the clocks is wrong.
    #[error("{}", if *clock { "This device's clock is wrong" } else { "the machine's static statement doesn't pass" })]
    Statement {
        /// The time window failed.
        clock: bool,
    },
    /// `timeout`: a deadline passed (message 2, `accept`, or a connection found dead after a
    /// `ping`).
    #[error("the sealed session timed out")]
    Timeout,
    /// `refused`: the stream ended before `accept` or `close`.
    #[error("the machine refused the sealed session, or the relay closed it")]
    Refused,
    /// `protocol`: a broken rule, on either side.
    #[error("the sealed session broke its protocol")]
    Protocol,
    /// `cut`: the session's byte stream ended without a `close`.
    #[error("the sealed session was cut")]
    Cut,
    /// The machine closed the session with this code, in place of `accept` or later.
    #[error("the machine closed the sealed session ({})", .0.name())]
    Machine(CloseCode),
    /// The relay closed the connection with this code, before or without the machine's
    /// `close`.
    #[error("the relay closed the connection ({})", .0)]
    Relay(RelayClose),
    /// The relay refused the WebSocket upgrade with this HTTP status: the route fails in this
    /// race.
    #[error("the relay refused the connection ({status})")]
    Upgrade {
        /// The HTTP status.
        status: u16,
        /// Its `OpenSecond-Relay-Error` word, when it sent one.
        relay_error: Option<String>,
    },
    /// The machine no longer knows this device: it offered a pairing session to a device that
    /// holds tokens for it. The device sent no token, closed the session, and the relay route
    /// is unavailable until it pairs again.
    #[error("Pair this device again to use the relay")]
    Forgotten,
    /// A pairing session was answered as a paired device's session: this device's key is
    /// already on a row.
    #[error("this device is already paired with the machine")]
    AlreadyPaired,
    /// The route couldn't be reached (its name, the connection or TLS failed), in the dial's
    /// own words.
    #[error("the relay can't be reached: {0}")]
    Unreachable(String),
    /// This device closed the session.
    #[error("the sealed session is closed")]
    Closed,
}

impl SealedError {
    /// The first [`SealedError`] in `error`'s source chain, `error` included: in a
    /// [`TransportError`] the session gave, in an answer body's [`io::Error`](std::io::Error),
    /// or in anything that wraps them.
    #[must_use]
    pub fn find<'a>(error: &'a (dyn StdError + 'static)) -> Option<&'a Self> {
        let mut next = Some(error);
        while let Some(error) = next {
            if let Some(sealed) = error.downcast_ref::<Self>() {
                return Some(sealed);
            }
            if let Some(failure) = error.downcast_ref::<Failure>() {
                return Some(&failure.0);
            }
            if let Some(transport) = error.downcast_ref::<TransportError>()
                && let Some(sealed) = transport.source().and_then(|source| Self::find(source))
            {
                return Some(sealed);
            }
            if let Some(io) = error.downcast_ref::<std::io::Error>()
                && let Some(sealed) = io.get_ref().and_then(|inner| Self::find(inner))
            {
                return Some(sealed);
            }
            next = error.source();
        }
        None
    }

    /// The relay's close, when the relay ended the connection.
    #[must_use]
    pub fn relay_close(&self) -> Option<&RelayClose> {
        match self {
            Self::Relay(close) => Some(close),
            _ => None,
        }
    }

    /// The [`RouteFault`](crate::transport::RouteFault) it stands for, for the route's race:
    /// the relay's close codes as they are, a cut session, the machine's own close, a refused
    /// connection; every other failure is the handshake's. A session this device closed itself
    /// stands for none.
    #[must_use]
    pub fn route_fault(&self) -> Option<crate::transport::RouteFault> {
        use crate::transport::RouteFault;
        Some(match self {
            Self::Relay(close) => match close.known {
                Some(code) => RouteFault::RelayClosed {
                    code,
                    retry: close.retry(),
                },
                None => RouteFault::Refused,
            },
            Self::Cut => RouteFault::SessionCut,
            Self::Machine(code) => RouteFault::MachineClosed { code: *code },
            Self::Refused | Self::Upgrade { .. } | Self::Unreachable(_) | Self::Timeout => {
                RouteFault::Refused
            }
            Self::Closed => return None,
            _ => RouteFault::Handshake,
        })
    }

    /// The machine's close code, when the machine ended the session.
    #[must_use]
    pub fn machine_close(&self) -> Option<CloseCode> {
        match self {
            Self::Machine(code) => Some(*code),
            _ => None,
        }
    }

    /// Whether the machine signed this device out (`signed-out`): the device signs out of the
    /// machine, as on a 401 with `signIn`.
    #[must_use]
    pub fn is_signed_out(&self) -> bool {
        matches!(self, Self::Machine(CloseCode::SignedOut))
    }

    /// Whether the machine has forgotten this device's key (kind pairing, or `not-paired`, for
    /// a device that holds tokens): the relay route is unavailable until it pairs again.
    #[must_use]
    pub fn is_forgotten(&self) -> bool {
        matches!(self, Self::Forgotten | Self::Machine(CloseCode::NotPaired))
    }

    /// Whether the relay route fails for it (`docs/connect.md`, "The race"): every device
    /// error, a refused upgrade, a `close` in place of `accept` other than one asking to come
    /// back later, and the relay's closes that are about the route rather than one connection.
    #[must_use]
    pub fn fails_route(&self) -> bool {
        match self {
            Self::Relay(close) => close.fails_route(),
            Self::Machine(code) => !matches!(
                code,
                CloseCode::Normal | CloseCode::GoingAway | CloseCode::Lifetime | CloseCode::Busy
            ),
            Self::Closed => false,
            _ => true,
        }
    }

    /// What the device does next (`docs/sealed.md`'s close codes, `docs/relay.md`'s table),
    /// with any random wait drawn now. Nothing here waits: the caller opens the next session.
    #[must_use]
    pub fn reconnect(&self) -> Reconnect {
        match self {
            Self::Machine(CloseCode::GoingAway) => Reconnect::After(random_between(0, 5_000)),
            Self::Machine(CloseCode::Lifetime) => Reconnect::Now,
            Self::Machine(CloseCode::Busy) => Reconnect::Busy(random_between(1_000, 5_000)),
            Self::Machine(CloseCode::Normal | CloseCode::PairingOver) | Self::Closed => {
                Reconnect::WhenNeeded
            }
            Self::Machine(CloseCode::SignedOut) => Reconnect::SignedOut,
            Self::Forgotten | Self::Machine(CloseCode::NotPaired) => Reconnect::Unavailable,
            Self::Relay(close) => close.reconnect(),
            _ => Reconnect::Race,
        }
    }

    /// The transport's error for it, of this kind; a timeout when it is one.
    pub(crate) fn into_transport(self, kind: TransportErrorKind) -> TransportError {
        let timeout = self == Self::Timeout;
        let failure = Failure(self);
        let error = if timeout {
            TransportError::timeout(failure)
        } else {
            TransportError::new(failure)
        };
        error.with_kind(kind)
    }
}

/// What a device does after a session ended, as data: nothing in the transport sleeps.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum Reconnect {
    /// Open a new session on the same route at once (`lifetime`, the relay's `moving`).
    Now,
    /// Open a new session on the same route after this wait (`going-away`, the relay's
    /// `limit` with its `retry`, and `full`).
    After(Duration),
    /// The machine was busy: open a new session after this wait, at most 3 times a minute.
    Busy(Duration),
    /// Open a new session when one is next needed (a `normal` close, the relay's `idle`).
    WhenNeeded,
    /// The route failed: race the machine's routes again (`docs/connect.md`).
    Race,
    /// The machine signed this device out: sign out of it, as on a 401 with `signIn`.
    SignedOut,
    /// The relay route is unavailable until this device pairs again.
    Unavailable,
}

/// How the relay closed a device's connection: its code and its parsed reason.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RelayClose {
    /// The WebSocket close code.
    pub code: u16,
    /// The code, when it is one of the relay's.
    pub known: Option<DeviceCloseCode>,
    /// The reason, when it reads as the relay's `key=value` pairs.
    pub reason: Option<CloseReason>,
}

impl RelayClose {
    /// A close with this code and reason text.
    #[must_use]
    pub fn new(code: u16, reason: &str) -> Self {
        Self {
            code,
            known: DeviceCloseCode::try_from(code).ok(),
            reason: reason.parse().ok(),
        }
    }

    /// The `retry=` of the reason, in seconds (`limit`).
    #[must_use]
    pub fn retry(&self) -> Option<u32> {
        self.reason.as_ref().and_then(CloseReason::retry)
    }

    /// Whether the route fails for it; an unknown code does (as after a drop).
    #[must_use]
    pub fn fails_route(&self) -> bool {
        self.known.is_none_or(DeviceCloseCode::fails_route)
    }

    /// What the device does next.
    #[must_use]
    pub fn reconnect(&self) -> Reconnect {
        match self.known {
            Some(DeviceCloseCode::Moving) => Reconnect::Now,
            Some(DeviceCloseCode::Idle) => Reconnect::WhenNeeded,
            Some(DeviceCloseCode::Limit) => {
                Reconnect::After(Duration::from_secs(self.retry().map_or(5, u64::from)))
            }
            Some(DeviceCloseCode::Full) => Reconnect::After(Duration::from_secs(5)),
            _ => Reconnect::Race,
        }
    }
}

impl fmt::Display for RelayClose {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.code)?;
        if let Some(reason) = &self.reason {
            write!(f, " {}", reason.reason())?;
        }
        Ok(())
    }
}

/// A [`SealedError`] inside a [`TransportError`]: it shows as the error, and is the
/// transport error's source, so [`SealedError::find`] reaches it.
#[derive(Debug)]
pub(crate) struct Failure(pub(crate) SealedError);

impl fmt::Display for Failure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(&self.0, f)
    }
}

impl StdError for Failure {
    fn source(&self) -> Option<&(dyn StdError + 'static)> {
        Some(&self.0)
    }
}

/// A random wait from `low` to `high` milliseconds; `low` when there is no randomness.
fn random_between(low: u64, high: u64) -> Duration {
    let mut bytes = [0_u8; 8];
    let spread = high.saturating_sub(low).saturating_add(1);
    let offset = match getrandom::getrandom(&mut bytes) {
        Ok(()) => u64::from_le_bytes(bytes) % spread,
        Err(_) => 0,
    };
    Duration::from_millis(low + offset)
}

#[cfg(test)]
mod tests {
    use std::io;

    use super::*;

    #[test]
    fn the_typed_reason_is_found_through_the_chain() {
        let error = SealedError::MachineKey.into_transport(TransportErrorKind::NotSent);
        assert_eq!(error.kind(), TransportErrorKind::NotSent);
        assert_eq!(error.to_string(), SealedError::MachineKey.to_string());
        assert_eq!(SealedError::find(&error), Some(&SealedError::MachineKey));
        let read = io::Error::new(
            io::ErrorKind::TimedOut,
            SealedError::Timeout.into_transport(TransportErrorKind::Sent),
        );
        assert_eq!(SealedError::find(&read), Some(&SealedError::Timeout));
        let back = TransportError::from(read);
        assert!(back.is_timeout());
        assert_eq!(SealedError::find(&back), Some(&SealedError::Timeout));
    }

    #[test]
    fn close_codes_say_what_comes_next() {
        let limit = SealedError::Relay(RelayClose::new(4429, "reason=limit;retry=7"));
        assert_eq!(limit.relay_close().and_then(RelayClose::retry), Some(7));
        assert_eq!(limit.reconnect(), Reconnect::After(Duration::from_secs(7)));
        assert!(!limit.fails_route());
        let offline = SealedError::Relay(RelayClose::new(4503, "reason=offline"));
        assert!(offline.fails_route());
        assert_eq!(offline.reconnect(), Reconnect::Race);
        assert!(RelayClose::new(4999, "").fails_route());
        match SealedError::Machine(CloseCode::Busy).reconnect() {
            Reconnect::Busy(wait) => assert!((1..=5).contains(&wait.as_secs())),
            other => panic!("{other:?}"),
        }
        match SealedError::Machine(CloseCode::GoingAway).reconnect() {
            Reconnect::After(wait) => assert!(wait <= Duration::from_secs(5)),
            other => panic!("{other:?}"),
        }
        assert_eq!(
            SealedError::Machine(CloseCode::Lifetime).reconnect(),
            Reconnect::Now
        );
        assert!(SealedError::Machine(CloseCode::SignedOut).is_signed_out());
        assert!(SealedError::Machine(CloseCode::NotPaired).is_forgotten());
        assert_eq!(SealedError::Forgotten.reconnect(), Reconnect::Unavailable);
        assert_eq!(
            SealedError::Statement { clock: true }.to_string(),
            "This device's clock is wrong"
        );
    }
}
