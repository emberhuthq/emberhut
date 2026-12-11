//! The byte streams the gateway copies between.
//!
//! - [`WsIo`] is a machine's uplink as yamux sees it: an ordered byte stream over its binary
//!   messages, cut into messages of at most 16 KiB when written. Text messages on it are the
//!   machine's control messages, handed to its task as they arrive, and control messages the
//!   task sends are written between yamux's bytes.
//! - [`SharedStream`] is one yamux stream, read and written from the two halves of a device
//!   connection's copy at once, and still asked whether the machine reset it.

use std::io;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::task::{Context, Poll, ready};

use bytes::{Bytes, BytesMut};
use futures_util::io::{AsyncRead, AsyncWrite};
use futures_util::{Sink, Stream};
use tokio::sync::mpsc;
use tokio::time::Instant;
use tokio_tungstenite::WebSocketStream;
use tokio_tungstenite::tungstenite::{self, Message};

use serde::de::DeserializeOwned;

use super::MAX_WRITE;

/// When a connection last carried a frame, as milliseconds since a fixed instant.
#[derive(Debug)]
pub(crate) struct LastFrame {
    origin: Instant,
    millis: AtomicU64,
}

impl LastFrame {
    pub(crate) fn new() -> Self {
        Self {
            origin: Instant::now(),
            millis: AtomicU64::new(0),
        }
    }

    pub(crate) fn touch(&self) {
        let millis = u64::try_from(self.origin.elapsed().as_millis()).unwrap_or(u64::MAX);
        self.millis.store(millis, Ordering::Relaxed);
    }

    pub(crate) fn since(&self) -> std::time::Duration {
        let then = std::time::Duration::from_millis(self.millis.load(Ordering::Relaxed));
        self.origin.elapsed().saturating_sub(then)
    }
}

/// Why the uplink's byte stream failed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum UplinkFault {
    /// A message over 64 KiB (1009).
    TooLarge,
    /// The peer sent more control messages than its task could take.
    Flooded,
    /// The peer closed, with this code (not a fault: kept for whoever asks how it ended).
    Closed(u16),
}

/// An uplink, as yamux's byte stream; `M` is the control messages read from it (the
/// machine's, on the relay; the relay's, on a simulated machine).
pub(crate) struct WsIo<S, M> {
    ws: WebSocketStream<S>,
    /// What is left of the binary message being read.
    reading: Bytes,
    /// Bytes yamux wrote that aren't sent yet, at most [`MAX_WRITE`].
    writing: BytesMut,
    /// The machine's control messages, to its task.
    control: mpsc::Sender<M>,
    /// Control messages and closes from the task, to the machine.
    out: mpsc::Receiver<Message>,
    /// One of them, taken but not yet written.
    pending: Option<Message>,
    last_frame: Arc<LastFrame>,
    fault: Arc<Mutex<Option<UplinkFault>>>,
}

impl<S, M> std::fmt::Debug for WsIo<S, M> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WsIo").finish_non_exhaustive()
    }
}

impl<S, M> WsIo<S, M>
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
{
    pub(crate) fn new(
        ws: WebSocketStream<S>,
        control: mpsc::Sender<M>,
        out: mpsc::Receiver<Message>,
        last_frame: Arc<LastFrame>,
        fault: Arc<Mutex<Option<UplinkFault>>>,
    ) -> Self {
        Self {
            ws,
            reading: Bytes::new(),
            writing: BytesMut::with_capacity(0),
            control,
            out,
            pending: None,
            last_frame,
            fault,
        }
    }

    fn fail(&self, fault: UplinkFault) -> io::Error {
        *self.fault.lock().unwrap_or_else(PoisonError::into_inner) = Some(fault);
        io::Error::other(match fault {
            UplinkFault::TooLarge => "a message over 64 KiB",
            UplinkFault::Flooded => "too many control messages",
            UplinkFault::Closed(_) => "closed",
        })
    }

    /// Writes the task's control messages, as far as the socket takes them now.
    fn poll_out(&mut self, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        loop {
            if self.pending.is_none() {
                match self.out.poll_recv(cx) {
                    Poll::Ready(Some(message)) => self.pending = Some(message),
                    Poll::Ready(None) | Poll::Pending => return Poll::Ready(Ok(())),
                }
            }
            ready!(Pin::new(&mut self.ws).poll_ready(cx)).map_err(ws_error)?;
            if let Some(message) = self.pending.take() {
                Pin::new(&mut self.ws)
                    .start_send(message)
                    .map_err(ws_error)?;
            }
            ready!(Pin::new(&mut self.ws).poll_flush(cx)).map_err(ws_error)?;
        }
    }

    /// Sends the bytes yamux wrote as one binary message.
    fn poll_send_writing(&mut self, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        if self.writing.is_empty() {
            return Poll::Ready(Ok(()));
        }
        ready!(Pin::new(&mut self.ws).poll_ready(cx)).map_err(ws_error)?;
        let message = Message::Binary(self.writing.split().freeze());
        Pin::new(&mut self.ws)
            .start_send(message)
            .map_err(ws_error)?;
        Poll::Ready(Ok(()))
    }
}

fn ws_error(error: tungstenite::Error) -> io::Error {
    match error {
        tungstenite::Error::Io(error) => error,
        other => io::Error::other(other),
    }
}

impl<S, M> AsyncRead for WsIo<S, M>
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
    M: DeserializeOwned,
{
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut [u8],
    ) -> Poll<io::Result<usize>> {
        let this = self.get_mut();
        // yamux polls reads all the time, so control messages go out from here too.
        if let Poll::Ready(Err(error)) = this.poll_out(cx) {
            return Poll::Ready(Err(error));
        }
        loop {
            if !this.reading.is_empty() {
                let n = buf.len().min(this.reading.len());
                buf[..n].copy_from_slice(&this.reading.split_to(n));
                return Poll::Ready(Ok(n));
            }
            match ready!(Pin::new(&mut this.ws).poll_next(cx)) {
                None | Some(Ok(Message::Close(None))) => return Poll::Ready(Ok(0)),
                Some(Ok(Message::Close(Some(frame)))) => {
                    *this.fault.lock().unwrap_or_else(PoisonError::into_inner) =
                        Some(UplinkFault::Closed(u16::from(frame.code)));
                    return Poll::Ready(Ok(0));
                }
                Some(Ok(Message::Binary(bytes))) => {
                    this.last_frame.touch();
                    this.reading = bytes;
                }
                Some(Ok(Message::Text(text))) => {
                    this.last_frame.touch();
                    match serde_json::from_str::<M>(text.as_str()) {
                        Ok(message) => {
                            if this.control.try_send(message).is_err() {
                                return Poll::Ready(Err(this.fail(UplinkFault::Flooded)));
                            }
                            // The task acts on it before it reads on: a mark takes effect
                            // before the bytes the machine sent after it.
                            cx.waker().wake_by_ref();
                            return Poll::Pending;
                        }
                        Err(error) => {
                            tracing::debug!(%error, "ignored a control message that doesn't read");
                        }
                    }
                }
                Some(Ok(Message::Ping(_) | Message::Pong(_) | Message::Frame(_))) => {
                    this.last_frame.touch();
                }
                Some(Err(tungstenite::Error::Capacity(_))) => {
                    return Poll::Ready(Err(this.fail(UplinkFault::TooLarge)));
                }
                Some(Err(error)) => return Poll::Ready(Err(ws_error(error))),
            }
        }
    }
}

impl<S, M> AsyncWrite for WsIo<S, M>
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
    M: DeserializeOwned,
{
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        let this = self.get_mut();
        if this.writing.len() >= MAX_WRITE {
            ready!(this.poll_send_writing(cx))?;
        }
        if this.writing.capacity() == 0 {
            this.writing.reserve(MAX_WRITE);
        }
        let n = buf.len().min(MAX_WRITE - this.writing.len());
        this.writing.extend_from_slice(&buf[..n]);
        Poll::Ready(Ok(n))
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        let this = self.get_mut();
        // Control messages first: a mark queued before bytes goes out before them.
        ready!(this.poll_out(cx))?;
        ready!(this.poll_send_writing(cx))?;
        let flushed = ready!(Pin::new(&mut this.ws).poll_flush(cx)).map_err(ws_error);
        // An idle uplink keeps no write buffer.
        if this.writing.is_empty() && this.writing.capacity() > 0 {
            this.writing = BytesMut::new();
        }
        Poll::Ready(flushed)
    }

    fn poll_close(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        let this = self.get_mut();
        ready!(this.poll_send_writing(cx))?;
        ready!(this.poll_out(cx))?;
        Pin::new(&mut this.ws).poll_flush(cx).map_err(ws_error)
    }
}

/// One yamux stream, shared by the two halves of a device connection's copy.
#[derive(Clone, Debug)]
pub(crate) struct SharedStream(Arc<Mutex<yamux::Stream>>);

impl SharedStream {
    pub(crate) fn new(stream: yamux::Stream) -> Self {
        Self(Arc::new(Mutex::new(stream)))
    }

    fn with<T>(&self, f: impl FnOnce(&mut yamux::Stream) -> T) -> T {
        f(&mut self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }

    /// The stream's yamux id.
    pub(crate) fn id(&self) -> u32 {
        self.with(|stream| stream.id().val())
    }

    /// Whether the machine reset the stream rather than ending it, once a read saw its end
    /// and before the relay closed its own side: an end leaves the relay's side open.
    pub(crate) fn was_reset(&self) -> bool {
        self.with(|stream| stream.is_closed())
    }
}

impl AsyncRead for SharedStream {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut [u8],
    ) -> Poll<io::Result<usize>> {
        self.with(|stream| Pin::new(stream).poll_read(cx, buf))
    }
}

impl AsyncWrite for SharedStream {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<io::Result<usize>> {
        self.with(|stream| Pin::new(stream).poll_write(cx, buf))
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        self.with(|stream| Pin::new(stream).poll_flush(cx))
    }

    fn poll_close(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        self.with(|stream| Pin::new(stream).poll_close(cx))
    }
}
