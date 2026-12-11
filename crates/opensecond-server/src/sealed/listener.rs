//! The listener axum serves sealed sessions' inner streams from.

use std::io;

use axum::extract::connect_info::Connected;
use axum::serve::{IncomingStream, Listener};
use tokio::sync::mpsc;
use tokio_util::compat::Compat;

use super::peer::SealedPeer;

/// An inner stream of a sealed session, and the session's peer.
pub(crate) type InnerStream = (Compat<yamux::Stream>, SealedPeer);

/// The inner streams of every open sealed session, one HTTP/1.1 exchange each, as axum's
/// listener: `Sealed<Uplink>` in ADR 0008's terms. Its peer is the session's [`SealedPeer`].
#[derive(Debug)]
pub struct SealedListener {
    streams: mpsc::Receiver<InnerStream>,
}

impl SealedListener {
    pub(crate) fn new(streams: mpsc::Receiver<InnerStream>) -> Self {
        Self { streams }
    }
}

impl Listener for SealedListener {
    type Io = Compat<yamux::Stream>;
    type Addr = SealedPeer;

    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        match self.streams.recv().await {
            Some(stream) => stream,
            // No session can open any more: nothing will ever be accepted.
            None => std::future::pending().await,
        }
    }

    fn local_addr(&self) -> io::Result<Self::Addr> {
        Err(io::Error::other("a sealed listener has no local address"))
    }
}

impl Connected<IncomingStream<'_, SealedListener>> for SealedPeer {
    fn connect_info(stream: IncomingStream<'_, SealedListener>) -> Self {
        stream.remote_addr().clone()
    }
}
