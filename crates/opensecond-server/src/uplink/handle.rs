//! What the rest of the server sends on the uplink: a stream's `mark`, and `retire`.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use opensecond_api::relay::{Control, Mark, MarkKind, Retire};
use opensecond_identity::TicketId;
use tokio::sync::{mpsc, oneshot};

/// A text message for one uplink connection, and who waits for it to be written.
#[derive(Debug)]
pub(crate) struct Outgoing {
    pub(crate) text: String,
    pub(crate) written: Option<oneshot::Sender<()>>,
}

/// One uplink connection's control messages.
#[derive(Clone, Debug)]
pub(crate) struct UplinkHandle {
    tx: mpsc::UnboundedSender<Outgoing>,
}

impl UplinkHandle {
    pub(crate) fn new(tx: mpsc::UnboundedSender<Outgoing>) -> Self {
        Self { tx }
    }

    fn send(&self, control: &Control, written: Option<oneshot::Sender<()>>) -> bool {
        let Ok(text) = serde_json::to_string(control) else {
            return false;
        };
        self.tx.send(Outgoing { text, written }).is_ok()
    }

    /// Marks the device connection on `stream`, and waits until the mark is written, so the
    /// relay has it before the bytes that follow it.
    pub(crate) async fn mark(&self, stream: u32, kind: MarkKind) {
        let (written, done) = oneshot::channel();
        if self.send(&Control::Mark(Mark { stream, kind }), Some(written)) {
            // A connection that went away meanwhile has nothing left to mark.
            done.await.unwrap_or(());
        }
    }

    /// Retires `tickets`; false when this connection is gone.
    fn retire(&self, tickets: Vec<TicketId>) -> bool {
        self.send(&Control::Retire(Retire { tickets }), None)
    }
}

/// Retires tickets on whichever uplink connection is current, holding them while there is
/// none.
#[derive(Clone, Debug, Default)]
pub(crate) struct Retirer {
    inner: Arc<Mutex<RetirerInner>>,
}

#[derive(Debug, Default)]
struct RetirerInner {
    current: Option<UplinkHandle>,
    waiting: Vec<TicketId>,
}

impl Retirer {
    fn lock(&self) -> MutexGuard<'_, RetirerInner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Retires `tickets` now, or once a connection is up.
    pub(crate) fn retire(&self, tickets: impl IntoIterator<Item = TicketId>) {
        let mut inner = self.lock();
        inner.waiting.extend(tickets);
        inner.flush();
    }

    /// `handle` is the connection to use from now on.
    pub(crate) fn connected(&self, handle: UplinkHandle) {
        let mut inner = self.lock();
        inner.current = Some(handle);
        inner.flush();
    }
}

impl RetirerInner {
    fn flush(&mut self) {
        if self.waiting.is_empty() {
            return;
        }
        let Some(current) = &self.current else {
            return;
        };
        if current.retire(std::mem::take(&mut self.waiting)) {
            return;
        }
        self.current = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn tickets_wait_for_a_connection_and_marks_for_their_write() {
        let retirer = Retirer::default();
        retirer.retire([TicketId::from_bytes([1; 16])]);
        let (tx, mut rx) = mpsc::unbounded_channel();
        retirer.connected(UplinkHandle::new(tx.clone()));
        let sent = rx.recv().await.unwrap();
        assert_eq!(
            sent.text,
            r#"{"type":"retire","tickets":["AQEBAQEBAQEBAQEBAQEBAQ"]}"#
        );
        let handle = UplinkHandle::new(tx);
        let marking = tokio::spawn(async move { handle.mark(3, MarkKind::Device).await });
        let mark = rx.recv().await.unwrap();
        assert_eq!(mark.text, r#"{"type":"mark","stream":3,"kind":"device"}"#);
        mark.written.unwrap().send(()).unwrap();
        marking.await.unwrap();
    }
}
