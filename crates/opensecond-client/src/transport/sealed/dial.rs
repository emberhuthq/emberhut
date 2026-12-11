//! What a sealed session runs on: a dialler of byte streams towards a machine (ADR 0008,
//! section 4).

use std::fmt;
use std::io;
use std::time::{Duration, Instant};

use opensecond_api::relay::{SEALED_PATH, Ticket};
use opensecond_identity::{Host, MachineId};

use super::super::TransportError;
use super::error::RelayClose;

/// Opens an ordered, reliable byte stream towards a machine, below HTTP.
///
/// A sealed session's I/O thread dials, registers the stream with its `mio::Poll`, and from
/// then on reads it until `WouldBlock` whenever it wakes, and writes it as far as it takes.
/// The provided methods are what a route says besides the session's bytes (a relay's ticket,
/// its `drain` notices and close codes); a route without them keeps the defaults.
pub trait Dial: Send + Sync + fmt::Debug {
    /// The stream it opens: non-blocking, readable until `WouldBlock`, and registrable with
    /// mio by its socket. A read of 0 bytes is the end of the stream.
    type Stream: io::Read + io::Write + mio::event::Source + Send + 'static;

    /// Opens a stream to the machine, or fails by `deadline`.
    ///
    /// # Errors
    ///
    /// The route couldn't be reached: a [`TransportError`] of kind
    /// [`NotSent`](super::super::TransportErrorKind::NotSent), since nothing of a request has
    /// gone out yet.
    fn dial(&self, deadline: Instant) -> Result<Self::Stream, TransportError>;

    /// The route the prologue binds: the machine's id and the route's host.
    fn route(&self) -> RouteBinding;

    /// Shows the device's relay ticket on a stream just opened, before any byte of the
    /// session. A route without tickets ignores it.
    ///
    /// # Errors
    ///
    /// The stream failed.
    fn show_ticket(&self, stream: &mut Self::Stream, ticket: &Ticket) -> io::Result<()> {
        let _ = (stream, ticket);
        Ok(())
    }

    /// The next thing the route said besides the session's bytes, taken after each read.
    fn take_notice(&self, stream: &mut Self::Stream) -> Option<RouteNotice> {
        let _ = stream;
        None
    }

    /// Ends the device's side of the stream once the session is over (a relay's WebSocket
    /// close), after the last bytes were written.
    ///
    /// # Errors
    ///
    /// The stream failed.
    fn finish(&self, stream: &mut Self::Stream) -> io::Result<()> {
        io::Write::flush(stream)
    }
}

/// What a route said besides the session's bytes.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum RouteNotice {
    /// A planned handover: open a new session at a random moment within this window, send new
    /// requests on it, and close this one once its requests have finished.
    Drain {
        /// The window.
        within: Duration,
    },
    /// The route closed the stream with this close (the stream's end follows).
    Closed(RelayClose),
}

/// The route a sealed session's prologue binds (`docs/sealed.md`, "The prologue"): the
/// machine's id and the route's host, in the host normal form, `wss` read as `https`.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct RouteBinding {
    /// The machine's id, from the route's URL.
    pub machine: MachineId,
    /// The relay's host, from the route's URL.
    pub host: Host,
}

impl RouteBinding {
    /// The route's URL, for display and logs: `wss://<host>/v1/sealed/<machine id>`.
    #[must_use]
    pub fn url(&self) -> String {
        format!("wss://{}{SEALED_PATH}{}", self.host, self.machine)
    }
}
