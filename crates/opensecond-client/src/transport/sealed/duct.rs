//! The bytes of one inner stream between a caller's thread and the session's I/O thread: the
//! request going out through a bounded buffer (so a slow machine pushes back on the caller),
//! and the answer coming in through another (so a slow reader leaves the machine's bytes in
//! the stream's window).

use std::collections::VecDeque;
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Instant;

use super::super::{TransportError, TransportErrorKind};
use super::error::SealedError;
use super::io::IoWake;
use std::sync::Arc;

/// The most request bytes waiting for the I/O thread.
const OUTGOING: usize = 64 * 1024;
/// The most answer bytes waiting for the caller.
pub(super) const INCOMING: usize = 256 * 1024;

/// One inner stream's two buffers, shared by the caller and the I/O thread.
#[derive(Debug)]
pub(super) struct Duct {
    state: Mutex<DuctState>,
    changed: Condvar,
    wake: Arc<IoWake>,
}

#[derive(Debug, Default)]
struct DuctState {
    outgoing: VecDeque<u8>,
    incoming: VecDeque<u8>,
    /// The machine ended its side: the answer is whole.
    ended: bool,
    /// Why the stream failed, and how far its request got.
    failure: Option<(SealedError, TransportErrorKind)>,
    /// The caller is done with the stream: the I/O thread drops it.
    abandoned: bool,
    /// Bytes of the request went into the session (they may have reached the machine).
    written: bool,
}

/// A wait that ran out, or a stream that failed.
#[derive(Debug)]
pub(super) enum DuctError {
    /// The deadline passed.
    TimedOut,
    /// The stream failed.
    Failed(SealedError, TransportErrorKind),
}

impl Duct {
    pub(super) fn new(wake: Arc<IoWake>) -> Self {
        Self {
            state: Mutex::new(DuctState::default()),
            changed: Condvar::new(),
            wake,
        }
    }

    fn lock(&self) -> MutexGuard<'_, DuctState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Waits for a change, until `deadline`; whether it came in time.
    fn wait<'a>(
        &self,
        state: MutexGuard<'a, DuctState>,
        deadline: Option<Instant>,
    ) -> (MutexGuard<'a, DuctState>, bool) {
        match deadline {
            None => (
                self.changed
                    .wait(state)
                    .unwrap_or_else(PoisonError::into_inner),
                true,
            ),
            Some(deadline) => {
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return (state, false);
                }
                let (state, _) = self
                    .changed
                    .wait_timeout(state, left)
                    .unwrap_or_else(PoisonError::into_inner);
                (state, true)
            }
        }
    }

    // The caller's side.

    /// Hands all of `bytes` to the I/O thread, waiting while its buffer is full, each wait
    /// until the deadline `deadline` gives.
    pub(super) fn write_all(
        &self,
        mut bytes: &[u8],
        deadline: impl Fn() -> Option<Instant>,
    ) -> Result<(), DuctError> {
        while !bytes.is_empty() {
            let mut state = self.lock();
            let until = deadline();
            loop {
                if let Some((error, kind)) = &state.failure {
                    return Err(DuctError::Failed(error.clone(), *kind));
                }
                if state.ended || state.abandoned {
                    // The machine answered and ended its side before taking the whole request,
                    // or the caller is done with the stream.
                    return Err(DuctError::Failed(
                        SealedError::Cut,
                        TransportErrorKind::Sent,
                    ));
                }
                if state.outgoing.len() < OUTGOING {
                    break;
                }
                let (next, in_time) = self.wait(state, until);
                state = next;
                if !in_time {
                    return Err(DuctError::TimedOut);
                }
            }
            let room = OUTGOING - state.outgoing.len();
            let (now, rest) = bytes.split_at(room.min(bytes.len()));
            state.outgoing.extend(now);
            bytes = rest;
            drop(state);
            self.wake.wake_io();
        }
        Ok(())
    }

    /// Reads answer bytes into `buffer`, waiting until `deadline`: 0 at the answer's end, or
    /// once the caller is done with the stream.
    pub(super) fn read(
        &self,
        buffer: &mut [u8],
        deadline: Option<Instant>,
    ) -> Result<usize, DuctError> {
        let mut state = self.lock();
        loop {
            if !state.incoming.is_empty() {
                let was_full = state.incoming.len() >= INCOMING;
                let length = buffer.len().min(state.incoming.len());
                for (slot, byte) in buffer.iter_mut().zip(state.incoming.drain(..length)) {
                    *slot = byte;
                }
                drop(state);
                if was_full {
                    self.wake.wake_io();
                }
                return Ok(length);
            }
            if let Some((error, kind)) = &state.failure {
                return Err(DuctError::Failed(error.clone(), *kind));
            }
            if state.ended || state.abandoned {
                return Ok(0);
            }
            let (next, in_time) = self.wait(state, deadline);
            state = next;
            if !in_time {
                return Err(DuctError::TimedOut);
            }
        }
    }

    /// Whether any of the request went into the session.
    pub(super) fn written(&self) -> bool {
        self.lock().written
    }

    /// The caller is done with the stream (its answer was read or dropped, or it gave up).
    pub(super) fn abandon(&self) {
        self.lock().abandoned = true;
        self.changed.notify_all();
        self.wake.wake_io();
    }

    // The I/O thread's side.

    /// Whether the caller is done with the stream.
    pub(super) fn is_abandoned(&self) -> bool {
        self.lock().abandoned
    }

    /// Takes up to `max` request bytes.
    pub(super) fn take_outgoing(&self, max: usize) -> Vec<u8> {
        let mut state = self.lock();
        let length = max.min(state.outgoing.len());
        let bytes: Vec<u8> = state.outgoing.drain(..length).collect();
        drop(state);
        if !bytes.is_empty() {
            self.changed.notify_all();
        }
        bytes
    }

    /// Notes that request bytes went into the session.
    pub(super) fn mark_written(&self) {
        self.lock().written = true;
    }

    /// How many answer bytes the caller's buffer takes now.
    pub(super) fn room(&self) -> usize {
        INCOMING.saturating_sub(self.lock().incoming.len())
    }

    /// Hands answer bytes to the caller.
    pub(super) fn push_incoming(&self, bytes: &[u8]) {
        self.lock().incoming.extend(bytes);
        self.changed.notify_all();
    }

    /// The machine ended its side.
    pub(super) fn end(&self) {
        self.lock().ended = true;
        self.changed.notify_all();
    }

    /// The stream failed; how far its request got decides the kind.
    pub(super) fn fail(&self, error: SealedError, kind: TransportErrorKind) {
        let mut state = self.lock();
        if state.failure.is_none() && !state.ended {
            state.failure = Some((error, kind));
        }
        drop(state);
        self.changed.notify_all();
    }
}

impl DuctError {
    /// The transport's error for it; `waited` names the wait, and `written` says whether any
    /// of the request may have gone out.
    pub(super) fn into_transport(self, waited: &str, written: bool) -> TransportError {
        match self {
            Self::TimedOut => {
                let kind = if written {
                    TransportErrorKind::Sent
                } else {
                    TransportErrorKind::NotSent
                };
                TransportError::timeout(std::io::Error::new(
                    std::io::ErrorKind::TimedOut,
                    format!("no {waited} through the sealed session in time"),
                ))
                .with_kind(kind)
            }
            Self::Failed(error, kind) => error.into_transport(kind),
        }
    }
}
