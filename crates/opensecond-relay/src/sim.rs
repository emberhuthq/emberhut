//! Simulated machines and devices, speaking relay.md from the other side: the load test
//! (`opensecond-relay-loadtest`) runs thousands of them against a relay, and the crate's tests
//! run a few. A simulated machine is the yamux server on its uplink, and hands the streams the
//! relay opens to its caller; nothing here is a sealed session, which the relay never sees.

use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use futures_util::{SinkExt as _, StreamExt as _};
use opensecond_api::relay::{Auth, Control, Welcome};
use opensecond_identity::{MachineId, MachineName, RelayDomain, SecretKey, UnixMillis};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::net::TcpStream;
use tokio::sync::mpsc;
use tokio_tungstenite::WebSocketStream;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::protocol::{CloseFrame, WebSocketConfig};

use crate::gateway::io::{LastFrame, UplinkFault, WsIo};
use crate::gateway::wire::{Mark, MarkKind, Retire, TicketId};

/// A byte stream a simulated peer runs on: TCP, or TLS over it.
pub trait Io: AsyncRead + AsyncWrite + Unpin + Send + 'static {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send + 'static> Io for T {}

/// A WebSocket to the relay.
pub type Socket = WebSocketStream<Box<dyn Io>>;

/// A simulated peer couldn't reach the relay.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum SimError {
    /// The URL isn't `ws://` or `wss://` with a host.
    #[error("not a ws:// or wss:// URL with a host")]
    Url,
    /// TCP or TLS failed.
    #[error("cannot connect")]
    Connect(#[source] std::io::Error),
    /// The WebSocket handshake failed.
    #[error("the WebSocket handshake failed")]
    WebSocket(#[source] Box<tokio_tungstenite::tungstenite::Error>),
    /// The relay broke the protocol.
    #[error("the relay broke the protocol: {0}")]
    Protocol(&'static str),
}

/// The WebSocket settings a simulated peer uses: the relay's own.
fn ws_config() -> WebSocketConfig {
    crate::gateway::upgrade::ws_config()
}

/// Opens a WebSocket to `url`; `tls` for `wss://`.
///
/// # Errors
///
/// [`SimError`] when the relay can't be reached.
pub async fn open(url: &str, tls: Option<Arc<rustls::ClientConfig>>) -> Result<Socket, SimError> {
    let parsed = url::Url::parse(url).map_err(|_| SimError::Url)?;
    let host = parsed.host_str().ok_or(SimError::Url)?.to_owned();
    let secure = match parsed.scheme() {
        "ws" => false,
        "wss" => true,
        _ => return Err(SimError::Url),
    };
    let port = parsed.port_or_known_default().ok_or(SimError::Url)?;
    let address = host
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_owned();
    let tcp = TcpStream::connect((address.as_str(), port))
        .await
        .map_err(SimError::Connect)?;
    drop(tcp.set_nodelay(true));
    let stream: Box<dyn Io> = if secure {
        let config = tls.ok_or(SimError::Url)?;
        let name = rustls::pki_types::ServerName::try_from(address).map_err(|_| SimError::Url)?;
        let connector = tokio_rustls::TlsConnector::from(config);
        Box::new(
            connector
                .connect(name, tcp)
                .await
                .map_err(SimError::Connect)?,
        )
    } else {
        Box::new(tcp)
    };
    let (socket, _) = tokio_tungstenite::client_async_with_config(url, stream, Some(ws_config()))
        .await
        .map_err(|error| SimError::WebSocket(Box::new(error)))?;
    Ok(socket)
}

/// How the relay answered a machine's handshake.
#[derive(Debug)]
pub enum Handshake {
    /// Welcomed: the machine is connected.
    Welcome(SimMachine),
    /// Closed, with this code and reason.
    Closed(u16, String),
}

/// A machine connected to the relay.
#[derive(Debug)]
pub struct SimMachine {
    /// Its id.
    pub id: MachineId,
    /// The relay's welcome.
    pub welcome: Welcome,
    /// The streams the relay opens, one per device connection.
    pub streams: mpsc::Receiver<yamux::Stream>,
    /// The relay's control messages after `welcome` (`drain`).
    pub control: mpsc::Receiver<Control>,
    out: mpsc::Sender<Message>,
    fault: Arc<Mutex<Option<UplinkFault>>>,
    ended: tokio::sync::watch::Receiver<bool>,
}

impl SimMachine {
    async fn send<T: serde::Serialize>(&self, message: &T) {
        if let Ok(text) = serde_json::to_string(message) {
            drop(self.out.send(Message::text(text)).await);
        }
    }

    /// Marks the device connection on `stream`.
    pub async fn mark(&self, stream: u32, kind: MarkKind) {
        self.send(&Control::Mark(Mark { stream, kind })).await;
    }

    /// Retires `tickets`.
    pub async fn retire(&self, tickets: Vec<TicketId>) {
        self.send(&Control::Retire(Retire { tickets })).await;
    }

    /// Sends a WebSocket ping (the machine's keep-alive).
    pub async fn ping(&self) {
        drop(self.out.send(Message::Ping(bytes::Bytes::new())).await);
    }

    /// Closes the uplink with 1000.
    pub async fn close(&self) {
        drop(self.out.send(Message::Close(None)).await);
    }

    /// The close code the relay ended the uplink with, once it has ended.
    pub async fn closed(&mut self) -> Option<u16> {
        drop(self.ended.wait_for(|ended| *ended).await);
        match *self.fault.lock().unwrap_or_else(PoisonError::into_inner) {
            Some(UplinkFault::Closed(code)) => Some(code),
            _ => None,
        }
    }
}

/// Dials the relay at `url` (`ws[s]://<relay>/v1/uplink`) as the machine with `key` and
/// `name`, for the relay domain `domain`, and runs its handshake.
///
/// # Errors
///
/// [`SimError`] when the relay can't be reached or breaks the protocol.
pub async fn dial(
    url: &str,
    domain: &RelayDomain,
    key: &SecretKey,
    name: &str,
    tls: Option<Arc<rustls::ClientConfig>>,
) -> Result<Handshake, SimError> {
    let mut socket = open(url, tls).await?;
    let hello = match next_text(&mut socket).await? {
        Next::Text(Control::Hello(hello)) => hello,
        Next::Text(_) => return Err(SimError::Protocol("the first message isn't hello")),
        Next::Closed(code, reason) => return Ok(Handshake::Closed(code, reason)),
    };
    let name = MachineName::cut(name).map_err(|_| SimError::Protocol("not a machine name"))?;
    let now = UnixMillis::try_from(std::time::SystemTime::now()).unwrap_or(UnixMillis::MAX);
    let auth = Control::Auth(Box::new(Auth::sign(key, name, domain.clone(), &hello, now)));
    let auth = serde_json::to_string(&auth).map_err(|_| SimError::Protocol("auth"))?;
    socket
        .send(Message::text(auth))
        .await
        .map_err(|error| SimError::WebSocket(Box::new(error)))?;
    let welcome = match next_text(&mut socket).await? {
        Next::Text(Control::Welcome(welcome)) => welcome,
        Next::Text(_) => return Err(SimError::Protocol("the answer to auth isn't welcome")),
        Next::Closed(code, reason) => return Ok(Handshake::Closed(code, reason)),
    };
    let (control_in, control) = mpsc::channel(64);
    let (out, out_rx) = mpsc::channel(64);
    let fault = Arc::new(Mutex::new(None));
    let last_frame = Arc::new(LastFrame::new());
    let io = WsIo::new(socket, control_in, out_rx, last_frame, Arc::clone(&fault));
    let mut connection = yamux::Connection::new(io, yamux::Config::default(), yamux::Mode::Server);
    let (streams_in, streams) = mpsc::channel(256);
    let (ended_tx, ended) = tokio::sync::watch::channel(false);
    tokio::spawn(async move {
        loop {
            let inbound = std::future::poll_fn(|cx| connection.poll_next_inbound(cx)).await;
            match inbound {
                Some(Ok(stream)) => {
                    if streams_in.send(stream).await.is_err() {
                        break;
                    }
                }
                Some(Err(_)) | None => break,
            }
        }
        ended_tx.send_replace(true);
    });
    Ok(Handshake::Welcome(SimMachine {
        id: key.machine_id(),
        welcome,
        streams,
        control,
        out,
        fault,
        ended,
    }))
}

enum Next {
    Text(Control),
    Closed(u16, String),
}

async fn next_text(socket: &mut Socket) -> Result<Next, SimError> {
    loop {
        match socket.next().await {
            Some(Ok(Message::Text(text))) => {
                return serde_json::from_str(text.as_str())
                    .map(Next::Text)
                    .map_err(|_| SimError::Protocol("a control message that doesn't read"));
            }
            Some(Ok(Message::Close(frame))) => return Ok(close_of(frame)),
            Some(Ok(_)) => {}
            Some(Err(error)) => return Err(SimError::WebSocket(Box::new(error))),
            None => return Ok(Next::Closed(1006, String::new())),
        }
    }
}

fn close_of(frame: Option<CloseFrame>) -> Next {
    match frame {
        Some(frame) => Next::Closed(u16::from(frame.code), frame.reason.to_string()),
        None => Next::Closed(1005, String::new()),
    }
}

/// What a device connection received.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Received {
    /// Bytes of the session.
    Bytes(Vec<u8>),
    /// A text message (`drain`).
    Text(String),
    /// The relay closed it, with this code and reason.
    Closed(u16, String),
}

/// The next thing a device connection receives, within `within`; `None` when nothing came.
pub async fn receive(socket: &mut Socket, within: Duration) -> Option<Received> {
    let next = async {
        loop {
            match socket.next().await {
                Some(Ok(Message::Binary(bytes))) => return Received::Bytes(bytes.to_vec()),
                Some(Ok(Message::Text(text))) => return Received::Text(text.to_string()),
                Some(Ok(Message::Close(frame))) => {
                    let Next::Closed(code, reason) = close_of(frame) else {
                        return Received::Closed(1005, String::new());
                    };
                    return Received::Closed(code, reason);
                }
                Some(Ok(_)) => {}
                Some(Err(_)) | None => return Received::Closed(1006, String::new()),
            }
        }
    };
    tokio::time::timeout(within, next).await.ok()
}
