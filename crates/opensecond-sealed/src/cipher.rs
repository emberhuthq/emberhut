//! A session's two cipher states after the handshake: sealing records into frames and opening
//! frames into records, with rekeying (`docs/sealed.md`, "Records", `rekey`).

use std::time::Duration;

use opensecond_identity::UnixMillis;
use snow::TransportState;

use crate::frame::push_frame;
use crate::record::{MAX_PLAINTEXT, Record, RecordError};

/// A side rekeys after this many records sent since the handshake or its last rekey.
pub const REKEY_RECORDS: u64 = 65_536;
/// And at least once in each hour in which it has sent a record.
pub const REKEY_EVERY: Duration = Duration::from_hours(1);

/// The tag Noise appends to each transport message.
const TAG: usize = 16;

/// A frame that couldn't be opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub(crate) enum OpenError {
    /// It doesn't decrypt: nothing more can be trusted, so the byte stream ends with no record.
    #[error("a record that doesn't decrypt")]
    Decrypt,
    /// It decrypts, but breaks a record rule: the reader sends `close` with `protocol`.
    #[error(transparent)]
    Record(#[from] RecordError),
}

/// The sending counter is about to run out: the session must close with `lifetime`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("the session's sending counter ran out")]
pub(crate) struct Exhausted;

/// Both cipher states of a session.
pub(crate) struct Cipher {
    state: TransportState,
    sent_since_rekey: u64,
    rekeyed_at: UnixMillis,
    scratch: Vec<u8>,
}

impl std::fmt::Debug for Cipher {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Cipher")
            .field("sent_since_rekey", &self.sent_since_rekey)
            .finish_non_exhaustive()
    }
}

impl Cipher {
    pub(crate) fn new(state: TransportState, now: UnixMillis) -> Self {
        Self {
            state,
            sent_since_rekey: 0,
            rekeyed_at: now,
            scratch: vec![0; MAX_PLAINTEXT + TAG],
        }
    }

    /// Seals `record` and appends its frame to `out`, rekeying after the 65,536th record.
    pub(crate) fn seal(&mut self, record: &Record, out: &mut Vec<u8>) -> Result<(), Exhausted> {
        self.seal_plaintext(&record.encode(), out)?;
        if matches!(record, Record::Rekey) {
            self.state.rekey_outgoing();
            self.sent_since_rekey = 0;
        } else {
            self.sent_since_rekey += 1;
            if self.sent_since_rekey >= REKEY_RECORDS {
                self.rekey(out)?;
            }
        }
        Ok(())
    }

    /// Seals a plaintext as it is (padding included), for records the vectors pin.
    pub(crate) fn seal_plaintext(
        &mut self,
        plaintext: &[u8],
        out: &mut Vec<u8>,
    ) -> Result<(), Exhausted> {
        // Two counters short of the end: one for this record, one for the `close` that must
        // still go out.
        if self.state.sending_nonce() >= u64::MAX - 2 {
            return Err(Exhausted);
        }
        let length = self
            .state
            .write_message(plaintext, &mut self.scratch)
            .map_err(|_| Exhausted)?;
        push_frame(&self.scratch[..length], out);
        Ok(())
    }

    /// Sends `rekey`, and rekeys the sending cipher state right after it.
    pub(crate) fn rekey(&mut self, out: &mut Vec<u8>) -> Result<(), Exhausted> {
        self.seal_plaintext(&Record::Rekey.encode(), out)?;
        self.state.rekey_outgoing();
        self.sent_since_rekey = 0;
        Ok(())
    }

    /// Rekeys when an hour has passed since the last rekey and a record was sent since.
    pub(crate) fn tick(&mut self, now: UnixMillis, out: &mut Vec<u8>) -> Result<(), Exhausted> {
        let due = now.get().saturating_sub(self.rekeyed_at.get())
            >= u64::try_from(REKEY_EVERY.as_millis()).unwrap_or(u64::MAX);
        if due && self.sent_since_rekey > 0 {
            self.rekey(out)?;
            self.rekeyed_at = now;
        } else if due {
            self.rekeyed_at = now;
        }
        Ok(())
    }

    /// Opens one frame's body into a record, rekeying the receiving state after a `rekey`.
    pub(crate) fn open(&mut self, frame: &[u8]) -> Result<Record, OpenError> {
        let length = self
            .state
            .read_message(frame, &mut self.scratch)
            .map_err(|_| OpenError::Decrypt)?;
        let record = Record::decode(&self.scratch[..length])?;
        if matches!(record, Record::Rekey) {
            self.state.rekey_incoming();
        }
        Ok(record)
    }
}
