//! A raw inner stream of a device session: the bytes a caller writes go to the machine as
//! they are, and the machine's come back, with no HTTP framing added. A caller that speaks
//! HTTP/1.1 itself (a local proxy, a WebSocket client) carries its own exchange over it, one
//! per stream, as `docs/sealed.md` ("Inside a session") has it.

use std::io::{self, Read, Write};
use std::sync::Arc;
use std::time::{Duration, Instant};

use super::super::{TransportError, TransportErrorKind};
use super::duct::{Duct, DuctError};
use super::io::{Command, Phase};
use super::{Dial, Sealed, SealedError};

/// One inner stream, as bytes. Dropping it ends the stream.
#[derive(Debug)]
pub struct Tunnel {
    duct: Arc<Duct>,
    read_timeout: Option<Duration>,
    write_timeout: Option<Duration>,
}

impl<D: Dial> Sealed<D> {
    /// Opens a new inner stream on this session for raw bytes. The stream opens as soon as
    /// the session lets it (at once once open); bytes written before wait for it.
    ///
    /// # Errors
    ///
    /// The session already closed.
    pub fn tunnel(&self) -> Result<Tunnel, TransportError> {
        let duct = Arc::new(Duct::new(Arc::clone(&self.shared().wake)));
        {
            let mut view = self.shared().lock();
            if let Phase::Closed(outcome) = &view.phase {
                return Err(outcome
                    .reason
                    .clone()
                    .into_transport(TransportErrorKind::NotSent));
            }
            view.commands.push_back(Command::Open(Arc::clone(&duct)));
        }
        self.shared().wake.wake_io();
        Ok(Tunnel {
            duct,
            read_timeout: None,
            write_timeout: None,
        })
    }
}

impl Tunnel {
    /// The longest a read waits for bytes (none: as long as the stream lasts).
    pub fn set_read_timeout(&mut self, timeout: Option<Duration>) {
        self.read_timeout = timeout;
    }

    /// The longest a write waits for room (none: as long as the stream lasts).
    pub fn set_write_timeout(&mut self, timeout: Option<Duration>) {
        self.write_timeout = timeout;
    }

    /// Ends the stream now: a read waiting on it, on any thread, returns the end.
    pub fn close(&self) {
        self.duct.abandon();
    }
}

fn io_error(error: DuctError) -> io::Error {
    match error {
        DuctError::TimedOut => io::Error::new(io::ErrorKind::TimedOut, "the sealed stream waited"),
        DuctError::Failed(SealedError::Cut, _) => {
            io::Error::new(io::ErrorKind::ConnectionReset, "the sealed stream was cut")
        }
        DuctError::Failed(error, _) => io::Error::new(io::ErrorKind::BrokenPipe, error),
    }
}

impl Read for Tunnel {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        (&*self).read(buffer)
    }
}

impl Write for Tunnel {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        (&*self).write(bytes)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Reading and writing through a shared reference, so one thread can read while another
/// writes.
impl Read for &Tunnel {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if buffer.is_empty() {
            return Ok(0);
        }
        let deadline = self.read_timeout.map(|timeout| Instant::now() + timeout);
        self.duct.read(buffer, deadline).map_err(io_error)
    }
}

impl Write for &Tunnel {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let deadline = self.write_timeout.map(|timeout| Instant::now() + timeout);
        self.duct.write_all(bytes, || deadline).map_err(io_error)?;
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Drop for Tunnel {
    fn drop(&mut self) {
        self.duct.abandon();
    }
}
