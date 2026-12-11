//! The connection: a child process (or any pair of pipes), the line reader that routes what the
//! agent sends, and the client's methods.

use std::collections::HashMap;
use std::fmt;
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::process::{ExitStatus, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock, PoisonError, Weak};
use std::task::{Context, Poll};
use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::BufReader;
use tokio::io::{AsyncBufRead, AsyncBufReadExt as _, AsyncRead, AsyncWrite, AsyncWriteExt as _};
use tokio::process::{Child, ChildStderr, Command};
use tokio::sync::{Mutex, mpsc, oneshot};
use tokio::task::JoinHandle;

use crate::Error;
use crate::error::{INTERNAL_ERROR, METHOD_NOT_FOUND};
use crate::types::{
    Initialized, LATEST_VERSION, LoadedSession, PromptAnswer, SessionAnswer, SessionParams,
};

/// How long the reader waits for the agent's process to end once its output has, to name its
/// exit status.
const EXIT_WAIT: Duration = Duration::from_secs(1);

/// What the agent sends that isn't an answer to the client, in the order it sent it.
pub type Events = mpsc::UnboundedReceiver<Event>;

/// Something the agent sent on its own.
#[derive(Debug)]
#[non_exhaustive]
pub enum Event {
    /// A `session/update`: what a session's turn is doing (words, thinking, tool calls, a plan).
    Update {
        /// The session's id.
        session_id: String,
        /// The update (`params.update`).
        update: Value,
    },
    /// Any other notification.
    Notification {
        /// Its method.
        method: String,
        /// Its parameters.
        params: Value,
    },
    /// A request the caller answers (`session/request_permission`, or one this client doesn't
    /// know). Requests for the client's files (`fs/…`) or terminal (`terminal/…`) never come here:
    /// the client says it has neither, and refuses them itself.
    Request(IncomingRequest),
}

/// A request from the agent, waiting for the caller's answer. The agent waits until it is
/// answered, so answer every one, if only with an error.
pub struct IncomingRequest {
    id: Value,
    method: String,
    params: Value,
    shared: Weak<Shared>,
}

impl fmt::Debug for IncomingRequest {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("IncomingRequest")
            .field("id", &self.id)
            .field("method", &self.method)
            .field("params", &self.params)
            .finish_non_exhaustive()
    }
}

impl IncomingRequest {
    /// Its id, as the agent gave it.
    #[must_use]
    pub const fn id(&self) -> &Value {
        &self.id
    }

    /// Its method.
    #[must_use]
    pub fn method(&self) -> &str {
        &self.method
    }

    /// Its parameters.
    #[must_use]
    pub const fn params(&self) -> &Value {
        &self.params
    }

    /// Answers it with `result`.
    ///
    /// # Errors
    ///
    /// [`Error::Closed`] when the connection has ended, [`Error::Io`] when the write failed.
    pub async fn respond(self, result: Value) -> Result<(), Error> {
        let shared = self.shared.upgrade().ok_or(Error::Closed)?;
        shared
            .write(&json!({ "jsonrpc": "2.0", "id": self.id, "result": result }))
            .await
    }

    /// Answers it with an error.
    ///
    /// # Errors
    ///
    /// [`Error::Closed`] when the connection has ended, [`Error::Io`] when the write failed.
    pub async fn respond_error(self, code: i64, message: &str) -> Result<(), Error> {
        let shared = self.shared.upgrade().ok_or(Error::Closed)?;
        shared.reply_error(&self.id, code, message).await
    }
}

/// Where the agent's standard error goes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Stderr {
    /// Nowhere.
    #[default]
    Null,
    /// To this process's own.
    Inherit,
    /// To a pipe the caller reads ([`Client::take_stderr`]); read it, or the agent stalls when
    /// the pipe fills.
    Piped,
}

/// The agent's process: its command, arguments, folder and environment.
#[derive(Debug, Clone)]
#[non_exhaustive]
pub struct Spawn {
    /// The command.
    pub command: PathBuf,
    /// Its arguments.
    pub args: Vec<String>,
    /// The folder it starts in; this process's own when none.
    pub cwd: Option<PathBuf>,
    /// Whether it starts with an empty environment (then [`Spawn::env`] is all it gets).
    pub clear_env: bool,
    /// Variables taken out of the environment it inherits.
    pub remove_env: Vec<String>,
    /// Variables set, last.
    pub env: Vec<(String, String)>,
    /// Where its standard error goes.
    pub stderr: Stderr,
}

impl Spawn {
    /// `command` with no arguments, in this process's folder and environment.
    #[must_use]
    pub fn new(command: impl Into<PathBuf>) -> Self {
        Self {
            command: command.into(),
            args: Vec::new(),
            cwd: None,
            clear_env: false,
            remove_env: Vec::new(),
            env: Vec::new(),
            stderr: Stderr::Null,
        }
    }

    /// The same, with these arguments.
    #[must_use]
    pub fn args(mut self, args: Vec<String>) -> Self {
        self.args = args;
        self
    }

    /// The same, started in `cwd`.
    #[must_use]
    pub fn cwd(mut self, cwd: impl Into<PathBuf>) -> Self {
        self.cwd = Some(cwd.into());
        self
    }

    /// The same, with exactly this environment (the caller has already scrubbed it).
    #[must_use]
    pub fn only_env(mut self, env: Vec<(String, String)>) -> Self {
        self.clear_env = true;
        self.remove_env.clear();
        self.env = env;
        self
    }

    /// The same, clearing inherited host variables and passing only `env`.
    #[must_use]
    pub fn exact_env(self, env: Vec<(String, String)>) -> Self {
        self.only_env(env)
    }

    /// The same, inheriting this process's environment without `remove` and with `set`.
    #[must_use]
    pub fn inherit_env(mut self, remove: Vec<String>, set: Vec<(String, String)>) -> Self {
        self.clear_env = false;
        self.remove_env = remove;
        self.env = set;
        self
    }

    /// The same, with its standard error sent to `stderr`.
    #[must_use]
    pub const fn stderr(mut self, stderr: Stderr) -> Self {
        self.stderr = stderr;
        self
    }
}

/// How the client behaves: its name, its deadlines, the longest line it reads.
#[derive(Debug, Clone)]
pub struct Options {
    name: String,
    version: String,
    request_timeout: Option<Duration>,
    close_grace: Duration,
    max_line: usize,
}

impl Default for Options {
    fn default() -> Self {
        Self::new("opensecond-acp", env!("CARGO_PKG_VERSION"))
    }
}

impl Options {
    /// A client named `name` at `version` (its `clientInfo`), with no deadline on requests, two
    /// seconds for the agent to end on its own when closed, and lines up to 64 MiB.
    #[must_use]
    pub fn new(name: &str, version: &str) -> Self {
        Self {
            name: name.to_owned(),
            version: version.to_owned(),
            request_timeout: None,
            close_grace: Duration::from_secs(2),
            max_line: 64 * 1024 * 1024,
        }
    }

    /// The same, with every request but a prompt failing with [`Error::Timeout`] after `after`
    /// (a prompt's turn takes as long as it takes).
    #[must_use]
    pub const fn request_timeout(mut self, after: Duration) -> Self {
        self.request_timeout = Some(after);
        self
    }

    /// The same, giving the agent `grace` to end on its own when closed before it is killed.
    #[must_use]
    pub const fn close_grace(mut self, grace: Duration) -> Self {
        self.close_grace = grace;
        self
    }

    /// The same, skipping (with a warning) any line longer than `bytes`.
    #[must_use]
    pub const fn max_line(mut self, bytes: usize) -> Self {
        self.max_line = bytes;
        self
    }
}

/// How the connection ended.
#[derive(Debug, Clone, Copy)]
enum Ended {
    Closed,
    Exited(ExitStatus),
}

impl Ended {
    const fn error(self) -> Error {
        match self {
            Self::Closed => Error::Closed,
            Self::Exited(status) => Error::Exited(status),
        }
    }
}

type Answer = oneshot::Sender<Result<Value, Error>>;

/// What the reader and the client's calls share.
#[derive(Default)]
struct State {
    /// The client's requests waiting for their answers, by id.
    pending: HashMap<u64, Answer>,
    /// The sessions being loaded, and the updates they replayed so far.
    collecting: HashMap<String, Vec<Value>>,
    /// How the connection ended, once it has.
    ended: Option<Ended>,
}

struct Shared {
    writer: Mutex<Option<Box<dyn AsyncWrite + Send + Unpin>>>,
    state: std::sync::Mutex<State>,
    next_id: AtomicU64,
}

impl Shared {
    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    async fn write(&self, message: &Value) -> Result<(), Error> {
        let mut line = message.to_string().into_bytes();
        line.push(b'\n');
        let mut writer = self.writer.lock().await;
        let Some(w) = writer.as_mut() else {
            return Err(self.state().ended.map_or(Error::Closed, Ended::error));
        };
        w.write_all(&line).await?;
        w.flush().await?;
        Ok(())
    }

    async fn reply_error(&self, id: &Value, code: i64, message: &str) -> Result<(), Error> {
        self.write(&json!({
            "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message },
        }))
        .await
    }

    /// A new request's id, and where its answer comes; the connection's end when it has ended.
    fn register(self: &Arc<Self>) -> Result<(u64, Reply), Error> {
        let mut state = self.state();
        if let Some(ended) = state.ended {
            return Err(ended.error());
        }
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let (tx, rx) = oneshot::channel();
        state.pending.insert(id, tx);
        Ok((
            id,
            Reply {
                rx,
                forget: Forget {
                    shared: Arc::clone(self),
                    id,
                },
            },
        ))
    }

    /// The connection has ended: every waiting request fails with how.
    fn finish(&self, ended: Ended) {
        let mut state = self.state();
        let ended = *state.ended.get_or_insert(ended);
        for (_, answer) in state.pending.drain() {
            drop(answer.send(Err(ended.error())));
        }
        state.collecting.clear();
    }

    /// Routes one line the agent sent.
    async fn dispatch(self: &Arc<Self>, line: &[u8], events: &mpsc::UnboundedSender<Event>) {
        if line.trim_ascii().is_empty() {
            return;
        }
        let message: Value = match serde_json::from_slice(line) {
            Ok(m) => m,
            Err(e) => {
                tracing::warn!("skipped a line from the ACP agent that isn't JSON: {e}");
                return;
            }
        };
        let method = message
            .get("method")
            .and_then(Value::as_str)
            .map(str::to_owned);
        let id = message.get("id").filter(|id| !id.is_null()).cloned();
        let params = message.get("params").cloned().unwrap_or(Value::Null);
        match (method, id) {
            (Some(method), Some(id)) => self.on_request(id, method, params, events).await,
            (Some(method), None) => self.on_notification(method, params, events),
            (None, Some(id)) => self.on_response(&id, &message),
            (None, None) => {
                tracing::warn!("skipped a message from the ACP agent with no method and no id");
            }
        }
    }

    async fn on_request(
        self: &Arc<Self>,
        id: Value,
        method: String,
        params: Value,
        events: &mpsc::UnboundedSender<Event>,
    ) {
        let refused = if method.starts_with("fs/") || method.starts_with("terminal/") {
            Some((id, method))
        } else {
            let request = IncomingRequest {
                id,
                method,
                params,
                shared: Arc::downgrade(self),
            };
            match events.send(Event::Request(request)) {
                // No one reads the events: nothing can answer it.
                Err(mpsc::error::SendError(Event::Request(r))) => Some((r.id, r.method)),
                Ok(()) | Err(_) => None,
            }
        };
        if let Some((id, method)) = refused {
            let said = format!("{method} is not offered");
            if let Err(e) = self.reply_error(&id, METHOD_NOT_FOUND, &said).await {
                tracing::debug!("couldn't refuse the ACP agent's {method}: {e}");
            }
        }
    }

    fn on_notification(
        &self,
        method: String,
        params: Value,
        events: &mpsc::UnboundedSender<Event>,
    ) {
        if method != "session/update" {
            drop(events.send(Event::Notification { method, params }));
            return;
        }
        let session_id = params
            .get("sessionId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let Some(update) = params.get("update").cloned() else {
            tracing::warn!("skipped a session/update from the ACP agent with no update");
            return;
        };
        {
            let mut state = self.state();
            if let Some(replay) = state.collecting.get_mut(&session_id) {
                replay.push(update);
                return;
            }
        }
        drop(events.send(Event::Update { session_id, update }));
    }

    fn on_response(&self, id: &Value, message: &Value) {
        let Some(answer) = id.as_u64().and_then(|id| self.state().pending.remove(&id)) else {
            tracing::debug!("skipped an ACP answer to no waiting request ({id})");
            return;
        };
        let result = match message.get("error") {
            Some(error) => Err(Error::Rpc {
                code: error
                    .get("code")
                    .and_then(Value::as_i64)
                    .unwrap_or(INTERNAL_ERROR),
                message: error
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("an error")
                    .to_owned(),
                data: error.get("data").cloned(),
            }),
            None => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
        };
        drop(answer.send(result));
    }
}

/// Takes a request out of the waiting ones when its answer is no longer awaited.
struct Forget {
    shared: Arc<Shared>,
    id: u64,
}

impl Drop for Forget {
    fn drop(&mut self) {
        self.shared.state().pending.remove(&self.id);
    }
}

/// The answer to a request already sent: the agent's result, or its error.
#[must_use = "the answer comes only when awaited"]
pub struct Reply {
    rx: oneshot::Receiver<Result<Value, Error>>,
    /// Takes the request out of the waiting ones if this is dropped unanswered.
    forget: Forget,
}

impl fmt::Debug for Reply {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Reply")
            .field("id", &self.forget.id)
            .finish_non_exhaustive()
    }
}

impl Future for Reply {
    type Output = Result<Value, Error>;

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        Pin::new(&mut self.rx)
            .poll(cx)
            .map(|r| r.unwrap_or(Err(Error::Closed)))
    }
}

/// The answer to a `session/prompt` already sent: why the turn ended.
#[derive(Debug)]
#[must_use = "the answer comes only when awaited"]
pub struct PendingPrompt {
    reply: Reply,
}

impl Future for PendingPrompt {
    type Output = Result<PromptAnswer, Error>;

    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Self::Output> {
        Pin::new(&mut self.reply)
            .poll(cx)
            .map(|r| r.map(PromptAnswer::read))
    }
}

/// Reads one line into `line`, without its limit's worth of memory for a longer one.
#[derive(Debug, PartialEq, Eq)]
enum Read {
    Line,
    TooLong,
    End,
}

async fn read_line<R>(r: &mut R, line: &mut Vec<u8>, max: usize) -> std::io::Result<Read>
where
    R: AsyncBufRead + Unpin,
{
    line.clear();
    let mut too_long = false;
    loop {
        let buf = r.fill_buf().await?;
        if buf.is_empty() {
            return Ok(if too_long {
                Read::TooLong
            } else if line.is_empty() {
                Read::End
            } else {
                Read::Line
            });
        }
        let (n, done) = buf
            .iter()
            .position(|&b| b == b'\n')
            .map_or((buf.len(), false), |i| (i + 1, true));
        if !too_long {
            if line.len() + n > max {
                too_long = true;
                line.clear();
            } else {
                line.extend_from_slice(buf.get(..n).unwrap_or_default());
            }
        }
        r.consume(n);
        if done {
            return Ok(if too_long { Read::TooLong } else { Read::Line });
        }
    }
}

/// Reads the agent's output until it ends, then fails what still waits with how it ended.
async fn read_loop<R>(
    output: R,
    shared: Arc<Shared>,
    events: mpsc::UnboundedSender<Event>,
    child: Arc<Mutex<Option<Child>>>,
    max_line: usize,
) where
    R: AsyncRead + Send + Unpin,
{
    let mut lines = BufReader::with_capacity(1 << 16, output);
    let mut line = Vec::new();
    loop {
        match read_line(&mut lines, &mut line, max_line).await {
            Ok(Read::Line) => shared.dispatch(&line, &events).await,
            Ok(Read::TooLong) => {
                tracing::warn!("skipped a line from the ACP agent longer than {max_line} bytes");
            }
            Ok(Read::End) => break,
            Err(e) => {
                tracing::debug!("the ACP agent's output failed: {e}");
                break;
            }
        }
    }
    let ended = {
        let mut child = child.lock().await;
        match child.as_mut() {
            Some(c) => match tokio::time::timeout(EXIT_WAIT, c.wait()).await {
                Ok(Ok(status)) => Ended::Exited(status),
                _ => Ended::Closed,
            },
            None => Ended::Closed,
        }
    };
    shared.finish(ended);
}

/// A connection to one agent. Its methods may be called at once from several tasks; dropping
/// it kills the agent's process.
pub struct Client {
    shared: Arc<Shared>,
    child: Arc<Mutex<Option<Child>>>,
    pid: Option<u32>,
    stderr: std::sync::Mutex<Option<ChildStderr>>,
    reader: JoinHandle<()>,
    initialized: OnceLock<Initialized>,
    options: Options,
}

impl fmt::Debug for Client {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Client")
            .field("pid", &self.pid)
            .field("initialized", &self.initialized.get())
            .finish_non_exhaustive()
    }
}

impl Drop for Client {
    fn drop(&mut self) {
        self.reader.abort();
        if let Ok(mut child) = self.child.try_lock()
            && let Some(c) = child.as_mut()
        {
            // It may have ended already; the process is also killed when it is dropped.
            drop(c.start_kill());
        }
        self.shared.finish(Ended::Closed);
    }
}

impl Client {
    /// Starts the agent's process and connects to it. Call it inside a Tokio runtime.
    ///
    /// # Errors
    ///
    /// [`Error::Spawn`] when the command doesn't start.
    pub fn spawn(spawn: &Spawn, options: Options) -> Result<(Self, Events), Error> {
        let mut cmd = Command::new(&spawn.command);
        cmd.args(&spawn.args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(match spawn.stderr {
                Stderr::Null => Stdio::null(),
                Stderr::Inherit => Stdio::inherit(),
                Stderr::Piped => Stdio::piped(),
            })
            .kill_on_drop(true);
        if let Some(cwd) = &spawn.cwd {
            cmd.current_dir(cwd);
        }
        if spawn.clear_env {
            cmd.env_clear();
        }
        for k in &spawn.remove_env {
            cmd.env_remove(k);
        }
        for (k, v) in &spawn.env {
            cmd.env(k, v);
        }
        let command = spawn.command.display().to_string();
        let mut child = cmd.spawn().map_err(|source| Error::Spawn {
            command: command.clone(),
            source,
        })?;
        let (Some(stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
            return Err(Error::Spawn {
                command,
                source: std::io::Error::other("its pipes weren't opened"),
            });
        };
        let stderr = child.stderr.take();
        Ok(Self::start(
            Box::new(stdin),
            stdout,
            Some(child),
            stderr,
            options,
        ))
    }

    /// Connects to an agent over a pair of pipes: the client writes to `to_agent` and reads
    /// `from_agent`; the connection ends when `from_agent` does. Call it inside a Tokio runtime.
    pub fn over<W, R>(to_agent: W, from_agent: R, options: Options) -> (Self, Events)
    where
        W: AsyncWrite + Send + Unpin + 'static,
        R: AsyncRead + Send + Unpin + 'static,
    {
        Self::start(Box::new(to_agent), from_agent, None, None, options)
    }

    fn start<R>(
        to_agent: Box<dyn AsyncWrite + Send + Unpin>,
        from_agent: R,
        child: Option<Child>,
        stderr: Option<ChildStderr>,
        options: Options,
    ) -> (Self, Events)
    where
        R: AsyncRead + Send + Unpin + 'static,
    {
        let shared = Arc::new(Shared {
            writer: Mutex::new(Some(to_agent)),
            state: std::sync::Mutex::new(State::default()),
            next_id: AtomicU64::new(0),
        });
        let pid = child.as_ref().and_then(Child::id);
        let child = Arc::new(Mutex::new(child));
        let (tx, rx) = mpsc::unbounded_channel();
        let reader = tokio::spawn(read_loop(
            from_agent,
            Arc::clone(&shared),
            tx,
            Arc::clone(&child),
            options.max_line,
        ));
        (
            Self {
                shared,
                child,
                pid,
                stderr: std::sync::Mutex::new(stderr),
                reader,
                initialized: OnceLock::new(),
                options,
            },
            rx,
        )
    }

    /// The agent process's id, when the client started it.
    #[must_use]
    pub const fn pid(&self) -> Option<u32> {
        self.pid
    }

    /// The agent's standard error, once, when it was piped ([`Stderr::Piped`]).
    pub fn take_stderr(&self) -> Option<ChildStderr> {
        self.stderr
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take()
    }

    /// The agent's answer to `initialize`, once it has given it.
    #[must_use]
    pub fn initialized(&self) -> Option<&Initialized> {
        self.initialized.get()
    }

    /// Sends request `method` now; its answer comes when the returned [`Reply`] is awaited
    /// (with no deadline).
    ///
    /// # Errors
    ///
    /// [`Error::Closed`] or [`Error::Exited`] when the connection has ended, [`Error::Io`] when
    /// the write failed.
    pub async fn send_request(&self, method: &str, params: Value) -> Result<Reply, Error> {
        let (id, reply) = self.shared.register()?;
        self.shared
            .write(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))
            .await?;
        Ok(reply)
    }

    /// Sends request `method` and waits for its answer, up to the options' deadline.
    ///
    /// # Errors
    ///
    /// [`Error::Rpc`] when the agent answers with an error, [`Error::Timeout`] past the
    /// deadline, and [`Client::send_request`]'s.
    pub async fn request(&self, method: &str, params: Value) -> Result<Value, Error> {
        let reply = self.send_request(method, params).await?;
        match self.options.request_timeout {
            Some(after) => {
                tokio::time::timeout(after, reply)
                    .await
                    .map_err(|_| Error::Timeout {
                        method: method.to_owned(),
                        after,
                    })?
            }
            None => reply.await,
        }
    }

    /// Sends notification `method` (no answer comes).
    ///
    /// # Errors
    ///
    /// [`Error::Closed`] or [`Error::Exited`] when the connection has ended, [`Error::Io`] when
    /// the write failed.
    pub async fn notify(&self, method: &str, params: Value) -> Result<(), Error> {
        self.shared
            .write(&json!({ "jsonrpc": "2.0", "method": method, "params": params }))
            .await
    }

    /// Starts the conversation: offers the newest version of the protocol this client speaks
    /// (2) and takes the agent's answer when it is 1 or 2, telling it the client lends no files
    /// and no terminal. The answer is kept ([`Client::initialized`]).
    ///
    /// # Errors
    ///
    /// [`Error::UnsupportedVersion`] when the agent answers another version,
    /// [`Error::Protocol`] when it gives none, and [`Client::request`]'s.
    pub async fn initialize(&self) -> Result<Initialized, Error> {
        let params = json!({
            "protocolVersion": LATEST_VERSION,
            "clientCapabilities": {
                "fs": { "readTextFile": false, "writeTextFile": false },
                "terminal": false,
            },
            "clientInfo": { "name": self.options.name, "version": self.options.version },
        });
        let answer = Initialized::read(self.request("initialize", params).await?)?;
        if self.initialized.set(answer.clone()).is_err() {
            tracing::debug!("the ACP agent was initialized again; its first answer is kept");
        }
        Ok(answer)
    }

    /// Signs in with the agent's method `method_id` (one of [`Initialized::auth_methods`]).
    ///
    /// # Errors
    ///
    /// [`Client::request`]'s.
    pub async fn authenticate(&self, method_id: &str) -> Result<Value, Error> {
        self.request("authenticate", json!({ "methodId": method_id }))
            .await
    }

    /// Opens a new session (`session/new`).
    ///
    /// # Errors
    ///
    /// [`Error::Protocol`] when the answer has no session id; [`Error::Rpc`] that
    /// [`Error::is_auth_required`] when the agent wants a sign-in first; [`Client::request`]'s.
    pub async fn new_session(&self, params: &SessionParams) -> Result<SessionAnswer, Error> {
        let raw = self.request("session/new", params.to_params(None)).await?;
        let id = raw
            .get("sessionId")
            .and_then(Value::as_str)
            .ok_or_else(|| Error::Protocol("session/new gave no session id".to_owned()))?
            .to_owned();
        Ok(SessionAnswer { id, raw })
    }

    /// Loads a past session (`session/load`), collecting the updates the agent replays of its
    /// conversation; they don't reach the events.
    ///
    /// # Errors
    ///
    /// [`Error::NotOffered`] when the agent didn't say `loadSession` (or wasn't initialized),
    /// and [`Client::request`]'s.
    pub async fn load_session(
        &self,
        session_id: &str,
        params: &SessionParams,
    ) -> Result<LoadedSession, Error> {
        if !self.initialized.get().is_some_and(|i| i.load_session) {
            return Err(Error::NotOffered("session/load"));
        }
        self.shared
            .state()
            .collecting
            .insert(session_id.to_owned(), Vec::new());
        let answered = self
            .request("session/load", params.to_params(Some(session_id)))
            .await;
        let replay = self
            .shared
            .state()
            .collecting
            .remove(session_id)
            .unwrap_or_default();
        Ok(LoadedSession {
            session: SessionAnswer {
                id: session_id.to_owned(),
                raw: answered?,
            },
            replay,
        })
    }

    /// Resumes a past session (`session/resume`) without a replay. It is sent whether or not
    /// the agent said it resumes ([`Initialized::resume`]): some agents resume without saying,
    /// and the others refuse it ([`Error::is_method_not_found`]), so a caller can open a new
    /// session then.
    ///
    /// # Errors
    ///
    /// [`Client::request`]'s.
    pub async fn resume_session(
        &self,
        session_id: &str,
        params: &SessionParams,
    ) -> Result<SessionAnswer, Error> {
        let raw = self
            .request("session/resume", params.to_params(Some(session_id)))
            .await?;
        Ok(SessionAnswer {
            id: session_id.to_owned(),
            raw,
        })
    }

    /// Sets the session's model (`session/set_model`).
    ///
    /// # Errors
    ///
    /// [`Client::request`]'s.
    pub async fn set_model(&self, session_id: &str, model_id: &str) -> Result<Value, Error> {
        self.request(
            "session/set_model",
            json!({ "sessionId": session_id, "modelId": model_id }),
        )
        .await
    }

    /// Sets the session's mode (`session/set_mode`).
    ///
    /// # Errors
    ///
    /// [`Client::request`]'s.
    pub async fn set_mode(&self, session_id: &str, mode_id: &str) -> Result<Value, Error> {
        self.request(
            "session/set_mode",
            json!({ "sessionId": session_id, "modeId": mode_id }),
        )
        .await
    }

    /// Sends a prompt (`session/prompt`) now; awaiting what it returns waits, with no deadline,
    /// for the turn to end. Its updates come as [`Event::Update`]s before the answer.
    ///
    /// # Errors
    ///
    /// [`Client::send_request`]'s.
    pub async fn send_prompt(
        &self,
        session_id: &str,
        prompt: Vec<Value>,
    ) -> Result<PendingPrompt, Error> {
        let reply = self
            .send_request(
                "session/prompt",
                json!({ "sessionId": session_id, "prompt": prompt }),
            )
            .await?;
        Ok(PendingPrompt { reply })
    }

    /// Sends a prompt and waits for its turn to end ([`Client::send_prompt`]).
    ///
    /// # Errors
    ///
    /// [`Error::Rpc`] when the agent refuses it, and [`Client::send_request`]'s.
    pub async fn prompt(
        &self,
        session_id: &str,
        prompt: Vec<Value>,
    ) -> Result<PromptAnswer, Error> {
        self.send_prompt(session_id, prompt).await?.await
    }

    /// Asks the agent to stop the session's running turn (`session/cancel`); the prompt is then
    /// answered with [`crate::StopReason::Cancelled`].
    ///
    /// # Errors
    ///
    /// [`Client::notify`]'s.
    pub async fn cancel(&self, session_id: &str) -> Result<(), Error> {
        self.notify("session/cancel", json!({ "sessionId": session_id }))
            .await
    }

    /// Ends the connection gracefully: closes the agent's input, gives it the options' grace
    /// to end, then kills it. Waiting requests fail with [`Error::Closed`] (or
    /// [`Error::Exited`]); the events end. Its exit status, when the client started it.
    pub async fn close(&self) -> Option<std::io::Result<ExitStatus>> {
        drop(self.shared.writer.lock().await.take());
        self.stop(Some(self.options.close_grace)).await
    }

    /// Kills the agent now. Waiting requests fail; the events end. Its exit status, when the
    /// client started it.
    pub async fn kill(&self) -> Option<std::io::Result<ExitStatus>> {
        self.stop(None).await
    }

    async fn stop(&self, grace: Option<Duration>) -> Option<std::io::Result<ExitStatus>> {
        let status = {
            let mut child = self.child.lock().await;
            match child.as_mut() {
                None => None,
                Some(c) => {
                    let ended = match grace {
                        Some(grace) => tokio::time::timeout(grace, c.wait()).await.ok(),
                        None => None,
                    };
                    if let Some(status) = ended {
                        Some(status)
                    } else {
                        // It may have ended in the meantime; waiting then says how.
                        drop(c.start_kill());
                        Some(c.wait().await)
                    }
                }
            }
        };
        self.reader.abort();
        drop(self.shared.writer.lock().await.take());
        self.shared.finish(match &status {
            Some(Ok(s)) => Ended::Exited(*s),
            _ => Ended::Closed,
        });
        status
    }
}
