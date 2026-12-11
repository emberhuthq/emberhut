//! The open sealed sessions, by device row: their limits (`docs/sealed.md`, "Sessions on the
//! machine"), and closing a row's sessions when it is signed out.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

use opensecond_core::DeviceId;
use opensecond_sealed::CloseCode;
use tokio::sync::mpsc;

/// The most sessions one device row has open at once.
pub(crate) const PER_ROW: usize = 4;
/// The most sessions the machine has open at once.
pub(crate) const IN_ALL: usize = 256;
/// The most pairing sessions open at once, machine-wide.
pub(crate) const PAIRING: usize = 4;

/// What a session's task is told from outside it.
#[derive(Debug)]
pub(crate) enum Control {
    /// Close the session with this code (`signed-out`, `pairing-over`, ...).
    Close(CloseCode),
    /// The pairing session paired: it is now this row's device session.
    Paired(DeviceId),
}

/// An open session's entry.
#[derive(Debug)]
struct Entry {
    /// Its row, or `None` for a pairing session.
    row: Option<DeviceId>,
    control: mpsc::UnboundedSender<Control>,
}

/// The open sessions.
#[derive(Debug, Default)]
pub(crate) struct Registry {
    inner: Mutex<Inner>,
}

#[derive(Debug, Default)]
struct Inner {
    next: u64,
    sessions: HashMap<u64, Entry>,
}

/// A session's place in the registry, given when it is admitted.
pub(crate) type SessionId = u64;

impl Registry {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Admits a device session for `row`, unless the row has 4 open or the machine 256.
    pub(crate) fn admit_device(
        &self,
        row: DeviceId,
        control: mpsc::UnboundedSender<Control>,
    ) -> Option<SessionId> {
        let mut inner = self.lock();
        let of_row = inner
            .sessions
            .values()
            .filter(|entry| entry.row == Some(row))
            .count();
        if of_row >= PER_ROW || inner.sessions.len() >= IN_ALL {
            return None;
        }
        Some(inner.insert(Some(row), control))
    }

    /// Admits a pairing session, unless 4 are open or the machine has 256.
    pub(crate) fn admit_pairing(
        &self,
        control: mpsc::UnboundedSender<Control>,
    ) -> Option<SessionId> {
        let mut inner = self.lock();
        let pairing = inner
            .sessions
            .values()
            .filter(|entry| entry.row.is_none())
            .count();
        if pairing >= PAIRING || inner.sessions.len() >= IN_ALL {
            return None;
        }
        Some(inner.insert(None, control))
    }

    /// A pairing session that paired is `row`'s from now on.
    pub(crate) fn promote(&self, session: SessionId, row: DeviceId) {
        if let Some(entry) = self.lock().sessions.get_mut(&session) {
            entry.row = Some(row);
        }
    }

    /// The session ended.
    pub(crate) fn remove(&self, session: SessionId) {
        self.lock().sessions.remove(&session);
    }

    /// Closes every session of `row` with `code`, at once.
    pub(crate) fn close_row(&self, row: DeviceId, code: CloseCode) {
        for entry in self.lock().sessions.values() {
            if entry.row == Some(row) {
                // A session that just ended has dropped its receiver; nothing is left to close.
                entry.control.send(Control::Close(code)).unwrap_or(());
            }
        }
    }

    /// How many sessions are open.
    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.lock().sessions.len()
    }
}

impl Inner {
    fn insert(
        &mut self,
        row: Option<DeviceId>,
        control: mpsc::UnboundedSender<Control>,
    ) -> SessionId {
        self.next += 1;
        self.sessions.insert(self.next, Entry { row, control });
        self.next
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rows_pairing_and_the_machine_have_their_limits() {
        let registry = Registry::default();
        let row = DeviceId::new(1);
        let (tx, mut rx) = mpsc::unbounded_channel();
        let admitted: Vec<_> = (0..PER_ROW)
            .map(|_| registry.admit_device(row, tx.clone()).unwrap())
            .collect();
        assert!(
            registry.admit_device(row, tx.clone()).is_none(),
            "a fifth for one row"
        );
        assert!(
            registry
                .admit_device(DeviceId::new(2), tx.clone())
                .is_some()
        );
        for _ in 0..PAIRING {
            registry.admit_pairing(tx.clone()).unwrap();
        }
        assert!(
            registry.admit_pairing(tx.clone()).is_none(),
            "a fifth pairing session"
        );
        registry.remove(admitted[0]);
        assert!(registry.admit_device(row, tx.clone()).is_some());
        registry.close_row(row, CloseCode::SignedOut);
        let mut closed = 0;
        while let Ok(Control::Close(CloseCode::SignedOut)) = rx.try_recv() {
            closed += 1;
        }
        assert_eq!(closed, PER_ROW);
        assert_eq!(registry.len(), PER_ROW + 1 + PAIRING);
    }
}
