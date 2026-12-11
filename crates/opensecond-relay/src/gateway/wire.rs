//! The messages of relay.md, version 1, as the gateway uses them: the contract's types
//! (`opensecond_api::relay`, `opensecond_identity`), and the closes the gateway sends, with the keys
//! their reasons carry.

use opensecond_api::relay::{CloseCode, DeviceCloseCode};
use opensecond_identity::UnixMillis;

pub use opensecond_api::relay::{Mark, MarkKind, Retire, SEALED_PATH, Ticket, UPLINK_PATH};
pub use opensecond_identity::TicketId;

/// How the relay closes a device connection (relay.md, "The relay's own answers").
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[non_exhaustive]
pub enum DeviceClose {
    /// 1000: the machine ended the stream.
    Ended,
    /// 1009: a message over 64 KiB.
    TooLarge,
    /// 4001 `moving`: a planned handover's window ended.
    Moving,
    /// 4400 `bad-request`: a text message after the first, or a malformed one.
    BadRequest,
    /// 4410 `timeout`: no first message, no mark, or a pairing past its life.
    Timeout,
    /// 4411 `idle`: 5 minutes without a byte of the session.
    Idle,
    /// 4413 `too-large`: more than 16 KiB either way before the mark.
    Unmarked,
    /// 4429 `limit`, with `retry=` seconds.
    Limit(u32),
    /// 4499 `reset`: the machine reset the stream.
    Reset,
    /// 4503 `offline`: no uplink for that id, or the uplink went away.
    Offline,
    /// 4507 `full`: the box's buffers stayed full for 5 s.
    Full,
}

impl DeviceClose {
    /// The contract's code for it.
    #[must_use]
    pub const fn contract(self) -> DeviceCloseCode {
        match self {
            Self::Ended => DeviceCloseCode::Normal,
            Self::TooLarge => DeviceCloseCode::TooLarge,
            Self::Moving => DeviceCloseCode::Moving,
            Self::BadRequest => DeviceCloseCode::BadRequest,
            Self::Timeout => DeviceCloseCode::Timeout,
            Self::Idle => DeviceCloseCode::Idle,
            Self::Unmarked => DeviceCloseCode::TooLargeBeforeMark,
            Self::Limit(_) => DeviceCloseCode::Limit,
            Self::Reset => DeviceCloseCode::Reset,
            Self::Offline => DeviceCloseCode::Offline,
            Self::Full => DeviceCloseCode::Full,
        }
    }

    /// The WebSocket close code.
    #[must_use]
    pub fn code(self) -> u16 {
        self.contract().into()
    }

    /// The close reason, `reason=<word>` and its keys; empty for 1000 and 1009.
    #[must_use]
    pub fn reason(self) -> String {
        match (self, self.contract().reason()) {
            (Self::Limit(retry), Some(word)) => format!("reason={word};retry={retry}"),
            (_, Some(word)) => format!("reason={word}"),
            (_, None) => String::new(),
        }
    }

    /// The metric label for it: its code.
    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::Ended => "1000",
            Self::TooLarge => "1009",
            Self::Moving => "4001",
            Self::BadRequest => "4400",
            Self::Timeout => "4410",
            Self::Idle => "4411",
            Self::Unmarked => "4413",
            Self::Limit(_) => "4429",
            Self::Reset => "4499",
            Self::Offline => "4503",
            Self::Full => "4507",
        }
    }
}

/// How the relay closes a machine's uplink: the code, and its reason.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct UplinkClose {
    pub(crate) code: u16,
    pub(crate) reason: String,
}

impl UplinkClose {
    /// `code` with `reason=<word>`.
    pub(crate) fn new(code: CloseCode, word: &str) -> Self {
        Self {
            code: code.into(),
            reason: format!("reason={word}"),
        }
    }

    /// 4408, with the relay's clock.
    pub(crate) fn clock(now: UnixMillis) -> Self {
        Self {
            code: CloseCode::ClockSkew.into(),
            reason: format!("reason=clock;time={now}"),
        }
    }

    /// 4429, with how long to wait.
    pub(crate) fn too_many(retry: u32) -> Self {
        Self {
            code: CloseCode::TooMany.into(),
            reason: format!("reason=limit;retry={retry}"),
        }
    }

    /// 1009, with no reason.
    pub(crate) fn too_large() -> Self {
        Self {
            code: CloseCode::TooLarge.into(),
            reason: String::new(),
        }
    }

    /// 4001 `moving`: a planned handover's window ended.
    pub(crate) fn moving() -> Self {
        Self::new(CloseCode::Moving, "moving")
    }

    /// The metric label: the code.
    pub(crate) fn label(&self) -> &'static str {
        match self.code {
            4400 => "4400",
            4401 => "4401",
            4403 => "4403",
            4408 => "4408",
            4409 => "4409",
            4410 => "4410",
            4429 => "4429",
            4502 => "4502",
            1009 => "1009",
            4001 => "drain",
            _ => "1000",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closes_carry_the_contracts_codes_and_words() {
        assert_eq!(DeviceClose::Limit(3).reason(), "reason=limit;retry=3");
        assert_eq!(DeviceClose::Offline.code(), 4503);
        assert_eq!(DeviceClose::Unmarked.reason(), "reason=too-large");
        assert_eq!(DeviceClose::Ended.reason(), "");
        for close in [DeviceClose::Moving, DeviceClose::Timeout, DeviceClose::Full] {
            assert_eq!(
                DeviceCloseCode::try_from(close.code()),
                Ok(close.contract())
            );
        }
        assert_eq!(UplinkClose::moving().code, 4001);
    }
}
