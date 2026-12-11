//! The relay protocol, version 1 (`docs/relay.md`): the control messages between a machine and
//! the relay and between a device and the relay, the close codes and reasons, and the relay's
//! own error header.
//!
//! A machine opens a WebSocket to `wss://<relay domain>/v1/uplink` ([`UPLINK_PATH`]). Text
//! messages carry the JSON control messages ([`Control`]) for the connection's whole life;
//! binary messages carry yamux. A device opens `wss://<relay domain>/v1/sealed/<machine id>`
//! ([`SEALED_PATH`]): its first message may be a [`DeviceControl::Ticket`], and binary messages
//! carry its sealed session (`docs/sealed.md`). Unknown fields and unknown message types are
//! ignored, so a later addition doesn't break older peers.

use std::fmt;
use std::str::FromStr;

use opensecond_identity::{
    MachineId, MachineName, Nonce, PublicKey, RelayAuthStatement, RelayDomain,
    RelayTicketStatement, SecretKey, Signature, SignatureError, TicketId, UnixMillis,
};
use serde::{Deserialize, Serialize};

use crate::open_enum::open_enum;

/// The protocol's version, sent in [`Hello`].
pub const VERSION: u32 = 1;
/// The version prefix of every path on the relay domain; the directory's API is under it too
/// (`docs/directory.md`).
pub const PATH: &str = "/v1";
/// Where machines dial: `wss://<relay domain>/v1/uplink`.
pub const UPLINK_PATH: &str = "/v1/uplink";
/// Where devices open a sealed session to a machine: `wss://<relay domain>/v1/sealed/` and the
/// machine's id.
pub const SEALED_PATH: &str = "/v1/sealed/";
/// The longest message, in bytes; a longer one closes the connection with
/// [`CloseCode::TooLarge`] (or [`DeviceCloseCode::TooLarge`]).
pub const MAX_MESSAGE: usize = 64 * 1024;
/// The longest binary message a writer sends, in bytes: the byte streams are cut into messages
/// of at most 16 KiB, anywhere, and readers concatenate them.
pub const MAX_WRITE: usize = 16 * 1024;
/// A yamux stream's window each way, in bytes, fixed.
pub const STREAM_WINDOW: u32 = 256 * 1024;

/// A control message, a JSON text message on the machine's connection, told apart by `type`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Control {
    /// Relay to machine, first.
    Hello(Hello),
    /// Machine to relay, in answer to `hello`. Boxed: it is far larger than the others.
    Auth(Box<Auth>),
    /// Relay to machine: accepted; yamux starts with the next binary message.
    Welcome(Welcome),
    /// Relay to machine: move to a new connection.
    Drain(Drain),
    /// Machine to relay: it has decided the device connection on a stream.
    Mark(Mark),
    /// Machine to relay: these tickets are no longer live.
    Retire(Retire),
    /// A message type this version doesn't know: ignored.
    #[serde(other)]
    Unknown,
}

/// `mark`: the machine has decided the device connection on `stream` (`docs/sealed.md`,
/// message 3). Sent with its `accept` or `close`, and again with `device` when a pairing
/// session pairs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Mark {
    /// The yamux stream's id.
    pub stream: u32,
    /// What the machine decided.
    pub kind: MarkKind,
}

/// What a [`Mark`] says about a device connection.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MarkKind {
    /// A paired device's session: its keys are authenticated.
    Device,
    /// A pairing session.
    Pairing,
    /// Turned away for a reason that isn't the client's fault (busy, or no common version):
    /// no failed handshake is counted, and no ticket retired, when it ends.
    Declined,
}

/// `retire`: these tickets are no longer live; the relay treats each as no ticket until it
/// expires.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Retire {
    /// The tickets' ids.
    pub tickets: Vec<TicketId>,
}

/// A text message on a device's connection, told apart by `type`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum DeviceControl {
    /// Device to relay, only as the first message: the ticket the machine gave it.
    Ticket(Ticket),
    /// Relay to device: open a new connection within `within` seconds, and close this one
    /// once its requests have finished.
    Drain(Drain),
    /// A message type this version doesn't know: ignored.
    #[serde(other)]
    Unknown,
}

/// A relay ticket (`docs/sealed.md`, "Relay tickets"): the machine's signature over its id,
/// the relay domain, the ticket's id and `expires`. The same fields travel in a sealed session's
/// `accept`, in the sealed pairing's answer and, from the device, in its first message to the
/// relay.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct Ticket {
    /// 16 random bytes, base64url without padding.
    #[cfg_attr(feature = "openapi", schema(value_type = String))]
    pub id: TicketId,
    /// When it stops counting: milliseconds since the Unix epoch, 24 hours after it was made.
    #[cfg_attr(feature = "openapi", schema(value_type = u64))]
    pub expires: UnixMillis,
    /// The machine's signature over the `opensecond relay ticket v1` statement.
    #[cfg_attr(feature = "openapi", schema(value_type = String))]
    pub signature: Signature,
}

impl Ticket {
    /// A ticket for `machine`'s key at `relay_domain`, with the id `id`, good until `expires`.
    #[must_use]
    pub fn sign(
        key: &SecretKey,
        relay_domain: RelayDomain,
        id: TicketId,
        expires: UnixMillis,
    ) -> Self {
        let statement = RelayTicketStatement::new(key.machine_id(), relay_domain, id, expires);
        Self {
            id,
            expires,
            signature: key.sign(&statement),
        }
    }

    /// The statement the signature covers, for `machine` at `relay_domain`.
    #[must_use]
    pub const fn statement(
        &self,
        machine: MachineId,
        relay_domain: RelayDomain,
    ) -> RelayTicketStatement {
        RelayTicketStatement::new(machine, relay_domain, self.id, self.expires)
    }

    /// Checks the signature by `key` (the machine's, as its uplink authenticated it) for its
    /// id at `relay_domain`. Expiry and retirement are the caller's to check.
    ///
    /// # Errors
    ///
    /// [`SignatureError`] when it doesn't verify.
    pub fn verify(&self, key: &PublicKey, relay_domain: RelayDomain) -> Result<(), SignatureError> {
        key.verify(
            &self.statement(key.machine_id(), relay_domain),
            &self.signature,
        )
    }
}

/// `hello`: the relay's greeting, with a fresh nonce for the machine to sign.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Hello {
    /// The protocol version, [`VERSION`].
    pub version: u32,
    /// 32 fresh random bytes.
    pub nonce: Nonce,
    /// The relay's clock.
    pub time: UnixMillis,
}

/// `auth`: the machine's key and its signature over the relay's domain, its nonce, its name and
/// `time`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Auth {
    /// The machine's public key; the relay derives the id from it.
    pub public_key: PublicKey,
    /// The machine's name: 1 to 60 characters, trimmed. The machine cuts a longer one before it
    /// signs; the relay refuses one that doesn't read (4400).
    pub name: MachineName,
    /// The machine's clock, which must be within 5 minutes of the relay's.
    pub time: UnixMillis,
    /// The signature over the `opensecond relay auth v1` statement.
    pub signature: Signature,
}

impl Auth {
    /// The machine's answer to `hello` from the relay at `relay_domain`.
    #[must_use]
    pub fn sign(
        key: &SecretKey,
        name: MachineName,
        relay_domain: RelayDomain,
        hello: &Hello,
        time: UnixMillis,
    ) -> Self {
        let statement = RelayAuthStatement::new(relay_domain, hello.nonce, name, time);
        Self {
            public_key: key.public_key(),
            name: statement.name().clone(),
            time,
            signature: key.sign(&statement),
        }
    }

    /// The statement the signature covers, for the relay at `relay_domain` that sent `nonce`.
    #[must_use]
    pub fn statement(&self, relay_domain: RelayDomain, nonce: Nonce) -> RelayAuthStatement {
        RelayAuthStatement::new(relay_domain, nonce, self.name.clone(), self.time)
    }

    /// Checks the signature for this relay and its nonce, and returns the machine's id.
    ///
    /// # Errors
    ///
    /// [`SignatureError`] when it doesn't verify ([`CloseCode::BadSignature`]).
    pub fn verify(
        &self,
        relay_domain: RelayDomain,
        nonce: Nonce,
    ) -> Result<MachineId, SignatureError> {
        self.public_key
            .verify(&self.statement(relay_domain, nonce), &self.signature)?;
        Ok(self.public_key.machine_id())
    }
}

/// `welcome`: the machine is connected.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Welcome {
    /// The machine's relay route, `wss://<relay domain>/v1/sealed/<id>`.
    pub url: String,
    /// The connection's limits.
    pub limits: Limits,
    /// How often the machine pings, in seconds.
    pub ping: u32,
}

/// The limits in `welcome`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Limits {
    /// The most device connections (yamux streams) open at once.
    pub streams: u32,
    /// Each stream's window, in bytes.
    pub window: u32,
}

/// `drain`: open a new connection at a random moment within `within` seconds. A machine then
/// sends yamux `GoAway` on this one and lets its streams finish; a device sends new requests on
/// the new one, and closes this one once its requests have finished.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Drain {
    /// The window, in seconds.
    pub within: u32,
}

/// How the relay closes a machine's connection, and what the machine does then.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum CloseCode {
    /// 4400: a bad handshake or an unknown version. Try again after an hour.
    BadHandshake,
    /// 4401: the signature doesn't verify. Try again after an hour.
    BadSignature,
    /// 4403: not allowed, or revoked. Try again every 15 minutes, and at once after linking.
    NotAllowed,
    /// 4408: the machine's clock is more than 5 minutes off (`time=` in the reason). Try again
    /// after 60 s.
    ClockSkew,
    /// 4409: replaced by a newer connection with the same id. Try again after 5 minutes.
    Replaced,
    /// 4410: a handshake deadline was missed (`reason=timeout`). Reconnect as after a drop.
    Deadline,
    /// 4429: too many connections for this id or account (`retry=` in the reason).
    TooMany,
    /// 4502: the authoriser can't be reached. Try again after a random 5 to 30 s.
    AuthoriserUnreachable,
    /// 1009: a message over 64 KiB. Reconnect as after a drop.
    TooLarge,
    /// 4001 (`reason=moving`): a planned handover's window ended with the machine still on
    /// this connection. Reconnect at once.
    Moving,
}

/// A close code outside the table: reconnect as after a drop.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, thiserror::Error)]
#[error("close code {0} isn't one of the relay's")]
pub struct UnknownCloseCode(pub u16);

impl From<CloseCode> for u16 {
    /// The WebSocket close code.
    fn from(code: CloseCode) -> Self {
        match code {
            CloseCode::BadHandshake => 4400,
            CloseCode::BadSignature => 4401,
            CloseCode::NotAllowed => 4403,
            CloseCode::ClockSkew => 4408,
            CloseCode::Replaced => 4409,
            CloseCode::Deadline => 4410,
            CloseCode::TooMany => 4429,
            CloseCode::AuthoriserUnreachable => 4502,
            CloseCode::TooLarge => 1009,
            CloseCode::Moving => 4001,
        }
    }
}

impl TryFrom<u16> for CloseCode {
    type Error = UnknownCloseCode;

    fn try_from(code: u16) -> Result<Self, Self::Error> {
        Ok(match code {
            4400 => Self::BadHandshake,
            4401 => Self::BadSignature,
            4403 => Self::NotAllowed,
            4408 => Self::ClockSkew,
            4409 => Self::Replaced,
            4410 => Self::Deadline,
            4429 => Self::TooMany,
            4502 => Self::AuthoriserUnreachable,
            1009 => Self::TooLarge,
            4001 => Self::Moving,
            _ => return Err(UnknownCloseCode(code)),
        })
    }
}

/// How the relay closes a device's connection (`docs/relay.md`, "The relay's own answers").
/// These are about the route, never the session, and are not authenticated: the machine's own
/// reasons travel inside the session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum DeviceCloseCode {
    /// 1000: the machine ended the stream. The session's own `close` says why; without one the
    /// session was cut.
    Normal,
    /// 1009: a message over 64 KiB.
    TooLarge,
    /// 4001 `moving`: a planned handover's window ended. Reconnect at once, on the same route.
    Moving,
    /// 4400 `bad-request`: the device broke the protocol.
    BadRequest,
    /// 4410 `timeout`: a deadline was missed. The route fails in this race.
    Timeout,
    /// 4411 `idle`: 5 minutes without a byte of the session. Reconnect when next needed.
    Idle,
    /// 4413 `too-large`: more than 16 KiB either way before the mark. The route fails in this
    /// race.
    TooLargeBeforeMark,
    /// 4429 `limit`: over a limit; wait `retry=` seconds, then try the same route.
    Limit,
    /// 4499 `reset`: the machine reset the stream. The route fails in this race.
    Reset,
    /// 4503 `offline`: the machine has no uplink. The route fails, and a race starts.
    Offline,
    /// 4507 `full`: the relay's buffers stayed full. Wait 5 s, then try the same route.
    Full,
}

impl DeviceCloseCode {
    /// The `reason` word the relay sends with it, when it sends one.
    #[must_use]
    pub const fn reason(self) -> Option<&'static str> {
        Some(match self {
            Self::Normal | Self::TooLarge => return None,
            Self::Moving => "moving",
            Self::BadRequest => "bad-request",
            Self::Timeout => "timeout",
            Self::Idle => "idle",
            Self::TooLargeBeforeMark => "too-large",
            Self::Limit => "limit",
            Self::Reset => "reset",
            Self::Offline => "offline",
            Self::Full => "full",
        })
    }

    /// Whether the route fails for it: a race no longer counts the route. `limit`, `full`,
    /// `idle` and `moving` are about one connection, and don't fail the route; `1000` is the
    /// session's own business.
    #[must_use]
    pub const fn fails_route(self) -> bool {
        matches!(
            self,
            Self::TooLarge
                | Self::BadRequest
                | Self::Timeout
                | Self::TooLargeBeforeMark
                | Self::Reset
                | Self::Offline
        )
    }
}

impl From<DeviceCloseCode> for u16 {
    /// The WebSocket close code.
    fn from(code: DeviceCloseCode) -> Self {
        match code {
            DeviceCloseCode::Normal => 1000,
            DeviceCloseCode::TooLarge => 1009,
            DeviceCloseCode::Moving => 4001,
            DeviceCloseCode::BadRequest => 4400,
            DeviceCloseCode::Timeout => 4410,
            DeviceCloseCode::Idle => 4411,
            DeviceCloseCode::TooLargeBeforeMark => 4413,
            DeviceCloseCode::Limit => 4429,
            DeviceCloseCode::Reset => 4499,
            DeviceCloseCode::Offline => 4503,
            DeviceCloseCode::Full => 4507,
        }
    }
}

impl TryFrom<u16> for DeviceCloseCode {
    type Error = UnknownCloseCode;

    fn try_from(code: u16) -> Result<Self, Self::Error> {
        Ok(match code {
            1000 => Self::Normal,
            1009 => Self::TooLarge,
            4001 => Self::Moving,
            4400 => Self::BadRequest,
            4410 => Self::Timeout,
            4411 => Self::Idle,
            4413 => Self::TooLargeBeforeMark,
            4429 => Self::Limit,
            4499 => Self::Reset,
            4503 => Self::Offline,
            4507 => Self::Full,
            _ => return Err(UnknownCloseCode(code)),
        })
    }
}

/// A close reason: ASCII `key=value` pairs separated by `;`, at most 123 bytes, with
/// `reason=<word>` always, plus `time=` (4408) or `retry=` (4429). Unknown keys are ignored.
///
/// The word is 1 or more visible ASCII characters other than `;` and `=`. Every reason this
/// type holds fits the 123 bytes.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct CloseReason {
    reason: String,
    time: Option<UnixMillis>,
    retry: Option<u32>,
}

/// Why a close reason can't be made or read.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, thiserror::Error)]
#[non_exhaustive]
pub enum CloseReasonError {
    /// Over 123 bytes, WebSocket's limit.
    #[error("a close reason is at most 123 bytes")]
    TooLong,
    /// The word is empty, or has a character other than visible ASCII, or a `;` or `=`.
    #[error("a close reason's word is visible ASCII without ; or =")]
    Word,
    /// Not `key=value` pairs separated by `;`, or a `time` or `retry` that isn't a number.
    #[error("a close reason is ASCII key=value pairs separated by ;")]
    Malformed,
    /// No `reason=`.
    #[error("a close reason has a reason=")]
    NoReason,
}

impl CloseReason {
    /// WebSocket's limit on a close reason, in bytes.
    pub const MAX_LEN: usize = 123;

    /// `reason=<word>`, with `time=` and `retry=` when given.
    ///
    /// # Errors
    ///
    /// [`CloseReasonError::Word`] for a word that isn't one, and
    /// [`CloseReasonError::TooLong`] when the whole is over 123 bytes.
    pub fn new(
        reason: &str,
        time: Option<UnixMillis>,
        retry: Option<u32>,
    ) -> Result<Self, CloseReasonError> {
        let is_word = !reason.is_empty()
            && reason
                .bytes()
                .all(|byte| byte.is_ascii_graphic() && byte != b';' && byte != b'=');
        if !is_word {
            return Err(CloseReasonError::Word);
        }
        let made = Self {
            reason: reason.to_owned(),
            time,
            retry,
        };
        if made.to_string().len() > Self::MAX_LEN {
            return Err(CloseReasonError::TooLong);
        }
        Ok(made)
    }

    /// The word for why (`timeout`, ...).
    #[must_use]
    pub fn reason(&self) -> &str {
        &self.reason
    }

    /// The relay's clock, on 4408.
    #[must_use]
    pub const fn time(&self) -> Option<UnixMillis> {
        self.time
    }

    /// How many seconds to wait, on 4429.
    #[must_use]
    pub const fn retry(&self) -> Option<u32> {
        self.retry
    }
}

impl fmt::Display for CloseReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "reason={}", self.reason)?;
        if let Some(time) = self.time {
            write!(f, ";time={time}")?;
        }
        if let Some(retry) = self.retry {
            write!(f, ";retry={retry}")?;
        }
        Ok(())
    }
}

impl FromStr for CloseReason {
    type Err = CloseReasonError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        if text.len() > Self::MAX_LEN {
            return Err(CloseReasonError::TooLong);
        }
        if !text.is_ascii() {
            return Err(CloseReasonError::Malformed);
        }
        let mut reason = None;
        let mut time = None;
        let mut retry = None;
        for pair in text.split(';') {
            let (key, value) = pair.split_once('=').ok_or(CloseReasonError::Malformed)?;
            match key {
                "reason" => reason = Some(value),
                "time" => {
                    let millis: u64 = value.parse().map_err(|_| CloseReasonError::Malformed)?;
                    time = Some(UnixMillis::new(millis).map_err(|_| CloseReasonError::Malformed)?);
                }
                "retry" => retry = Some(value.parse().map_err(|_| CloseReasonError::Malformed)?),
                _ => {}
            }
        }
        Self::new(reason.ok_or(CloseReasonError::NoReason)?, time, retry)
    }
}

open_enum! {
    /// The code in [`OPENSECOND_RELAY_ERROR`](crate::headers::OPENSECOND_RELAY_ERROR) on the relay's
    /// plain HTTP refusals before a WebSocket upgrade, with the contract's error body. A device
    /// treats any refused upgrade as the route failing in this race.
    pub enum RelayError {
        /// 404: a path that isn't the relay's, or a machine id that isn't well formed.
        UnknownPath = "unknown-path",
        /// 426: not a WebSocket upgrade.
        UpgradeRequired = "upgrade-required",
        /// 431: the request's head is over 8 KiB.
        TooLarge = "too-large",
        /// 429: the client address is over the failed-handshake limit; `Retry-After` says how
        /// long to wait.
        Limit = "limit",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn close_codes_round_trip() {
        for code in [4400, 4401, 4403, 4408, 4409, 4410, 4429, 4502, 1009, 4001] {
            assert_eq!(CloseCode::try_from(code).map(u16::from), Ok(code));
        }
        assert_eq!(CloseCode::try_from(1000), Err(UnknownCloseCode(1000)));
    }

    #[test]
    fn device_close_codes_round_trip() {
        for code in [
            1000, 1009, 4001, 4400, 4410, 4411, 4413, 4429, 4499, 4503, 4507,
        ] {
            assert_eq!(DeviceCloseCode::try_from(code).map(u16::from), Ok(code));
        }
        assert_eq!(DeviceCloseCode::try_from(4403), Err(UnknownCloseCode(4403)));
        assert!(DeviceCloseCode::Offline.fails_route());
        assert!(!DeviceCloseCode::Limit.fails_route());
        assert_eq!(DeviceCloseCode::Timeout.reason(), Some("timeout"));
    }

    #[test]
    fn a_ticket_verifies_for_its_machine_and_relay_only() {
        let key = SecretKey::from_bytes(&[4; 32]);
        let domain: RelayDomain = "relay.example".parse().unwrap();
        let expires = UnixMillis::new(1_795_561_073_000).unwrap();
        let ticket = Ticket::sign(&key, domain.clone(), TicketId::from_bytes([2; 16]), expires);
        assert_eq!(ticket.verify(&key.public_key(), domain.clone()), Ok(()));
        let other = SecretKey::from_bytes(&[5; 32]).public_key();
        assert_eq!(ticket.verify(&other, domain), Err(SignatureError));
        assert_eq!(
            ticket.verify(&key.public_key(), "other.example".parse().unwrap()),
            Err(SignatureError)
        );
        let json = serde_json::to_value(DeviceControl::Ticket(ticket)).unwrap();
        assert_eq!(json["type"], "ticket");
        assert_eq!(
            serde_json::from_value::<DeviceControl>(json).unwrap(),
            DeviceControl::Ticket(ticket)
        );
    }

    #[test]
    fn marks_and_retires_are_control_messages() {
        let mark: Control =
            serde_json::from_str(r#"{"type":"mark","stream":3,"kind":"pairing"}"#).unwrap();
        assert_eq!(
            mark,
            Control::Mark(Mark {
                stream: 3,
                kind: MarkKind::Pairing
            })
        );
        let retire = Control::Retire(Retire {
            tickets: vec![TicketId::from_bytes([1; 16])],
        });
        let json = serde_json::to_string(&retire).unwrap();
        assert_eq!(
            json,
            r#"{"type":"retire","tickets":["AQEBAQEBAQEBAQEBAQEBAQ"]}"#
        );
    }

    #[test]
    fn close_reasons_are_checked_when_made() {
        let time = UnixMillis::new(1_795_561_073_000).unwrap();
        let clock = CloseReason::new("clock", Some(time), None).unwrap();
        assert_eq!(clock.to_string(), "reason=clock;time=1795561073000");
        assert_eq!(
            (clock.reason(), clock.time(), clock.retry()),
            ("clock", Some(time), None)
        );
        for word in ["", "a;b", "a=b", "a b", "é"] {
            assert_eq!(
                CloseReason::new(word, None, None),
                Err(CloseReasonError::Word),
                "{word:?}"
            );
        }
        assert!(CloseReason::new(&"x".repeat(116), None, None).is_ok());
        assert_eq!(
            CloseReason::new(&"x".repeat(117), None, None),
            Err(CloseReasonError::TooLong)
        );
        assert_eq!(
            CloseReason::new(&"x".repeat(100), Some(time), None),
            Err(CloseReasonError::TooLong)
        );
    }

    #[test]
    fn close_reasons_read_and_write() {
        let reason: CloseReason = "reason=clock;time=1795561073000;future=1".parse().unwrap();
        assert_eq!(reason.to_string(), "reason=clock;time=1795561073000");
        assert_eq!(
            "time=1".parse::<CloseReason>(),
            Err(CloseReasonError::NoReason)
        );
        assert_eq!(
            "reason".parse::<CloseReason>(),
            Err(CloseReasonError::Malformed)
        );
        assert_eq!(
            "reason=a=b".parse::<CloseReason>(),
            Err(CloseReasonError::Word)
        );
        assert_eq!(
            "reason=x;retry=soon".parse::<CloseReason>(),
            Err(CloseReasonError::Malformed)
        );
    }

    #[test]
    fn an_auth_verifies_for_its_relay_and_nonce_only() {
        let key = SecretKey::from_bytes(&[4; 32]);
        let domain: RelayDomain = "relay.example".parse().unwrap();
        let hello = Hello {
            version: VERSION,
            nonce: Nonce::from_bytes([8; 32]),
            time: UnixMillis::new(1_795_561_073_000).unwrap(),
        };
        let name = MachineName::cut("Main computer").unwrap();
        let auth = Auth::sign(&key, name, domain.clone(), &hello, hello.time);
        assert_eq!(
            auth.verify(domain.clone(), hello.nonce),
            Ok(key.machine_id())
        );
        let other: RelayDomain = "other.example".parse().unwrap();
        assert_eq!(auth.verify(other, hello.nonce), Err(SignatureError));
        assert_eq!(
            auth.verify(domain.clone(), Nonce::from_bytes([9; 32])),
            Err(SignatureError)
        );
        let mut renamed = auth;
        renamed.name = MachineName::cut("Another").unwrap();
        assert_eq!(
            renamed.verify(domain, hello.nonce),
            Err(SignatureError),
            "the name is signed"
        );
    }
}
