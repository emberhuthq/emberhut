//! Records: a session's plaintexts (`docs/sealed.md`, "Records"), and the `close` codes.

use opensecond_identity::{Signature, TicketId, UnixMillis};

use crate::extensions::{Extensions, MalformedExtensions};

/// The longest plaintext of a record.
pub const MAX_PLAINTEXT: usize = 16_384;
/// The most bytes of the inner stream one `data` record carries.
pub const MAX_DATA: usize = MAX_PLAINTEXT - 3;
/// The longest reason a `close` carries, in bytes.
pub const MAX_REASON: usize = 123;
/// The `accept` extension type of a relay ticket.
pub const TICKET_EXTENSION: u16 = 0x0001;

/// How a session is closed, by either side (`docs/sealed.md`, "Close codes"). A code a reader
/// doesn't know is read as [`CloseCode::Protocol`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum CloseCode {
    /// 0: the side is done with the session.
    Normal,
    /// 1: the machine is shutting down or restarting; reconnect after a random 0 to 5 s.
    GoingAway,
    /// 2: the device was signed out, and its key forgotten.
    SignedOut,
    /// 3: the session reached its lifetime; reconnect at once.
    Lifetime,
    /// 4: the device's static statement didn't pass.
    Statement,
    /// 5: a record broke the protocol's rules.
    Protocol,
    /// 6: the pairing session's attempt is done, or its time ran out.
    PairingOver,
    /// 7: too many sessions; reconnect after a random 1 to 5 s, at most 3 times a minute.
    Busy,
    /// 8: the device's key is on no row, and no pairing code is outstanding.
    NotPaired,
}

impl CloseCode {
    /// Its number on the wire.
    #[must_use]
    pub const fn code(self) -> u16 {
        match self {
            Self::Normal => 0,
            Self::GoingAway => 1,
            Self::SignedOut => 2,
            Self::Lifetime => 3,
            Self::Statement => 4,
            Self::Protocol => 5,
            Self::PairingOver => 6,
            Self::Busy => 7,
            Self::NotPaired => 8,
        }
    }

    /// The code numbered `code`; an unknown one is [`CloseCode::Protocol`].
    #[must_use]
    pub const fn from_code(code: u16) -> Self {
        match code {
            0 => Self::Normal,
            1 => Self::GoingAway,
            2 => Self::SignedOut,
            3 => Self::Lifetime,
            4 => Self::Statement,
            6 => Self::PairingOver,
            7 => Self::Busy,
            8 => Self::NotPaired,
            _ => Self::Protocol,
        }
    }

    /// Its name, for logs.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Normal => "normal",
            Self::GoingAway => "going-away",
            Self::SignedOut => "signed-out",
            Self::Lifetime => "lifetime",
            Self::Statement => "statement",
            Self::Protocol => "protocol",
            Self::PairingOver => "pairing-over",
            Self::Busy => "busy",
            Self::NotPaired => "not-paired",
        }
    }
}

/// What kind of session an `accept` opens.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum AcceptKind {
    /// `0x01`: a paired device's session.
    Device,
    /// `0x02`: a pairing session.
    Pairing,
}

/// A relay ticket as `accept` carries it: the ticket's id, when it expires, and the machine's
/// signature over the `opensecond relay ticket v1` statement.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ticket {
    /// The ticket's id.
    pub id: TicketId,
    /// When it stops counting.
    pub expires: UnixMillis,
    /// The machine's signature.
    pub signature: Signature,
}

impl Ticket {
    /// Its encoding as an extension value: id, `expires` (`u64`), signature; 88 bytes.
    #[must_use]
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(88);
        out.extend_from_slice(self.id.as_bytes());
        out.extend_from_slice(&self.expires.get().to_be_bytes());
        out.extend_from_slice(&self.signature.to_bytes());
        out
    }

    /// Reads an extension value.
    fn from_bytes(bytes: &[u8]) -> Option<Self> {
        let (id, rest) = bytes.split_first_chunk::<16>()?;
        let (expires, rest) = rest.split_first_chunk::<8>()?;
        let signature: &[u8; 64] = rest.try_into().ok()?;
        Some(Self {
            id: TicketId::from_bytes(*id),
            expires: UnixMillis::new(u64::from_be_bytes(*expires)).ok()?,
            signature: Signature::from_bytes(signature),
        })
    }
}

/// `accept`: the machine's first record.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Accept {
    /// The session's kind.
    pub kind: AcceptKind,
    /// The relay ticket, in a device session through the relay.
    pub ticket: Option<Ticket>,
    /// Extensions this version doesn't know, kept as read.
    pub other: Extensions,
}

/// `close`: the session ends.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Close {
    /// Why.
    pub code: CloseCode,
    /// A reason for logs, never shown: at most 123 bytes.
    pub reason: String,
}

impl Close {
    /// A close with `code` and a reason cut to 123 bytes at a character boundary.
    #[must_use]
    pub fn new(code: CloseCode, reason: &str) -> Self {
        let mut end = reason.len().min(MAX_REASON);
        while !reason.is_char_boundary(end) {
            end -= 1;
        }
        Self {
            code,
            reason: reason[..end].to_owned(),
        }
    }
}

/// One record's plaintext.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Record {
    /// `0x01`, the machine's first record.
    Accept(Accept),
    /// `0x02`: 1 to 16,381 bytes of the inner stream.
    Data(Vec<u8>),
    /// `0x03`: answered at once with `pong`.
    Ping([u8; 8]),
    /// `0x04`: the answer to a `ping`.
    Pong([u8; 8]),
    /// `0x05`: the sender's cipher rekeys right after it.
    Rekey,
    /// `0x06`: the session ends.
    Close(Close),
    /// `0x80`: only padding, ignored.
    Padding,
    /// A type from `0x81` to `0xff` this version doesn't know: ignored.
    Ignored(u8),
}

/// A record that breaks the rules: the reader closes with `protocol`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum RecordError {
    /// Shorter than its header, or a body longer than the plaintext.
    #[error("a record shorter than its own length")]
    Short,
    /// A padding byte that isn't zero.
    #[error("padding that isn't zero")]
    Padding,
    /// A type that must be understood and isn't known.
    #[error("record type {0:#04x} must be understood")]
    UnknownType(u8),
    /// A body that isn't its type's.
    #[error("a malformed body for record type {0:#04x}")]
    Body(u8),
}

impl From<MalformedExtensions> for RecordError {
    fn from(_: MalformedExtensions) -> Self {
        Self::Body(0x01)
    }
}

impl Record {
    /// Its type byte.
    #[must_use]
    pub const fn kind(&self) -> u8 {
        match self {
            Self::Accept(_) => 0x01,
            Self::Data(_) => 0x02,
            Self::Ping(_) => 0x03,
            Self::Pong(_) => 0x04,
            Self::Rekey => 0x05,
            Self::Close(_) => 0x06,
            Self::Padding => 0x80,
            Self::Ignored(kind) => *kind,
        }
    }

    /// The plaintext, with `padding` zero bytes after the body.
    ///
    /// # Panics
    ///
    /// When the plaintext would be over 16,384 bytes: a `data` body is at most 16,381 bytes, and
    /// callers keep padding within the limit.
    #[must_use]
    pub fn encode_padded(&self, padding: usize) -> Vec<u8> {
        let mut body = Vec::new();
        match self {
            Self::Accept(accept) => {
                body.push(match accept.kind {
                    AcceptKind::Device => 0x01,
                    AcceptKind::Pairing => 0x02,
                });
                let mut entries = accept.other.entries().to_vec();
                if let Some(ticket) = &accept.ticket {
                    entries.push(crate::extensions::Extension {
                        kind: TICKET_EXTENSION,
                        value: ticket.to_bytes(),
                    });
                    entries.sort_by_key(|entry| entry.kind);
                }
                let extensions = Extensions::from_entries(entries).unwrap_or_default();
                let length = u16::try_from(extensions.len()).unwrap_or(u16::MAX);
                body.extend_from_slice(&length.to_be_bytes());
                extensions.write(&mut body);
            }
            Self::Data(bytes) => body.extend_from_slice(bytes),
            Self::Ping(bytes) | Self::Pong(bytes) => body.extend_from_slice(bytes),
            Self::Rekey | Self::Padding | Self::Ignored(_) => {}
            Self::Close(close) => {
                body.extend_from_slice(&close.code.code().to_be_bytes());
                body.extend_from_slice(close.reason.as_bytes());
            }
        }
        let total = 3 + body.len() + padding;
        assert!(
            total <= MAX_PLAINTEXT,
            "a record's plaintext is at most 16,384 bytes"
        );
        let mut out = Vec::with_capacity(total);
        out.push(self.kind());
        out.extend_from_slice(&u16::try_from(body.len()).unwrap_or(u16::MAX).to_be_bytes());
        out.extend_from_slice(&body);
        out.resize(total, 0);
        out
    }

    /// The plaintext, without padding (what version 1 sends).
    #[must_use]
    pub fn encode(&self) -> Vec<u8> {
        self.encode_padded(0)
    }

    /// Reads a plaintext.
    ///
    /// # Errors
    ///
    /// [`RecordError`] when it breaks the rules.
    pub fn decode(plaintext: &[u8]) -> Result<Self, RecordError> {
        let [kind, l0, l1, rest @ ..] = plaintext else {
            return Err(RecordError::Short);
        };
        let length = usize::from(u16::from_be_bytes([*l0, *l1]));
        if rest.len() < length || plaintext.len() > MAX_PLAINTEXT {
            return Err(RecordError::Short);
        }
        let (body, padding) = rest.split_at(length);
        if padding.iter().any(|byte| *byte != 0) {
            return Err(RecordError::Padding);
        }
        let kind = *kind;
        let malformed = RecordError::Body(kind);
        Ok(match kind {
            0x01 => Self::Accept(decode_accept(body)?),
            0x02 if (1..=MAX_DATA).contains(&body.len()) => Self::Data(body.to_vec()),
            0x03 => Self::Ping(body.try_into().map_err(|_| malformed)?),
            0x04 => Self::Pong(body.try_into().map_err(|_| malformed)?),
            0x05 if body.is_empty() => Self::Rekey,
            0x06 => {
                let (code, reason) = body.split_first_chunk::<2>().ok_or(malformed)?;
                if reason.len() > MAX_REASON {
                    return Err(malformed);
                }
                let reason = std::str::from_utf8(reason).map_err(|_| malformed)?;
                Self::Close(Close {
                    code: CloseCode::from_code(u16::from_be_bytes(*code)),
                    reason: reason.to_owned(),
                })
            }
            0x80 if body.is_empty() => Self::Padding,
            0x81..=0xff => Self::Ignored(kind),
            0x02 | 0x05 | 0x80 => return Err(malformed),
            _ => return Err(RecordError::UnknownType(kind)),
        })
    }
}

fn decode_accept(body: &[u8]) -> Result<Accept, RecordError> {
    let malformed = RecordError::Body(0x01);
    let [kind, x0, x1, rest @ ..] = body else {
        return Err(malformed);
    };
    let kind = match kind {
        0x01 => AcceptKind::Device,
        0x02 => AcceptKind::Pairing,
        _ => return Err(malformed),
    };
    if rest.len() != usize::from(u16::from_be_bytes([*x0, *x1])) {
        return Err(malformed);
    }
    let all = Extensions::parse(rest)?;
    let ticket = all
        .get(TICKET_EXTENSION)
        .map(|value| Ticket::from_bytes(value).ok_or(malformed))
        .transpose()?;
    let other = Extensions::from_entries(
        all.entries()
            .iter()
            .filter(|entry| entry.kind != TICKET_EXTENSION)
            .cloned()
            .collect(),
    )?;
    Ok(Accept {
        kind,
        ticket,
        other,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ticket() -> Ticket {
        Ticket {
            id: TicketId::from_bytes([1; 16]),
            expires: UnixMillis::new(1_795_561_073_000).unwrap(),
            signature: Signature::from_bytes(&[2; 64]),
        }
    }

    #[test]
    fn an_accept_with_a_ticket_is_98_bytes() {
        let accept = Record::Accept(Accept {
            kind: AcceptKind::Device,
            ticket: Some(ticket()),
            other: Extensions::new(),
        });
        let bytes = accept.encode();
        assert_eq!(bytes.len(), 98);
        assert_eq!(
            &bytes[..10],
            [0x01, 0x00, 0x5f, 0x01, 0x00, 0x5c, 0x00, 0x01, 0x00, 0x58]
        );
        assert_eq!(Record::decode(&bytes), Ok(accept));
    }

    #[test]
    fn records_round_trip_and_padding_is_zeros() {
        for record in [
            Record::Data(vec![9; MAX_DATA]),
            Record::Ping([3; 8]),
            Record::Pong([3; 8]),
            Record::Rekey,
            Record::Close(Close::new(CloseCode::Busy, "too many")),
            Record::Padding,
            Record::Ignored(0x90),
        ] {
            assert_eq!(Record::decode(&record.encode()), Ok(record.clone()));
        }
        let padded = Record::Ping([1; 8]).encode_padded(5);
        assert_eq!(Record::decode(&padded), Ok(Record::Ping([1; 8])));
        let mut dirty = padded;
        *dirty.last_mut().unwrap() = 1;
        assert_eq!(Record::decode(&dirty), Err(RecordError::Padding));
    }

    #[test]
    fn unknown_types_are_refused_or_ignored_by_their_range() {
        assert_eq!(
            Record::decode(&[0x07, 0, 0]),
            Err(RecordError::UnknownType(7))
        );
        assert_eq!(
            Record::decode(&[0x00, 0, 0]),
            Err(RecordError::UnknownType(0))
        );
        assert_eq!(Record::decode(&[0xfe, 0, 1, 9]), Ok(Record::Ignored(0xfe)));
        assert_eq!(Record::decode(&[0x02, 0, 0]), Err(RecordError::Body(2)));
        assert_eq!(
            Record::decode(&[0x06, 0, 2, 0, 99]),
            Ok(Record::Close(Close {
                code: CloseCode::Protocol,
                reason: String::new()
            })),
            "an unknown close code reads as protocol"
        );
        assert_eq!(
            Close::new(CloseCode::Normal, &"é".repeat(70)).reason.len(),
            122
        );
    }
}
