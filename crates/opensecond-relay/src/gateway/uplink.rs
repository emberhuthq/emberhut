//! A machine's uplink (relay.md, "The machine's connection"): the handshake, then yamux over its
//! binary messages, with the relay as the yamux client and the only side that opens streams.
//!
//! One task per machine drives everything on the uplink: yamux's I/O, the streams it opens for
//! device connections, the machine's marks and retirements, `drain`, and the closes the
//! gateway asks for.

use std::collections::HashMap;
use std::future::{Future as _, poll_fn};
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, Mutex, PoisonError};
use std::task::Poll;
use std::time::Duration;

use futures_util::{SinkExt as _, StreamExt as _};
use opensecond_api::relay::{CloseCode, Control, Hello, Limits, VERSION, Welcome};
use opensecond_identity::{MachineId, Nonce, UnixMillis};
use tokio::sync::{Semaphore, mpsc, oneshot, watch};
use tokio::time::Instant;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::protocol::CloseFrame;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode as WsCloseCode;

use super::io::{LastFrame, SharedStream, UplinkFault, WsIo};
use super::limit::{ClientAddr, retry_secs};
use super::upgrade::Socket;
use super::wire::{MarkKind, UplinkClose};
use super::{Command, Gateway, Machine, OpenStream, STREAM_WINDOW, Verdict, id_prefix, now_millis};

/// How long the relay waits for the machine's answer to its close before it drops the socket.
const CLOSE_LINGER: Duration = Duration::from_secs(2);
/// How long a machine with too many accounts' machines waits (4429's `retry`).
const ACCOUNT_RETRY: u32 = 300;
/// Control messages from a machine waiting for its task.
const CONTROL_BACKLOG: usize = 256;
/// The task's own messages waiting to go to the machine.
const OUT_BACKLOG: usize = 8;

/// Sends `close` on `socket` and waits briefly for the machine's answer.
async fn close(mut socket: Socket, close: &UplinkClose) {
    let frame = CloseFrame {
        code: WsCloseCode::from(close.code),
        reason: close.reason.clone().into(),
    };
    drop(socket.send(Message::Close(Some(frame))).await);
    drop(
        tokio::time::timeout(CLOSE_LINGER, async {
            while let Some(Ok(_)) = socket.next().await {}
        })
        .await,
    );
}

/// The machine's `auth`, within the handshake's deadline.
enum Answer {
    Auth(Box<opensecond_api::relay::Auth>),
    Refused(UplinkClose, &'static str),
}

async fn read_auth(socket: &mut Socket, deadline: Duration) -> Answer {
    let bad = || {
        Answer::Refused(
            UplinkClose::new(CloseCode::BadHandshake, "bad-handshake"),
            "bad-handshake",
        )
    };
    let read = async {
        loop {
            match socket.next().await {
                Some(Ok(Message::Text(text))) => {
                    return match serde_json::from_str::<Control>(text.as_str()) {
                        Ok(Control::Auth(auth)) => Answer::Auth(auth),
                        _ => bad(),
                    };
                }
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                Some(Err(tokio_tungstenite::tungstenite::Error::Capacity(_))) => {
                    return Answer::Refused(UplinkClose::too_large(), "too-large");
                }
                _ => return bad(),
            }
        }
    };
    tokio::time::timeout(deadline, read)
        .await
        .unwrap_or_else(|_| {
            Answer::Refused(UplinkClose::new(CloseCode::Deadline, "timeout"), "timeout")
        })
}

#[expect(
    clippy::too_many_lines,
    reason = "the handshake's steps, in relay.md's order, each with its close"
)]
/// Runs an uplink from `client`: its handshake, then the machine's session until it ends.
/// `over_limit` is set when the address was over its failed-handshake limit at the upgrade.
pub(super) async fn run(
    gateway: Arc<Gateway>,
    mut socket: Socket,
    client: ClientAddr,
    over_limit: Option<Duration>,
) {
    let metrics = Arc::clone(&gateway.metrics);
    let refuse = |close: UplinkClose, reason: &'static str, failed: bool| {
        metrics.handshake_failed(reason, close.label());
        if failed {
            gateway.failed_handshake(client);
        }
        close
    };
    if let Some(wait) = over_limit {
        gateway.metrics.limit_hit("failed-handshakes");
        let refused = refuse(UplinkClose::too_many(retry_secs(wait)), "limit", false);
        return close(socket, &refused).await;
    }
    let timings = gateway.config.timings;
    let Ok(nonce) = Nonce::generate() else {
        tracing::error!("no randomness for a nonce");
        return;
    };
    let hello = Control::Hello(Hello {
        version: VERSION,
        nonce,
        time: now_millis(),
    });
    let Ok(hello) = serde_json::to_string(&hello) else {
        return;
    };
    if socket.send(Message::text(hello)).await.is_err() {
        return;
    }
    let auth = match read_auth(&mut socket, timings.handshake).await {
        Answer::Auth(auth) => auth,
        Answer::Refused(refused, reason) => {
            let failed = reason != "too-large";
            let refused = refuse(refused, reason, failed);
            return close(socket, &refused).await;
        }
    };
    let Ok(id) = auth.verify(gateway.config.relay_domain.clone(), nonce) else {
        let refused = refuse(
            UplinkClose::new(CloseCode::BadSignature, "bad-signature"),
            "bad-signature",
            true,
        );
        return close(socket, &refused).await;
    };
    let now = now_millis();
    if auth.time.distance(now) > timings.clock_skew {
        let refused = refuse(UplinkClose::clock(now), "clock", false);
        return close(socket, &refused).await;
    }
    if let Err(wait) = gateway.uplink_rate.take(id) {
        gateway.metrics.limit_hit("uplink-rate");
        let refused = refuse(UplinkClose::too_many(retry_secs(wait)), "limit", false);
        return close(socket, &refused).await;
    }
    let account = match gateway.authoriser.check(id).await {
        Verdict::Allowed { account } => account,
        Verdict::Refused => {
            let refused = refuse(
                UplinkClose::new(CloseCode::NotAllowed, "not-allowed"),
                "not-allowed",
                true,
            );
            return close(socket, &refused).await;
        }
        Verdict::Unreachable => {
            let refused = refuse(
                UplinkClose::new(CloseCode::AuthoriserUnreachable, "unreachable"),
                "unreachable",
                false,
            );
            return close(socket, &refused).await;
        }
    };
    if let Some(account) = &account
        && !gateway.admit_account(&id, account)
    {
        gateway.metrics.limit_hit("account");
        let refused = refuse(UplinkClose::too_many(ACCOUNT_RETRY), "limit", false);
        return close(socket, &refused).await;
    }
    let welcome = Control::Welcome(Welcome {
        url: gateway.config.relay_domain.sealed_url(&id),
        limits: Limits {
            streams: gateway.config.limits.open,
            window: STREAM_WINDOW,
        },
        ping: u32::try_from(timings.ping.as_secs()).unwrap_or(20),
    });
    let sent = match serde_json::to_string(&welcome) {
        Ok(welcome) => socket.send(Message::text(welcome)).await.is_ok(),
        Err(_) => false,
    };
    if !sent {
        if let Some(account) = &account {
            gateway.release_account(account);
        }
        return;
    }
    let (commands, receiver) = mpsc::channel(64);
    let generation = gateway.next_generation();
    let budget = gateway.budget(id);
    let machine = Machine {
        generation,
        key: auth.public_key,
        account,
        commands,
        budget,
        buffer: Arc::new(Semaphore::new(gateway.config.machine_buffer)),
        bytes: Arc::new(AtomicU64::new(0)),
    };
    let bytes = Arc::clone(&machine.bytes);
    gateway.insert(id, machine);
    gateway.metrics.welcomed();
    let started = Instant::now();
    tracing::info!(machine = %id_prefix(&id), "machine connected");
    let code = session(&gateway, id, socket, receiver).await;
    gateway.remove(id, generation);
    gateway.metrics.uplink_ended(code);
    tracing::info!(
        machine = %id_prefix(&id),
        code,
        seconds = started.elapsed().as_secs(),
        bytes = bytes.load(std::sync::atomic::Ordering::Relaxed),
        "machine left"
    );
}

/// yamux's settings for an uplink: at most `streams` streams, each with a fixed 256 KiB
/// window (the connection's window is exactly the streams' sum, so auto-tuning can't grow
/// one), cut into 16 KiB frames.
fn yamux_config(streams: u32) -> yamux::Config {
    let streams = usize::try_from(streams.max(1)).unwrap_or(256);
    let mut config = yamux::Config::default();
    // The count first (the default window covers it), then the window down to exactly the
    // streams' sum: yamux checks the pair each time one is set.
    config.set_max_num_streams(streams);
    config.set_max_connection_receive_window(Some(streams * STREAM_WINDOW as usize));
    config.set_split_send_size(super::MAX_WRITE);
    config.set_read_after_close(false);
    config
}

#[expect(
    clippy::too_many_lines,
    reason = "one loop over everything that happens on the uplink, one arm each"
)]
/// The machine's session after `welcome`, until it ends; the close code, for the logs.
async fn session(
    gateway: &Arc<Gateway>,
    id: MachineId,
    socket: Socket,
    mut commands: mpsc::Receiver<Command>,
) -> &'static str {
    let timings = gateway.config.timings;
    let (control_in, mut control) = mpsc::channel(CONTROL_BACKLOG);
    let (out, out_rx) = mpsc::channel(OUT_BACKLOG);
    let last_frame = Arc::new(LastFrame::new());
    last_frame.touch();
    let fault = Arc::new(Mutex::new(None));
    let io = WsIo::new(
        socket,
        control_in,
        out_rx,
        Arc::clone(&last_frame),
        Arc::clone(&fault),
    );
    let mut connection = yamux::Connection::new(
        io,
        yamux_config(gateway.config.limits.open),
        yamux::Mode::Client,
    );
    let mut opening: Vec<oneshot::Sender<Option<OpenStream>>> = Vec::new();
    let mut marks: HashMap<u32, watch::Sender<Option<MarkKind>>> = HashMap::new();
    let mut silence = tokio::time::interval(timings.ping);
    silence.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    let mut closing: Option<UplinkClose> = None;
    let mut linger: Option<std::pin::Pin<Box<tokio::time::Sleep>>> = None;
    let mut commands_open = true;
    let budget = gateway.budget(id);
    loop {
        enum Step {
            Command(Option<Command>),
            Control(Control),
            Opened(yamux::Result<yamux::Stream>),
            Inbound(Option<yamux::Result<yamux::Stream>>),
            Tick,
            Lingered,
        }
        let step = poll_fn(|cx| {
            if commands_open && let Poll::Ready(command) = commands.poll_recv(cx) {
                return Poll::Ready(Step::Command(command));
            }
            if let Poll::Ready(Some(message)) = control.poll_recv(cx) {
                return Poll::Ready(Step::Control(message));
            }
            if !opening.is_empty()
                && closing.is_none()
                && let Poll::Ready(opened) = connection.poll_new_outbound(cx)
            {
                return Poll::Ready(Step::Opened(opened));
            }
            if let Poll::Ready(inbound) = connection.poll_next_inbound(cx) {
                return Poll::Ready(Step::Inbound(inbound));
            }
            if silence.poll_tick(cx).is_ready() {
                return Poll::Ready(Step::Tick);
            }
            if let Some(linger) = linger.as_mut()
                && linger.as_mut().poll(cx).is_ready()
            {
                return Poll::Ready(Step::Lingered);
            }
            Poll::Pending
        })
        .await;
        match step {
            Step::Command(None) => commands_open = false,
            Step::Command(Some(Command::Open(reply))) => {
                if closing.is_some() {
                    drop(reply.send(None));
                } else {
                    opening.retain(|waiting| !waiting.is_closed());
                    opening.push(reply);
                }
            }
            Step::Command(Some(Command::Drain(within))) => {
                if let Ok(text) =
                    serde_json::to_string(&Control::Drain(opensecond_api::relay::Drain { within }))
                {
                    drop(out.try_send(Message::text(text)));
                }
            }
            Step::Command(Some(Command::Close(close))) => {
                if closing.is_none() {
                    let frame = CloseFrame {
                        code: WsCloseCode::from(close.code),
                        reason: close.reason.clone().into(),
                    };
                    drop(out.try_send(Message::Close(Some(frame))));
                    closing = Some(close);
                    linger = Some(Box::pin(tokio::time::sleep(CLOSE_LINGER)));
                    for waiting in opening.drain(..) {
                        drop(waiting.send(None));
                    }
                }
            }
            Step::Control(Control::Mark(mark)) => {
                if let Some(sender) = marks.get(&mark.stream) {
                    let decided = *sender.borrow();
                    if decided != Some(MarkKind::Device) {
                        sender.send_replace(Some(mark.kind));
                    }
                }
            }
            Step::Control(Control::Retire(retire)) => {
                let until = UnixMillis::new(now_millis().get().saturating_add(24 * 3_600_000))
                    .unwrap_or(UnixMillis::MAX);
                budget.retire(retire.tickets, until);
            }
            // The machine sends nothing else after `welcome`; unknown types are ignored.
            Step::Control(_) => {}
            Step::Opened(Ok(stream)) => {
                let stream = SharedStream::new(stream);
                let (sender, mark) = watch::channel(None);
                marks.retain(|_, sender| !sender.is_closed());
                marks.insert(stream.id(), sender);
                // To the first device connection still waiting; with none, the stream is
                // dropped, which resets it.
                let mut reply = Some(OpenStream { stream, mark });
                while reply.is_some() && !opening.is_empty() {
                    match opening.remove(0).send(reply.take()) {
                        Ok(()) => {}
                        Err(back) => reply = back,
                    }
                }
            }
            Step::Opened(Err(error)) => {
                tracing::debug!(machine = %id_prefix(&id), %error, "cannot open a stream");
                for waiting in opening.drain(..) {
                    drop(waiting.send(None));
                }
            }
            Step::Inbound(Some(Ok(stream))) => {
                // The machine never opens a stream: dropping it resets it.
                drop(stream);
            }
            Step::Inbound(Some(Err(error))) => {
                let fault = *fault.lock().unwrap_or_else(PoisonError::into_inner);
                return match (closing, fault) {
                    (Some(close), _) => close.label(),
                    (None, Some(UplinkFault::TooLarge)) => {
                        tracing::warn!(machine = %id_prefix(&id), "a message over 64 KiB");
                        "1009"
                    }
                    (None, _) => {
                        tracing::debug!(machine = %id_prefix(&id), %error, "the uplink failed");
                        "dropped"
                    }
                };
            }
            Step::Inbound(None) => {
                return closing.map_or("1000", |close| close.label());
            }
            Step::Lingered => {
                return closing.map_or("1000", |close| close.label());
            }
            Step::Tick => {
                if last_frame.since() >= timings.silence {
                    tracing::info!(machine = %id_prefix(&id), "the uplink went silent");
                    return "dropped";
                }
            }
        }
    }
}
