//! The runner's own connection to its server, for when the server can't call it: a runner
//! behind NAT (the usual home), or one with no address of its own.
//!
//! The runner opens a WebSocket to the server (`GET /api/runner/connect`, with its token) and
//! keeps it open, dialing again after a drop, waiting twice as long each time (30 s at most),
//! and saying so in the log once rather than at every try. Over it the server sends the
//! requests it would make of the runner's HTTP API; each one goes through the API's own router
//! ([`crate::http::router`]), so every route, the token check included, answers as it does
//! over HTTP. The answer goes back as frames: its status and headers, its body in binary parts,
//! then its end. An upload's body comes the same way from the server, and a request the server
//! cancels (an app closed a live stream) is dropped. The frames are `opensecond-api`'s
//! `runner::link`; their words are [`crate::wire::link`]'s.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use axum::Router;
use axum::body::{Body, Bytes};
use axum::http::{Method, Request, Response, StatusCode, header};
use futures_util::{SinkExt as _, StreamExt as _};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::sync::mpsc;
use tokio::task::AbortHandle;
use tokio_tungstenite::WebSocketStream;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::client::IntoClientRequest as _;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tower::ServiceExt as _;

use crate::report::Link;
use crate::wire::link as words;

/// The first wait before dialing again.
const FIRST_WAIT: Duration = Duration::from_secs(1);
/// The longest wait before dialing again.
const LONGEST_WAIT: Duration = Duration::from_secs(30);
/// How long dialing (the TCP connection, TLS and the upgrade) may take.
const DIAL_WAIT: Duration = Duration::from_secs(15);
/// The biggest message taken from the server: a request with its body (the API takes 4 MiB),
/// or an upload's part.
const MESSAGE_MAX: usize = 8 << 20;
/// How many messages wait for the socket at most; an answer's parts wait for room.
const WAITING_OUT: usize = 64;
/// How many parts of an upload wait for the API to read them at most.
const WAITING_UPLOAD: usize = 16;
/// How long an upload's part may wait for the API to read the one before; after that the
/// upload is cut short (and refused for its size).
const UPLOAD_STALL: Duration = Duration::from_secs(30);

/// A text frame from the server.
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum ToRunner {
    Request(Asked),
    End { id: u64 },
    Cancel { id: u64 },
}

/// A request from the server.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Asked {
    id: u64,
    method: String,
    path: String,
    #[serde(default)]
    query: String,
    #[serde(default)]
    headers: BTreeMap<String, String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    streamed: bool,
}

/// A text frame to the server.
#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum FromRunner {
    Head {
        id: u64,
        status: u16,
        headers: BTreeMap<String, String>,
    },
    End {
        id: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
}

/// Why the runner couldn't connect, in words for the log.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum DialError {
    /// The server's address isn't one to dial.
    #[error("{0} is not an http:// or https:// address")]
    Address(String),
    /// The server's machine didn't take the connection.
    #[error("not reachable: {0}")]
    Unreachable(std::io::Error),
    /// TLS could not be set up.
    #[error(transparent)]
    Tls(#[from] crate::client::ClientError),
    /// The server refused the connection.
    #[error("the server answered {0}")]
    Refused(u16),
    /// The WebSocket's opening failed.
    #[error("the connection failed: {0}")]
    Socket(String),
    /// Dialing took too long.
    #[error("timed out")]
    TimedOut,
}

/// Anything the WebSocket can run over: a TCP stream, or TLS over one.
trait Io: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Io for T {}

/// The connection to the server.
type Socket = WebSocketStream<Box<dyn Io>>;

/// Keeps the connection to the server open for as long as the runner runs: dials, serves the
/// server's requests through `api`, and dials again after a drop.
pub async fn run(link: Link, api: Router) {
    let mut wait = FIRST_WAIT;
    let mut said_down = false;
    let mut connected_before = false;
    loop {
        let (Some(server), Some(token)) = (link.server.clone(), (link.token)()) else {
            // Not paired yet: pairing writes the token, and the service starts again.
            tokio::time::sleep(LONGEST_WAIT).await;
            continue;
        };
        match dial(&server, &token).await {
            Ok(socket) => {
                if connected_before {
                    tracing::info!("connected to the server again");
                } else {
                    tracing::info!(
                        "connected to the server at {server}: it reaches this runner over this connection"
                    );
                }
                connected_before = true;
                said_down = false;
                wait = FIRST_WAIT;
                let why = serve(socket, api.clone()).await;
                tracing::info!("the connection to the server closed ({why}); dialing again");
            }
            Err(error) if !said_down => {
                said_down = true;
                tracing::warn!(
                    "cannot connect to the server at {server} ({error}); trying again quietly"
                );
            }
            Err(error) => tracing::debug!("cannot connect to the server ({error})"),
        }
        tokio::time::sleep(wait).await;
        wait = (wait * 2).min(LONGEST_WAIT);
    }
}

/// Opens the connection: TCP, TLS for `https://`, and the WebSocket upgrade with the token.
///
/// # Errors
/// The server can't be reached, refuses, or takes too long.
async fn dial(server: &str, token: &str) -> Result<Socket, DialError> {
    let address = format!("{server}{}", words::CONNECT);
    let url = url::Url::parse(&address).map_err(|_| DialError::Address(server.to_owned()))?;
    let (tls, scheme) = match url.scheme() {
        "https" => (true, "wss"),
        "http" => (false, "ws"),
        _ => return Err(DialError::Address(server.to_owned())),
    };
    let host = match url.host() {
        Some(url::Host::Domain(name)) => name.to_owned(),
        Some(url::Host::Ipv4(ip)) => ip.to_string(),
        Some(url::Host::Ipv6(ip)) => ip.to_string(),
        None => return Err(DialError::Address(server.to_owned())),
    };
    let port = url
        .port_or_known_default()
        .ok_or_else(|| DialError::Address(server.to_owned()))?;
    let mut ws = url.clone();
    ws.set_scheme(scheme)
        .map_err(|()| DialError::Address(server.to_owned()))?;
    let mut request = ws
        .as_str()
        .into_client_request()
        .map_err(|e| DialError::Socket(e.to_string()))?;
    let bearer = format!("Bearer {token}")
        .parse()
        .map_err(|_| DialError::Socket("the token isn't one line of text".to_owned()))?;
    request.headers_mut().insert(header::AUTHORIZATION, bearer);
    let opened = async {
        let tcp = tokio::net::TcpStream::connect((host.as_str(), port))
            .await
            .map_err(DialError::Unreachable)?;
        drop(tcp.set_nodelay(true));
        let io: Box<dyn Io> = if tls {
            let name = rustls::pki_types::ServerName::try_from(host.clone())
                .map_err(|_| DialError::Address(server.to_owned()))?;
            let connector = tokio_rustls::TlsConnector::from(Arc::new(crate::client::tls()?));
            Box::new(
                connector
                    .connect(name, tcp)
                    .await
                    .map_err(DialError::Unreachable)?,
            )
        } else {
            Box::new(tcp)
        };
        let config = WebSocketConfig::default()
            .max_message_size(Some(MESSAGE_MAX))
            .max_frame_size(Some(MESSAGE_MAX));
        tokio_tungstenite::client_async_with_config(request, io, Some(config))
            .await
            .map(|(socket, _)| socket)
            .map_err(|error| match error {
                tokio_tungstenite::tungstenite::Error::Http(answer) => {
                    DialError::Refused(answer.status().as_u16())
                }
                other => DialError::Socket(other.to_string()),
            })
    };
    tokio::time::timeout(DIAL_WAIT, opened)
        .await
        .unwrap_or(Err(DialError::TimedOut))
}

/// A request being answered: its task, and where an upload's parts go until its end.
#[derive(Debug)]
struct Running {
    task: AbortHandle,
    upload: Option<mpsc::Sender<Bytes>>,
}

/// The requests being answered, by id.
type Requests = Arc<Mutex<HashMap<u64, Running>>>;

fn lock(requests: &Requests) -> std::sync::MutexGuard<'_, HashMap<u64, Running>> {
    requests.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Serves the server's requests until the connection drops: why it ended, in words.
async fn serve(socket: Socket, api: Router) -> &'static str {
    let (mut sink, mut stream) = socket.split();
    let (out, mut outgoing) = mpsc::channel::<Message>(WAITING_OUT);
    let requests = Requests::default();
    let writer = async {
        let mut pings = tokio::time::interval(words::PING_EVERY);
        pings.reset();
        loop {
            let message = tokio::select! {
                Some(message) = outgoing.recv() => message,
                _ = pings.tick() => Message::Ping(Bytes::new()),
            };
            if sink.send(message).await.is_err() {
                return "it broke";
            }
        }
    };
    let reader = async {
        loop {
            let message = match tokio::time::timeout(words::SILENT, stream.next()).await {
                Err(_) => return "the server went silent",
                Ok(None | Some(Err(_))) => return "it broke",
                Ok(Some(Ok(message))) => message,
            };
            match message {
                Message::Text(text) => match serde_json::from_str::<ToRunner>(text.as_str()) {
                    Ok(ToRunner::Request(asked)) => start(&asked, &api, &out, &requests),
                    Ok(ToRunner::End { id }) => {
                        if let Some(running) = lock(&requests).get_mut(&id) {
                            running.upload = None;
                        }
                    }
                    Ok(ToRunner::Cancel { id }) => {
                        if let Some(running) = lock(&requests).remove(&id) {
                            running.task.abort();
                        }
                    }
                    Err(_) => tracing::debug!("a message from the server that isn't a frame"),
                },
                Message::Binary(bytes) => upload_part(&bytes, &requests).await,
                Message::Close(_) => return "the server closed it",
                Message::Ping(_) | Message::Pong(_) | Message::Frame(_) => {}
            }
        }
    };
    let why = tokio::select! {
        why = writer => why,
        why = reader => why,
    };
    for (_, running) in lock(&requests).drain() {
        running.task.abort();
    }
    why
}

/// Hands an upload's part to its request; a part for a request no longer running is dropped.
async fn upload_part(message: &[u8], requests: &Requests) {
    let Some((&kind, rest)) = message.split_first() else {
        return;
    };
    let Some((id, bytes)) = rest.split_first_chunk::<8>() else {
        return;
    };
    if kind != words::CHUNK_BODY {
        return;
    }
    let id = u64::from_be_bytes(*id);
    let upload = lock(requests).get(&id).and_then(|r| r.upload.clone());
    if let Some(upload) = upload {
        let taken = tokio::time::timeout(UPLOAD_STALL, upload.send(Bytes::copy_from_slice(bytes)));
        if !matches!(taken.await, Ok(Ok(()))) {
            // The API stopped reading it (a refusal), or reads too slowly: the body ends here.
            if let Some(running) = lock(requests).get_mut(&id) {
                running.upload = None;
            }
        }
    }
}

/// Starts answering one request through the API.
fn start(asked: &Asked, api: &Router, out: &mpsc::Sender<Message>, requests: &Requests) {
    let id = asked.id;
    let (body, upload) = if asked.streamed {
        let (upload, parts) = mpsc::channel::<Bytes>(WAITING_UPLOAD);
        let stream = futures_util::stream::unfold(parts, |mut parts| async move {
            parts
                .recv()
                .await
                .map(|bytes| (Ok::<_, std::io::Error>(bytes), parts))
        });
        (Body::from_stream(stream), Some(upload))
    } else {
        (Body::from(asked.body.clone().unwrap_or_default()), None)
    };
    let request = request_of(asked, body);
    let api = api.clone();
    let out = out.clone();
    let done = Arc::clone(requests);
    // Kept under the lock while the task starts, so a quick answer's removal comes after.
    let mut running = lock(requests);
    let task = tokio::spawn(async move {
        let response = match request {
            Ok(request) => match api.oneshot(request).await {
                Ok(response) => response,
                Err(never) => match never {},
            },
            Err(why) => refused(StatusCode::BAD_REQUEST, why),
        };
        answer(id, response, &out).await;
        lock(&done).remove(&id);
    });
    running.insert(
        id,
        Running {
            task: task.abort_handle(),
            upload,
        },
    );
}

/// The HTTP request the server's request stands for.
fn request_of(asked: &Asked, body: Body) -> Result<Request<Body>, &'static str> {
    let method = Method::from_bytes(asked.method.as_bytes()).map_err(|_| "not a method")?;
    if !asked.path.starts_with('/') {
        return Err("not a path");
    }
    let uri = if asked.query.is_empty() {
        asked.path.clone()
    } else {
        format!("{}?{}", asked.path, asked.query)
    };
    let mut request = Request::builder().method(method).uri(uri);
    for (name, value) in &asked.headers {
        request = request.header(name.as_str(), value.as_str());
    }
    request.body(body).map_err(|_| "not a request")
}

/// A refusal as the API answers one.
fn refused(status: StatusCode, why: &str) -> Response<Body> {
    let mut response = Response::new(Body::from(json!({ "error": why }).to_string()));
    *response.status_mut() = status;
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        header::HeaderValue::from_static("application/json"),
    );
    response
}

/// Sends `response` back as request `id`'s frames: its head, its body's parts, its end.
async fn answer(id: u64, response: Response<Body>, out: &mpsc::Sender<Message>) {
    let (parts, body) = response.into_parts();
    let headers = parts
        .headers
        .iter()
        .filter_map(|(name, value)| {
            Some((name.as_str().to_owned(), value.to_str().ok()?.to_owned()))
        })
        .collect();
    let head = FromRunner::Head {
        id,
        status: parts.status.as_u16(),
        headers,
    };
    if !send_text(out, &head).await {
        return;
    }
    let mut body = body.into_data_stream();
    let error = loop {
        match body.next().await {
            Some(Ok(bytes)) => {
                for piece in bytes.chunks(words::CHUNK_MAX) {
                    if out.send(Message::Binary(chunk(id, piece))).await.is_err() {
                        return;
                    }
                }
            }
            Some(Err(error)) => break Some(error.to_string()),
            None => break None,
        }
    };
    send_text(out, &FromRunner::End { id, error }).await;
}

/// A binary frame with `bytes` of request `id`'s body.
fn chunk(id: u64, bytes: &[u8]) -> Bytes {
    let mut message = Vec::with_capacity(words::CHUNK_HEADER + bytes.len());
    message.push(words::CHUNK_BODY);
    message.extend_from_slice(&id.to_be_bytes());
    message.extend_from_slice(bytes);
    Bytes::from(message)
}

/// Sends a text frame: whether the connection took it.
async fn send_text(out: &mpsc::Sender<Message>, frame: &FromRunner) -> bool {
    match serde_json::to_string(frame) {
        Ok(text) => out.send(Message::Text(text.into())).await.is_ok(),
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_request_is_its_method_path_query_and_headers() {
        let asked: ToRunner = serde_json::from_str(
            r#"{"type":"request","id":2,"method":"GET","path":"/sessions/r-1a2b3c4d/transcript","query":"after=3","headers":{"authorization":"Bearer t"}}"#,
        )
        .unwrap();
        let ToRunner::Request(asked) = asked else {
            panic!("a request");
        };
        let request = request_of(&asked, Body::empty()).unwrap();
        assert_eq!(request.uri(), "/sessions/r-1a2b3c4d/transcript?after=3");
        assert_eq!(request.headers()["authorization"], "Bearer t");
        let wrong = Asked {
            path: "sessions".to_owned(),
            ..asked
        };
        assert_eq!(request_of(&wrong, Body::empty()).unwrap_err(), "not a path");
    }

    #[test]
    fn a_part_is_its_kind_its_id_and_its_bytes() {
        assert_eq!(
            chunk(0x0102, b"ab").as_ref(),
            [b'b', 0, 0, 0, 0, 0, 0, 1, 2, b'a', b'b']
        );
        let end = serde_json::to_string(&FromRunner::End { id: 4, error: None }).unwrap();
        assert_eq!(end, r#"{"type":"end","id":4}"#);
    }
}
