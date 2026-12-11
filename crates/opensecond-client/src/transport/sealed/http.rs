//! One request and its answer on an inner stream, on the caller's thread: HTTP/1.1 written and
//! read with ureq-proto, the bytes going through the stream's [`Duct`].
//!
//! Every request carries `Host: <machine id>` and `Connection: close` (`docs/sealed.md`,
//! "Inside a session"): the machine closes the stream after its answer, so a body that has no
//! length ends with the stream. No `Accept-Encoding` is added: a body comes as the machine sent
//! it.

use std::io::{self, Read};
use std::sync::Arc;
use std::time::{Duration, Instant};

use http::header::{CONNECTION, CONTENT_LENGTH, CONTENT_TYPE, HOST};
use http::{HeaderMap, HeaderValue, Method, StatusCode};
use opensecond_api::error::ErrorBody;
use ureq_proto::BodyMode;
use ureq_proto::client::state::{RecvBody, RecvResponse, SendBody};
use ureq_proto::client::{Await100Result, Call, RecvResponseResult, SendRequestResult};

use super::super::{Answer, Body, Request, Timeouts, TransportError, TransportErrorKind};
use super::dial::RouteBinding;
use super::duct::{Duct, DuctError};
use super::error::SealedError;
use super::io::{Command, Phase, Shared};

/// The most bytes of an answer's head.
const MAX_HEAD: usize = 64 * 1024;
/// How much of a streamed request body is read at once.
const CHUNK: usize = 16 * 1024;

/// Sends `request` on a new inner stream of the session and returns the answer once its head
/// has arrived.
pub(super) fn exchange(
    shared: &Arc<Shared>,
    binding: &RouteBinding,
    request: Request<'_>,
    timeouts: Timeouts,
) -> Result<Answer, TransportError> {
    let started = Instant::now();
    let clock = Clock { started, timeouts };
    let (method, path, headers, body) = request.into_parts();
    let head = head(binding, method, &path, headers, &body)?;
    let duct = Arc::new(Duct::new(Arc::clone(&shared.wake)));
    {
        let mut view = shared.lock();
        if let Phase::Closed(outcome) = &view.phase {
            if outcome.reason.is_signed_out() {
                return Ok(signed_out());
            }
            return Err(outcome
                .reason
                .clone()
                .into_transport(TransportErrorKind::NotSent));
        }
        view.commands.push_back(Command::Open(Arc::clone(&duct)));
    }
    shared.wake.wake_io();
    let mut guard = Abandon(Some(Arc::clone(&duct)));
    let (status, headers, body) = send(shared, &duct, &clock, head, body)
        .and_then(|call| receive(shared, &duct, &clock, call))?;
    guard.0 = None;
    Ok(Answer::new(status, headers, body))
}

/// The waits of one exchange, from its start.
#[derive(Debug, Clone, Copy)]
struct Clock {
    started: Instant,
    timeouts: Timeouts,
}

impl Clock {
    /// The end of the whole exchange, if it has one.
    fn total(&self) -> Option<Instant> {
        self.timeouts.total().map(|total| self.started + total)
    }

    /// The end of the wait for the session to open.
    fn connect(&self) -> Option<Instant> {
        self.timeouts
            .connect()
            .map(|connect| self.started + connect)
    }

    /// The end of the next wait of `each` (the read or write timeout), within the whole.
    fn next(&self, each: Option<Duration>) -> Option<Instant> {
        let each = each.map(|each| Instant::now() + each);
        earliest(each, self.total())
    }
}

fn earliest(a: Option<Instant>, b: Option<Instant>) -> Option<Instant> {
    match (a, b) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (a, b) => a.or(b),
    }
}

/// Drops the stream when the exchange fails before an answer (its body owns it after).
struct Abandon(Option<Arc<Duct>>);

impl Drop for Abandon {
    fn drop(&mut self) {
        if let Some(duct) = &self.0 {
            duct.abandon();
        }
    }
}

/// The request's head as ureq-proto takes it: the machine's id as its host, `Connection:
/// close`, and a length for a body held whole.
fn head(
    binding: &RouteBinding,
    method: Method,
    path: &http::uri::PathAndQuery,
    mut headers: HeaderMap,
    body: &Body<'_>,
) -> Result<http::Request<()>, TransportError> {
    let not_sent =
        |error: http::Error| TransportError::new(error).with_kind(TransportErrorKind::NotSent);
    let uri = http::Uri::builder()
        .scheme("http")
        .authority(binding.machine.to_string())
        .path_and_query(path.clone())
        .build()
        .map_err(not_sent)?;
    headers.remove(HOST);
    headers.remove(CONNECTION);
    headers.insert(CONNECTION, HeaderValue::from_static("close"));
    let machine = HeaderValue::try_from(binding.machine.to_string())
        .map_err(|error| not_sent(error.into()))?;
    headers.insert(HOST, machine);
    match body {
        Body::Bytes(bytes) if !headers.contains_key(CONTENT_LENGTH) => {
            headers.insert(CONTENT_LENGTH, HeaderValue::from(bytes.len()));
        }
        Body::Empty
            if !headers.contains_key(CONTENT_LENGTH)
                && matches!(method, Method::POST | Method::PUT | Method::PATCH) =>
        {
            headers.insert(CONTENT_LENGTH, HeaderValue::from(0));
        }
        _ => {}
    }
    let mut request = http::Request::new(());
    *request.method_mut() = method;
    *request.uri_mut() = uri;
    *request.headers_mut() = headers;
    Ok(request)
}

/// Writes the request: its head, then its body (a stream read here, on the caller's thread).
fn send(
    shared: &Shared,
    duct: &Duct,
    clock: &Clock,
    head: http::Request<()>,
    body: Body<'_>,
) -> Result<Call<RecvResponse>, TransportError> {
    let protocol = |error: ureq_proto::Error| {
        TransportError::new(io::Error::new(
            io::ErrorKind::InvalidInput,
            error.to_string(),
        ))
        .with_kind(TransportErrorKind::NotSent)
    };
    let mut call = Call::new(head).map_err(protocol)?;
    call.allow_non_standard_methods(true);
    let mut call = call.proceed();
    let mut output = vec![0_u8; MAX_HEAD];
    let mut head_bytes = Vec::new();
    loop {
        let length = call.write(&mut output).map_err(protocol)?;
        head_bytes.extend_from_slice(&output[..length]);
        if call.can_proceed() {
            break;
        }
        if length == 0 {
            return Err(protocol(ureq_proto::Error::OutputOverflow));
        }
    }
    push(shared, duct, clock, &head_bytes)?;
    let call = match call.proceed().map_err(protocol)? {
        Some(SendRequestResult::RecvResponse(call)) => return Ok(call),
        Some(SendRequestResult::SendBody(call)) => call,
        Some(SendRequestResult::Await100(call)) => match call.proceed().map_err(protocol)? {
            Await100Result::SendBody(call) => call,
            Await100Result::RecvResponse(call) => return Ok(call),
        },
        None => return Err(protocol(ureq_proto::Error::OutputOverflow)),
    };
    send_body(shared, duct, clock, call, body)
}

fn send_body(
    shared: &Shared,
    duct: &Duct,
    clock: &Clock,
    mut call: Call<SendBody>,
    body: Body<'_>,
) -> Result<Call<RecvResponse>, TransportError> {
    let protocol = |error: ureq_proto::Error| {
        TransportError::new(io::Error::new(
            io::ErrorKind::InvalidInput,
            error.to_string(),
        ))
        .with_kind(if duct.written() {
            TransportErrorKind::Sent
        } else {
            TransportErrorKind::NotSent
        })
    };
    let mut output = vec![0_u8; CHUNK + 64];
    let mut write = |call: &mut Call<SendBody>, mut input: &[u8]| -> Result<(), TransportError> {
        loop {
            let (used, length) = call.write(input, &mut output).map_err(protocol)?;
            push(shared, duct, clock, &output[..length])?;
            input = &input[used..];
            if input.is_empty() {
                return Ok(());
            }
        }
    };
    match body {
        Body::Empty => {}
        Body::Bytes(bytes) => {
            for chunk in bytes.chunks(CHUNK) {
                write(&mut call, chunk)?;
            }
        }
        Body::Stream(mut reader) => {
            let mut buffer = vec![0_u8; CHUNK];
            loop {
                let length = match reader.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(length) => length,
                    Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                    Err(error) => {
                        return Err(TransportError::new(error).with_kind(TransportErrorKind::Body));
                    }
                };
                write(&mut call, &buffer[..length])?;
            }
        }
    }
    // The end of the body: the last chunk, when it is chunked.
    let (_, length) = call.write(&[], &mut output).map_err(protocol)?;
    push(shared, duct, clock, &output[..length])?;
    call.proceed()
        .ok_or_else(|| protocol(ureq_proto::Error::BodyContentAfterFinish))
}

/// Hands request bytes to the stream, within the write timeout and the session's opening.
fn push(shared: &Shared, duct: &Duct, clock: &Clock, bytes: &[u8]) -> Result<(), TransportError> {
    if bytes.is_empty() {
        return Ok(());
    }
    duct.write_all(bytes, || clock.next(clock.timeouts.write()))
        .map_err(|error| failure(shared, duct, clock, error, "request"))
}

/// A wait that ran out or a stream that failed, as the transport's error: a session that
/// hasn't opened by the connect timeout is a connection that took too long.
fn failure(
    shared: &Shared,
    duct: &Duct,
    clock: &Clock,
    error: DuctError,
    waited: &str,
) -> TransportError {
    let written = duct.written();
    if matches!(error, DuctError::TimedOut)
        && clock
            .connect()
            .is_some_and(|connect| Instant::now() >= connect)
        && shared.lock().phase == Phase::Opening
    {
        let kind = if written {
            TransportErrorKind::Sent
        } else {
            TransportErrorKind::NotSent
        };
        return SealedError::Timeout.into_transport(kind);
    }
    error.into_transport(waited, written)
}

/// Reads the answer's head.
fn receive(
    shared: &Shared,
    duct: &Arc<Duct>,
    clock: &Clock,
    mut call: Call<RecvResponse>,
) -> Result<(StatusCode, HeaderMap, AnswerBody), TransportError> {
    let mut input = Vec::new();
    let mut buffer = vec![0_u8; CHUNK];
    let response = loop {
        let (used, response) = call
            .try_response(&input, false)
            .map_err(|error| malformed(&error))?;
        if let Some(response) = response {
            input.drain(..used);
            break response;
        }
        input.drain(..used);
        if input.len() > MAX_HEAD {
            return Err(malformed(&"the answer's head is too long"));
        }
        // While the session is still opening, the connect timeout bounds the wait too.
        let mut until = clock.next(clock.timeouts.read());
        if shared.lock().phase == Phase::Opening {
            until = earliest(until, clock.connect());
        }
        let length = duct
            .read(&mut buffer, until)
            .map_err(|error| failure(shared, duct, clock, error, "answer"))?;
        if length == 0 {
            return Err(SealedError::Cut.into_transport(TransportErrorKind::Sent));
        }
        input.extend_from_slice(&buffer[..length]);
    };
    let (head, ()) = response.into_parts();
    let call = match call.proceed() {
        Some(RecvResponseResult::RecvBody(call)) => Some(call),
        Some(RecvResponseResult::Redirect(_) | RecvResponseResult::Cleanup(_)) | None => None,
    };
    let body = AnswerBody {
        duct: Arc::clone(duct),
        call,
        input,
        ended: false,
        timeouts: clock.timeouts,
        total: clock.total(),
    };
    Ok((head.status, head.headers, body))
}

fn malformed(error: &dyn std::fmt::Display) -> TransportError {
    TransportError::new(io::Error::new(
        io::ErrorKind::InvalidData,
        error.to_string(),
    ))
}

/// An answer's body: read from the stream's duct and undone from its framing, blocking the
/// reader's thread. Dropping it ends the stream.
struct AnswerBody {
    duct: Arc<Duct>,
    /// `None` when the answer has no body.
    call: Option<Call<RecvBody>>,
    /// Bytes read from the stream, not yet given to the call.
    input: Vec<u8>,
    /// The stream ended.
    ended: bool,
    timeouts: Timeouts,
    total: Option<Instant>,
}

impl AnswerBody {
    fn fill(&mut self) -> io::Result<()> {
        let mut buffer = vec![0_u8; CHUNK];
        let until = earliest(
            self.timeouts.read().map(|read| Instant::now() + read),
            self.total,
        );
        match self.duct.read(&mut buffer, until) {
            Ok(0) => self.ended = true,
            Ok(length) => self.input.extend_from_slice(&buffer[..length]),
            Err(error) => {
                let failure = error.into_transport("answer", true);
                let kind = if failure.is_timeout() {
                    io::ErrorKind::TimedOut
                } else {
                    io::ErrorKind::ConnectionAborted
                };
                return Err(io::Error::new(kind, failure));
            }
        }
        Ok(())
    }
}

impl Read for AnswerBody {
    fn read(&mut self, output: &mut [u8]) -> io::Result<usize> {
        if output.is_empty() {
            return Ok(0);
        }
        loop {
            let Some(call) = self.call.as_mut() else {
                return Ok(0);
            };
            let close_delimited = matches!(call.body_mode(), BodyMode::CloseDelimited);
            if !self.input.is_empty() {
                let (used, length) = call.read(&self.input, output).map_err(|error| {
                    io::Error::new(io::ErrorKind::InvalidData, error.to_string())
                })?;
                self.input.drain(..used);
                if length > 0 {
                    return Ok(length);
                }
            }
            if !close_delimited && call.can_proceed() {
                self.call = None;
                self.duct.abandon();
                return Ok(0);
            }
            if self.ended {
                if close_delimited && self.input.is_empty() {
                    self.call = None;
                    return Ok(0);
                }
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "the answer's body ended early",
                ));
            }
            self.fill()?;
        }
    }
}

impl Drop for AnswerBody {
    fn drop(&mut self) {
        self.duct.abandon();
    }
}

/// The answer a request gets once the machine signed this device out: 401 with `signIn`, as
/// the machine itself answers a request without a session.
fn signed_out() -> Answer {
    let body = serde_json::to_vec(&ErrorBody::sign_in_required()).unwrap_or_default();
    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    headers.insert(CONTENT_LENGTH, HeaderValue::from(body.len()));
    Answer::new(StatusCode::UNAUTHORIZED, headers, io::Cursor::new(body))
}
