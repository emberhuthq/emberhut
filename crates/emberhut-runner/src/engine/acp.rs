//! An agent that speaks the Agent Client Protocol (ACP) over its standard input and output,
//! such as `agy acp`: JSON-RPC 2.0, one message per line, one process per open session.
//!
//! - **Starting.** `initialize`, then `session/resume` of the session's kept id (a new one
//!   with `session/new` when there is none, or it can't be resumed), with the session's folder,
//!   its MCP servers (an `http` one with its headers, the runner's session variable filled in,
//!   and flat tool schemas asked for) and the runner's system prompt appended to the agent's own
//!   (`_meta.antigravity.systemPrompt.append`). Then `session/set_model` when the session names
//!   a model (with its effort, when the agent has that model at that effort).
//! - **Turns.** Each user message is one `session/prompt`, queued behind a running one. What
//!   the agent streams (`session/update`) is translated into Claude Code's stream-json shapes
//!   ([`Translator`]), so the session store, its transcript and the live head read it as they
//!   read Claude Code's: words and thinking as they are typed, tool calls and their results, and
//!   the plan as a to-do list. The prompt's answer ends the turn with a `result`.
//! - **Stopping.** An interrupt is `session/cancel`; the turn ends when the agent answers the
//!   prompt (`stopReason: cancelled`).
//! - **Permission.** A `session/request_permission` goes to the runner as a question when the
//!   launch asks for that ([`Launch::ask_runner`]); otherwise it gets its first allowing option.
//!   Requests for the client's files or terminal (it is told it has none) are refused.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use futures_util::future::BoxFuture;
use serde_json::{Map, Value, json};
use tokio::io::{AsyncBufReadExt as _, AsyncWriteExt as _, BufReader};
use tokio::process::Command;
use tokio::sync::{Mutex, mpsc, oneshot};

use super::{Agent, AgentOutput, Control, Engine, EngineError, Input, Launch, SessionStart};

/// JSON-RPC's code for a method the receiver doesn't have.
const NO_METHOD: i64 = -32601;
/// How long the agent gets to start a session (initialize, then new or resume, and its model).
const START_WITHIN: Duration = Duration::from_mins(2);
/// The most of a line the runner reads.
const MAX_LINE: usize = 64 * 1024 * 1024;
/// The header that asks the server's MCP endpoint for flat tool schemas: an ACP agent's function
/// calling drops a tool whose schema has a reference or a choice of types.
pub const SCHEMAS_HEADER: &str = "x-emberhut-schemas";

/// An agent on the Agent Client Protocol: its command and arguments.
#[derive(Debug, Clone)]
pub struct AcpAgent {
    command: PathBuf,
    args: Vec<String>,
}

impl AcpAgent {
    /// The agent at `command`, started with `args` (`agy` with `acp
    /// --dangerously-skip-permissions`).
    #[must_use]
    pub const fn new(command: PathBuf, args: Vec<String>) -> Self {
        Self { command, args }
    }

    /// The arguments a launch becomes: the configured ones, and each folder it may reach.
    #[must_use]
    pub fn args(&self, launch: &Launch) -> Vec<String> {
        let mut a = self.args.clone();
        for d in &launch.add_dirs {
            a.extend(["--add-dir".to_owned(), d.display().to_string()]);
        }
        a
    }
}

impl Engine for AcpAgent {
    fn start(
        &self,
        launch: &Launch,
    ) -> Result<(Agent, mpsc::UnboundedReceiver<AgentOutput>), EngineError> {
        let mut cmd = Command::new(&self.command);
        cmd.args(self.args(launch))
            .current_dir(&launch.cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        for k in &launch.remove_env {
            cmd.env_remove(k);
        }
        for (k, v) in &launch.set_env {
            cmd.env(k, v);
        }
        let mut child = cmd.spawn().map_err(|source| EngineError::Start {
            command: self.command.display().to_string(),
            source,
        })?;
        let (Some(stdin), Some(stdout), Some(stderr)) =
            (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            return Err(EngineError::Start {
                command: self.command.display().to_string(),
                source: std::io::Error::other("no pipes"),
            });
        };
        let tail = super::keep_tail(stderr);
        let (out_tx, out_rx) = mpsc::unbounded_channel();
        let (cmd_tx, cmd_rx) = mpsc::unbounded_channel();
        let (kill_tx, kill_rx) = oneshot::channel::<()>();
        let driver = Driver::new(Box::new(stdin), out_tx.clone(), launch);
        let mut driving = tokio::spawn(driver.run(stdout, cmd_rx));
        tokio::spawn(async move {
            tokio::select! {
                // The driver ends when the agent's output does, or when it failed (then the
                // process is stopped here).
                ended = &mut driving => {
                    drop(child.start_kill());
                    let status = child.wait().await;
                    let why = match ended {
                        Ok(Err(why)) => why,
                        _ => super::exit_words(status, &tail).await,
                    };
                    drop(out_tx.send(AgentOutput::Exited { why }));
                }
                _ = kill_rx => {
                    drop(child.start_kill());
                    drop(child.wait().await);
                    driving.abort();
                }
            }
        });
        Ok((
            Agent::new(Arc::new(AcpControl::new(cmd_tx, kill_tx))),
            out_rx,
        ))
    }
}

/// An ACP agent over any pair of pipes: the runner writes to `input` and reads `output`; the
/// agent ends when its output does. For a stand-in agent (the tests').
pub fn piped<W, R>(
    input: W,
    output: R,
    launch: &Launch,
) -> (Agent, mpsc::UnboundedReceiver<AgentOutput>)
where
    W: tokio::io::AsyncWrite + Send + Unpin + 'static,
    R: tokio::io::AsyncRead + Send + Unpin + 'static,
{
    let (out_tx, out_rx) = mpsc::unbounded_channel();
    let (cmd_tx, cmd_rx) = mpsc::unbounded_channel();
    let (kill_tx, kill_rx) = oneshot::channel::<()>();
    let driver = Driver::new(Box::new(input), out_tx.clone(), launch);
    let mut driving = tokio::spawn(driver.run(output, cmd_rx));
    tokio::spawn(async move {
        tokio::select! {
            ended = &mut driving => {
                let why = match ended {
                    Ok(Err(why)) => why,
                    _ => "its output ended".to_owned(),
                };
                drop(out_tx.send(AgentOutput::Exited { why }));
            }
            _ = kill_rx => driving.abort(),
        }
    });
    (
        Agent::new(Arc::new(AcpControl::new(cmd_tx, kill_tx))),
        out_rx,
    )
}

/// What the runner asks of a running ACP agent.
#[derive(Debug)]
enum Cmd {
    Say(String),
    Cancel,
    Answer {
        request_id: String,
        allow: Result<Value, String>,
    },
}

/// The runner's side of an ACP agent: its asks go to the driver, which owns the pipes.
struct AcpControl {
    cmds: mpsc::UnboundedSender<Cmd>,
    kill: Mutex<Option<oneshot::Sender<()>>>,
}

impl AcpControl {
    fn new(cmds: mpsc::UnboundedSender<Cmd>, kill: oneshot::Sender<()>) -> Self {
        Self {
            cmds,
            kill: Mutex::new(Some(kill)),
        }
    }

    fn send(&self, cmd: Cmd) -> Result<(), EngineError> {
        self.cmds.send(cmd).map_err(|_| EngineError::Ended)
    }
}

impl Control for AcpControl {
    fn say<'a>(&'a self, text: &'a str) -> BoxFuture<'a, Result<(), EngineError>> {
        let sent = self.send(Cmd::Say(text.to_owned()));
        Box::pin(async move { sent })
    }

    fn request(
        &self,
        request: Value,
        _within: Duration,
    ) -> BoxFuture<'_, Result<Value, EngineError>> {
        let subtype = request
            .get("subtype")
            .and_then(Value::as_str)
            .unwrap_or("request")
            .to_owned();
        Box::pin(async move {
            Err(EngineError::Refused {
                subtype,
                why: "an ACP agent takes no control requests".to_owned(),
            })
        })
    }

    fn interrupt(&self) -> BoxFuture<'_, Result<(), EngineError>> {
        let sent = self.send(Cmd::Cancel);
        Box::pin(async move { sent })
    }

    fn answer<'a>(
        &'a self,
        request_id: &'a str,
        allow: Result<Value, String>,
    ) -> BoxFuture<'a, Result<(), EngineError>> {
        let sent = self.send(Cmd::Answer {
            request_id: request_id.to_owned(),
            allow,
        });
        Box::pin(async move { sent })
    }

    fn close(&self) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            if let Some(kill) = self.kill.lock().await.take() {
                // The process task may have ended already; nothing then to stop.
                kill.send(()).unwrap_or_default();
            }
        })
    }
}

/// A permission question the runner was asked to answer.
#[derive(Debug)]
struct Asked {
    id: Value,
    options: Vec<Value>,
}

/// One line read from the agent.
#[derive(Debug, PartialEq)]
enum Line {
    /// The answer to the runner's request `id`: its result, or its error's message.
    Response {
        id: u64,
        result: Result<Value, String>,
    },
    /// A `session/update` notification's update.
    Update(Value),
    /// A request from the agent.
    Request {
        id: Value,
        method: String,
        params: Value,
    },
    /// Anything else.
    Other,
}

/// Reads one line of JSON-RPC.
fn parse(line: &[u8]) -> Line {
    let Ok(message) = serde_json::from_slice::<Value>(line) else {
        return Line::Other;
    };
    let method = message.get("method").and_then(Value::as_str);
    let id = message.get("id").cloned().filter(|id| !id.is_null());
    match (method, id) {
        (Some(method), Some(id)) => Line::Request {
            id,
            method: method.to_owned(),
            params: message.get("params").cloned().unwrap_or(Value::Null),
        },
        (Some("session/update"), None) => message
            .pointer("/params/update")
            .cloned()
            .map_or(Line::Other, Line::Update),
        (None, Some(id)) => {
            let Some(id) = id.as_u64() else {
                return Line::Other;
            };
            let result = match message.get("error") {
                Some(error) => Err(error
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("an error")
                    .to_owned()),
                None => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
            };
            Line::Response { id, result }
        }
        _ => Line::Other,
    }
}

/// The options' first that allows (once, if it can), or that rejects.
fn option_of(options: &[Value], allow: bool) -> Option<Value> {
    let kind = |o: &Value| {
        o.get("kind")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    let (once, any) = if allow {
        ("allow_once", "allow")
    } else {
        ("reject_once", "reject")
    };
    options
        .iter()
        .find(|o| kind(o) == once)
        .or_else(|| options.iter().find(|o| kind(o).starts_with(any)))
        .and_then(|o| o.get("optionId"))
        .cloned()
}

/// A permission request's answer.
fn permission_answer(options: &[Value], allow: bool) -> Value {
    option_of(options, allow).map_or_else(
        || json!({ "outcome": { "outcome": "cancelled" } }),
        |option| json!({ "outcome": { "outcome": "selected", "optionId": option } }),
    )
}

/// What the client tells the agent it is: no files or terminal of its own to lend.
fn initialize() -> Value {
    json!({
        "protocolVersion": 1,
        "clientCapabilities": {
            "fs": { "readTextFile": false, "writeTextFile": false },
            "terminal": false,
        },
        "clientInfo": { "name": "emberhut-runner", "version": crate::version() },
    })
}

/// `${NAME}` in `value` as the launch's variable `NAME` (left as it is when it has none).
fn fill(value: &str, env: &[(String, String)]) -> String {
    let mut out = value.to_owned();
    for (k, v) in env {
        out = out.replace(&format!("${{{k}}}"), v);
    }
    out
}

/// The launch's MCP servers (Claude Code's `mcpServers` object) as ACP's list: an `http` server
/// with its headers as name and value pairs (variables filled in, flat schemas asked for), a
/// command with its arguments and variables.
#[must_use]
pub fn mcp_servers(servers: Option<&Value>, env: &[(String, String)]) -> Value {
    let Some(servers) = servers.and_then(Value::as_object) else {
        return json!([]);
    };
    let mut list = Vec::new();
    for (name, s) in servers {
        let pairs = |key: &str| -> Vec<Value> {
            s.get(key)
                .and_then(Value::as_object)
                .map_or_else(Vec::new, |m| {
                    m.iter()
                        .map(|(k, v)| {
                            json!({ "name": k, "value": fill(v.as_str().unwrap_or_default(), env) })
                        })
                        .collect()
                })
        };
        let kind = s.get("type").and_then(Value::as_str).unwrap_or_default();
        if let Some(url) = s.get("url").and_then(Value::as_str) {
            let mut headers = pairs("headers");
            if !headers
                .iter()
                .any(|h| h.get("name").and_then(Value::as_str) == Some(SCHEMAS_HEADER))
            {
                headers.push(json!({ "name": SCHEMAS_HEADER, "value": "flat" }));
            }
            list.push(json!({
                "type": if kind == "sse" { "sse" } else { "http" },
                "name": name, "url": fill(url, env), "headers": headers,
            }));
        } else if let Some(command) = s.get("command").and_then(Value::as_str) {
            let args: Vec<String> =
                s.get("args")
                    .and_then(Value::as_array)
                    .map_or_else(Vec::new, |a| {
                        a.iter()
                            .filter_map(Value::as_str)
                            .map(|x| fill(x, env))
                            .collect()
                    });
            list.push(json!({ "name": name, "command": fill(command, env), "args": args, "env": pairs("env") }));
        }
    }
    Value::Array(list)
}

/// The model the agent is asked for: `model` at the session's effort when the agent has that
/// (`gemini-4-neon` at `high` is `gemini-4-neon-high`), else `model` itself.
#[must_use]
pub fn model_at(model: &str, effort: Option<&str>, available: &[String]) -> String {
    if let Some(effort) = effort {
        let effort = if effort == "max" { "xhigh" } else { effort };
        let with = format!("{model}-{effort}");
        if available.contains(&with) {
            return with;
        }
    }
    model.to_owned()
}

/// The pipes' owner: it starts the agent's session, sends each turn's prompt, answers its
/// requests and translates what it streams.
struct Driver {
    stdin: Input,
    out: mpsc::UnboundedSender<AgentOutput>,
    next: u64,
    cwd: String,
    session: SessionStart,
    model: Option<String>,
    effort: Option<String>,
    prompt: Option<String>,
    mcp: Value,
    ask_runner: bool,
    refuse_permissions: bool,
    asked: HashMap<String, Asked>,
    queue: VecDeque<String>,
    /// The running prompt's request id.
    running: Option<u64>,
    /// Words put before the next prompt (the earlier conversation couldn't be resumed).
    preface: Option<String>,
    id: String,
    translator: Translator,
}

fn acp_tool_allowed_dont_ask(tool: &str) -> bool {
    tool.starts_with("mcp__emberhut__") || tool.starts_with("emberhut")
}

impl Driver {
    fn new(stdin: Input, out: mpsc::UnboundedSender<AgentOutput>, launch: &Launch) -> Self {
        let servers: Vec<String> = launch
            .mcp_servers
            .as_ref()
            .and_then(Value::as_object)
            .map_or_else(Vec::new, |m| m.keys().cloned().collect());
        Self {
            stdin,
            out,
            next: 0,
            cwd: launch.cwd.display().to_string(),
            session: launch.session.clone(),
            model: launch.model.clone(),
            effort: launch.effort.clone(),
            prompt: launch.append_system_prompt.clone(),
            mcp: mcp_servers(launch.mcp_servers.as_ref(), &launch.set_env),
            ask_runner: launch.ask_runner,
            refuse_permissions: launch.permission_mode.as_deref() == Some("dontAsk"),
            asked: HashMap::new(),
            queue: VecDeque::new(),
            running: None,
            preface: None,
            id: String::new(),
            translator: Translator::new(servers),
        }
    }

    async fn write(&mut self, line: &Value) -> Result<(), String> {
        let mut bytes = line.to_string().into_bytes();
        bytes.push(b'\n');
        self.stdin
            .write_all(&bytes)
            .await
            .map_err(|e| format!("the agent isn't taking input: {e}"))?;
        self.stdin
            .flush()
            .await
            .map_err(|e| format!("the agent isn't taking input: {e}"))
    }

    async fn request(&mut self, method: &str, params: Value) -> Result<u64, String> {
        self.next += 1;
        let id = self.next;
        self.write(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))
            .await?;
        Ok(id)
    }

    /// Sends request `method` and reads until its answer, answering the agent's own requests
    /// meanwhile.
    async fn call<R>(
        &mut self,
        lines: &mut BufReader<R>,
        method: &str,
        params: Value,
    ) -> Result<Result<Value, String>, String>
    where
        R: tokio::io::AsyncRead + Unpin,
    {
        let id = self.request(method, params).await?;
        let mut line = Vec::new();
        loop {
            line.clear();
            match lines.read_until(b'\n', &mut line).await {
                Ok(0) | Err(_) => return Err(format!("the agent ended before answering {method}")),
                Ok(_) if line.len() > MAX_LINE => continue,
                Ok(_) => {}
            }
            match parse(&line) {
                Line::Response { id: got, result } if got == id => return Ok(result),
                Line::Request { id, method, params } => {
                    self.on_request(id, &method, &params).await?;
                }
                _ => {}
            }
        }
    }

    /// Starts the agent's session: initialized, resumed (or new), on its model.
    async fn start<R>(&mut self, lines: &mut BufReader<R>) -> Result<(), String>
    where
        R: tokio::io::AsyncRead + Unpin,
    {
        self.call(lines, "initialize", initialize())
            .await?
            .map_err(|e| format!("the agent refused to start: {e}"))?;
        let mut base = Map::new();
        base.insert("cwd".to_owned(), json!(self.cwd));
        base.insert("mcpServers".to_owned(), self.mcp.clone());
        if let Some(p) = self.prompt.as_ref().filter(|p| !p.is_empty()) {
            base.insert(
                "_meta".to_owned(),
                json!({ "antigravity": { "systemPrompt": { "append": p } } }),
            );
        }
        let mut made = None;
        if let SessionStart::Resume(kept) = self.session.clone() {
            let mut params = base.clone();
            params.insert("sessionId".to_owned(), json!(kept));
            match self
                .call(lines, "session/resume", Value::Object(params))
                .await?
            {
                Ok(answer) => made = Some((kept, answer)),
                Err(why) => {
                    tracing::info!("the kept ACP session {kept} wasn't resumed ({why}): a new one");
                    self.preface = Some(
                        "(This session's earlier conversation couldn't be resumed; this is a new \
                         one. Its transcript is in the session's history.)"
                            .to_owned(),
                    );
                }
            }
        }
        let (id, answer, resumed) = if let Some(made) = made {
            (made.0, made.1, true)
        } else {
            let answer = self
                .call(lines, "session/new", Value::Object(base))
                .await?
                .map_err(|e| format!("the agent refused a new session: {e}"))?;
            let id = answer
                .get("sessionId")
                .and_then(Value::as_str)
                .ok_or("the agent gave no session id")?
                .to_owned();
            (id, answer, false)
        };
        self.id = id;
        let available: Vec<String> = answer
            .pointer("/models/availableModels")
            .and_then(Value::as_array)
            .map_or_else(Vec::new, |a| {
                a.iter()
                    .filter_map(|m| m.get("modelId").and_then(Value::as_str))
                    .map(str::to_owned)
                    .collect()
            });
        let mut model = None;
        if let Some(asked) = self.model.clone() {
            let m = model_at(&asked, self.effort.as_deref(), &available);
            let params = json!({ "sessionId": self.id, "modelId": m });
            self.call(lines, "session/set_model", params)
                .await?
                .map_err(|e| format!("the agent has no model {m}: {e}"))?;
            model = Some(m);
        }
        let model = model.or_else(|| {
            answer
                .pointer("/models/currentModelId")
                .and_then(Value::as_str)
                .map(str::to_owned)
        });
        self.translator.set_model(model.clone());
        self.emit(json!({
            "type": "system", "subtype": "init", "engine": "acp", "session_id": self.id,
            "model": model, "models": available, "resumed": resumed,
        }));
        Ok(())
    }

    fn emit(&self, m: Value) {
        drop(self.out.send(AgentOutput::Message(m)));
    }

    /// Answers a request from the agent: a permission question goes to the runner (when it
    /// asks for them) or gets its first allowing option; anything else is refused.
    async fn on_request(&mut self, id: Value, method: &str, params: &Value) -> Result<(), String> {
        if method == "session/request_permission" {
            let options = params
                .get("options")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            if self.ask_runner {
                let call = params.get("toolCall").cloned().unwrap_or(Value::Null);
                let (tool, input) = self.translator.tool_of(&call);
                let request_id = match &id {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                self.asked.insert(
                    request_id.clone(),
                    Asked {
                        id: id.clone(),
                        options,
                    },
                );
                drop(
                    self.out.send(AgentOutput::Permission {
                        request_id,
                        tool,
                        input,
                        tool_use_id: call
                            .get("toolCallId")
                            .and_then(Value::as_str)
                            .map(str::to_owned),
                    }),
                );
                return Ok(());
            }
            let allow = if !self.ask_runner && self.refuse_permissions {
                let call = params.get("toolCall").cloned().unwrap_or(Value::Null);
                let (tool, _) = self.translator.tool_of(&call);
                acp_tool_allowed_dont_ask(&tool)
            } else {
                true
            };
            let result = permission_answer(&options, allow);
            return self
                .write(&json!({ "jsonrpc": "2.0", "id": id, "result": result }))
                .await;
        }
        self.write(&json!({
            "jsonrpc": "2.0", "id": id,
            "error": { "code": NO_METHOD, "message": format!("{method} is not offered") },
        }))
        .await
    }

    /// Sends the next queued prompt when none runs.
    async fn next_prompt(&mut self) -> Result<(), String> {
        if self.running.is_some() || self.id.is_empty() {
            return Ok(());
        }
        let Some(text) = self.queue.pop_front() else {
            return Ok(());
        };
        let text = match self.preface.take() {
            Some(p) => format!("{p}\n\n{text}"),
            None => text,
        };
        self.translator.begin();
        let params = json!({ "sessionId": self.id, "prompt": [{ "type": "text", "text": text }] });
        self.running = Some(self.request("session/prompt", params).await?);
        Ok(())
    }

    async fn on_cmd(&mut self, cmd: Cmd) -> Result<(), String> {
        match cmd {
            Cmd::Say(text) => {
                self.queue.push_back(text);
                self.next_prompt().await
            }
            Cmd::Cancel => {
                if self.running.is_none() || self.id.is_empty() {
                    return Ok(());
                }
                let id = self.id.clone();
                self.write(&json!({ "jsonrpc": "2.0", "method": "session/cancel", "params": { "sessionId": id } }))
                    .await
            }
            Cmd::Answer { request_id, allow } => {
                let Some(asked) = self.asked.remove(&request_id) else {
                    return Ok(());
                };
                let result = permission_answer(&asked.options, allow.is_ok());
                self.write(&json!({ "jsonrpc": "2.0", "id": asked.id, "result": result }))
                    .await
            }
        }
    }

    /// Drives the agent until its output ends or the runner lets it go; why it failed, when it
    /// did.
    async fn run<R>(
        mut self,
        output: R,
        mut cmds: mpsc::UnboundedReceiver<Cmd>,
    ) -> Result<(), String>
    where
        R: tokio::io::AsyncRead + Send + Unpin,
    {
        let mut lines = BufReader::with_capacity(1 << 16, output);
        match tokio::time::timeout(START_WITHIN, self.start(&mut lines)).await {
            Ok(Ok(())) => {}
            Ok(Err(why)) => return Err(why),
            Err(_) => return Err("the agent didn't start its session in time".to_owned()),
        }
        let mut line = Vec::new();
        loop {
            line.clear();
            tokio::select! {
                cmd = cmds.recv() => match cmd {
                    Some(cmd) => self.on_cmd(cmd).await?,
                    None => return Ok(()),
                },
                read = lines.read_until(b'\n', &mut line) => {
                    match read {
                        Ok(0) | Err(_) => return Ok(()),
                        Ok(_) if line.len() > MAX_LINE => continue,
                        Ok(_) => {}
                    }
                    match parse(&line) {
                        Line::Response { id, result } if Some(id) == self.running => {
                            self.running = None;
                            for m in self.translator.end(&result) {
                                self.emit(m);
                            }
                            self.next_prompt().await?;
                        }
                        Line::Update(update) if self.running.is_some() => {
                            for m in self.translator.update(&update) {
                                self.emit(m);
                            }
                        }
                        Line::Request { id, method, params } => {
                            self.on_request(id, &method, &params).await?;
                        }
                        _ => {}
                    }
                }
            }
        }
    }
}

/// What the agent streams in a turn, as Claude Code's stream-json messages.
#[derive(Debug, Default)]
pub struct Translator {
    /// The MCP servers' names, to read their tools' names (`mcp_emberhut_task` is
    /// `mcp__emberhut__task`).
    servers: Vec<String>,
    model: Option<String>,
    text: String,
    thinking: String,
    last_text: String,
    calls: HashMap<String, String>,
    results: HashSet<String>,
    plans: u64,
}

fn assistant(content: &Value) -> Value {
    json!({ "type": "assistant", "message": { "role": "assistant", "content": [content] }, "parent_tool_use_id": null })
}

fn stream(event: &Value) -> Value {
    json!({ "type": "stream_event", "event": event, "parent_tool_use_id": null })
}

/// The text of a tool call's content (its text blocks), else of its raw output.
fn output_of(update: &Value) -> String {
    let parts: Vec<String> =
        update
            .get("content")
            .and_then(Value::as_array)
            .map_or_else(Vec::new, |c| {
                c.iter()
                    .filter_map(|x| {
                        let inner = x.get("content").unwrap_or(x);
                        (inner.get("type").and_then(Value::as_str) == Some("text"))
                            .then(|| inner.get("text").and_then(Value::as_str))
                            .flatten()
                            .map(str::to_owned)
                    })
                    .collect()
            });
    if !parts.is_empty() {
        return parts.join("\n");
    }
    match update.get("rawOutput") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Object(o)) => o
            .get("output")
            .or_else(|| o.get("content"))
            .or_else(|| o.get("error"))
            .and_then(Value::as_str)
            .map_or_else(|| Value::Object(o.clone()).to_string(), str::to_owned),
        Some(Value::Null) | None => String::new(),
        Some(other) => other.to_string(),
    }
}

impl Translator {
    /// A translator for a session with these MCP servers.
    #[must_use]
    pub fn new(servers: Vec<String>) -> Self {
        Self {
            servers,
            ..Self::default()
        }
    }

    /// Records the active model identifier for translated context usage events.
    pub fn set_model(&mut self, model: Option<String>) {
        self.model = model.map(|m| m.trim().to_owned()).filter(|m| !m.is_empty());
    }

    /// A new turn begins: nothing of the last one carries over but the tool calls' names.
    pub fn begin(&mut self) {
        self.text.clear();
        self.thinking.clear();
        self.last_text.clear();
    }

    /// The words written so far, as a finished text block.
    fn flush_text(&mut self, out: &mut Vec<Value>) {
        if self.text.is_empty() {
            return;
        }
        let t = std::mem::take(&mut self.text);
        if !t.trim().is_empty() {
            self.last_text.clone_from(&t);
        }
        out.push(assistant(&json!({ "type": "text", "text": t })));
    }

    /// The thinking written so far, as a finished thinking block.
    fn flush_thinking(&mut self, out: &mut Vec<Value>) {
        if self.thinking.is_empty() {
            return;
        }
        let t = std::mem::take(&mut self.thinking);
        out.push(assistant(&json!({ "type": "thinking", "thinking": t })));
    }

    /// A tool's name and input as Claude Code's would read: a shell command is `Bash` with its
    /// `command`, a file read `Read` with its `file_path`, an edit `Edit` (old and new text when
    /// the agent gives its diff), a search `Grep`, a fetch `WebFetch`; an MCP tool is
    /// `mcp__server__tool`; anything else keeps its name and raw input.
    #[must_use]
    #[expect(
        clippy::too_many_lines,
        reason = "one arm per kind of tool, each reading its input in place"
    )]
    pub fn tool_of(&self, call: &Value) -> (String, Value) {
        let raw = call
            .get("rawInput")
            .or_else(|| call.get("args"))
            .cloned()
            .unwrap_or_else(|| json!({}));
        let mut input = match &raw {
            Value::Object(o) => o.clone(),
            Value::Null => Map::new(),
            other => {
                let mut m = Map::new();
                m.insert("input".to_owned(), other.clone());
                m
            }
        };
        let s = |k: &str| raw.get(k).and_then(Value::as_str).filter(|v| !v.is_empty());
        let title = call
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let name = call
            .get("name")
            .and_then(Value::as_str)
            .filter(|n| !n.is_empty())
            .map_or_else(|| title.clone(), str::to_owned);
        for server in &self.servers {
            if let Some(tool) = name.strip_prefix(&format!("mcp_{server}_")) {
                return (format!("mcp__{server}__{tool}"), Value::Object(input));
            }
        }
        let path = call
            .pointer("/locations/0/path")
            .and_then(Value::as_str)
            .or_else(|| {
                [
                    "AbsolutePath",
                    "TargetFile",
                    "FilePath",
                    "file_path",
                    "path",
                ]
                .iter()
                .find_map(|k| s(k))
            })
            .map(str::to_owned);
        let summary = s("toolSummary").map(str::to_owned);
        let mut put = |k: &str, v: Option<String>| {
            if let Some(v) = v {
                input.insert(k.to_owned(), json!(v));
            }
        };
        let kind = call.get("kind").and_then(Value::as_str).unwrap_or_default();
        let claude = match kind {
            "execute" => {
                let command = ["CommandLine", "command", "cmd"]
                    .iter()
                    .find_map(|k| s(k))
                    .map_or_else(|| title.clone(), str::to_owned);
                put("command", Some(command));
                put("description", summary);
                "Bash"
            }
            "read" => {
                put("file_path", path.or_else(|| Some(title.clone())));
                "Read"
            }
            "edit" | "delete" | "move" => {
                let diff = call
                    .get("content")
                    .and_then(Value::as_array)
                    .and_then(|c| {
                        c.iter()
                            .find(|x| x.get("type").and_then(Value::as_str) == Some("diff"))
                    })
                    .cloned();
                let diff_path = diff
                    .as_ref()
                    .and_then(|d| d.get("path"))
                    .and_then(Value::as_str)
                    .map(str::to_owned);
                put(
                    "file_path",
                    path.or(diff_path).or_else(|| Some(title.clone())),
                );
                match diff {
                    Some(d) if d.get("oldText").is_none_or(Value::is_null) => {
                        put(
                            "content",
                            d.get("newText").and_then(Value::as_str).map(str::to_owned),
                        );
                        "Write"
                    }
                    Some(d) => {
                        put(
                            "old_string",
                            d.get("oldText").and_then(Value::as_str).map(str::to_owned),
                        );
                        put(
                            "new_string",
                            d.get("newText").and_then(Value::as_str).map(str::to_owned),
                        );
                        "Edit"
                    }
                    None => "Edit",
                }
            }
            "search" => {
                let pattern = ["Query", "query", "Pattern", "pattern"]
                    .iter()
                    .find_map(|k| s(k))
                    .map_or_else(|| title.clone(), str::to_owned);
                put("pattern", Some(pattern));
                "Grep"
            }
            "fetch" => {
                let url = ["Url", "url", "URL"]
                    .iter()
                    .find_map(|k| s(k))
                    .map_or_else(|| title.clone(), str::to_owned);
                put("url", Some(url));
                "WebFetch"
            }
            _ => {
                put(
                    "description",
                    summary.or_else(|| (title != name).then(|| title.clone())),
                );
                return (name, Value::Object(input));
            }
        };
        (claude.to_owned(), Value::Object(input))
    }

    /// Translates an ACP `plan` entries array or `update_steps` `steps` array into a synthetic
    /// `TodoWrite` call + result pair so the runner session tracks one unified checklist.
    fn emit_todos(&mut self, todos: &[Value], out: &mut Vec<Value>) {
        self.plans += 1;
        let id = format!("acp-plan-{}", self.plans);
        out.push(assistant(&json!({
            "type": "tool_use",
            "id": id,
            "name": "TodoWrite",
            "input": { "todos": todos }
        })));
        out.push(json!({
            "type": "user",
            "message": { "role": "user", "content": [{
                "type": "tool_result",
                "tool_use_id": id,
                "content": "Plan updated",
                "is_error": false
            }] },
            "parent_tool_use_id": null,
        }));
    }

    fn plan_todos(u: &Value) -> Vec<Value> {
        u.get("entries")
            .and_then(Value::as_array)
            .map_or_else(Vec::new, |entries| {
                entries
                    .iter()
                    .map(|x| {
                        let content = x.get("content").and_then(Value::as_str).unwrap_or_default();
                        let status = x
                            .get("status")
                            .and_then(Value::as_str)
                            .filter(|s| matches!(*s, "in_progress" | "completed"))
                            .unwrap_or("pending");
                        json!({ "content": content, "status": status, "activeForm": content })
                    })
                    .collect()
            })
    }

    fn update_steps_todos(update: &Value) -> Option<Vec<Value>> {
        let name = update
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if name != "update_steps" {
            return None;
        }
        let steps = update
            .get("rawInput")
            .or_else(|| update.get("args"))
            .and_then(|v| v.get("steps"))
            .and_then(Value::as_array)?;
        let todos = steps
            .iter()
            .filter_map(|step| {
                let title = step
                    .get("title")
                    .or_else(|| step.get("content"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())?;
                let status = match step.get("status").and_then(Value::as_str) {
                    Some("done" | "completed") => "completed",
                    Some("in_progress" | "doing" | "running") => "in_progress",
                    _ => "pending",
                };
                Some(json!({
                    "content": title,
                    "status": status,
                    "activeForm": title
                }))
            })
            .collect();
        Some(todos)
    }

    /// A tool call's result, once it has ended (completed or failed), sent once.
    fn result_of(&mut self, id: &str, update: &Value, out: &mut Vec<Value>) {
        let status = update.get("status").and_then(Value::as_str);
        if !matches!(status, Some("completed" | "failed")) || !self.results.insert(id.to_owned()) {
            return;
        }
        out.push(json!({
            "type": "user",
            "message": { "role": "user", "content": [{
                "type": "tool_result", "tool_use_id": id, "content": output_of(update),
                "is_error": status == Some("failed"),
            }] },
            "parent_tool_use_id": null,
        }));
    }

    /// One `session/update`, as the messages it becomes.
    pub fn update(&mut self, u: &Value) -> Vec<Value> {
        let mut out = Vec::new();
        let chunk = || {
            u.get("content")
                .filter(|c| c.get("type").and_then(Value::as_str) == Some("text"))
                .and_then(|c| c.get("text"))
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned()
        };
        match u.get("sessionUpdate").and_then(Value::as_str) {
            Some("agent_message_chunk") => {
                let t = chunk();
                if t.is_empty() {
                    return out;
                }
                self.flush_thinking(&mut out);
                if self.text.is_empty() {
                    out.push(stream(&json!({ "type": "content_block_start", "content_block": { "type": "text" } })));
                }
                self.text.push_str(&t);
                out.push(stream(&json!({ "type": "content_block_delta", "delta": { "type": "text_delta", "text": t } })));
            }
            Some("agent_thought_chunk") => {
                let t = chunk();
                if t.is_empty() {
                    return out;
                }
                self.flush_text(&mut out);
                if self.thinking.is_empty() {
                    out.push(stream(&json!({ "type": "content_block_start", "content_block": { "type": "thinking" } })));
                }
                self.thinking.push_str(&t);
                out.push(stream(&json!({ "type": "content_block_delta", "delta": { "type": "thinking_delta", "thinking": t } })));
            }
            Some("tool_call") => {
                self.flush_thinking(&mut out);
                self.flush_text(&mut out);
                let Some(id) = u.get("toolCallId").and_then(Value::as_str) else {
                    return out;
                };
                if let Some(todos) = Self::update_steps_todos(u) {
                    self.calls
                        .entry(id.to_owned())
                        .or_insert_with(|| "update_steps".to_owned());
                    self.emit_todos(&todos, &mut out);
                    return out;
                }
                if self.calls.contains_key(id) {
                    self.result_of(id, u, &mut out);
                    return out;
                }
                let (name, input) = self.tool_of(u);
                self.calls.insert(id.to_owned(), name.clone());
                out.push(assistant(
                    &json!({ "type": "tool_use", "id": id, "name": name, "input": input }),
                ));
                self.result_of(id, u, &mut out);
            }
            Some("tool_call_update") => {
                let Some(id) = u.get("toolCallId").and_then(Value::as_str) else {
                    return out;
                };
                let is_update_steps = self.calls.get(id).map(String::as_str)
                    == Some("update_steps")
                    || u.get("name").and_then(Value::as_str) == Some("update_steps");
                if is_update_steps {
                    if let Some(todos) = Self::update_steps_todos(u) {
                        self.calls
                            .entry(id.to_owned())
                            .or_insert_with(|| "update_steps".to_owned());
                        self.emit_todos(&todos, &mut out);
                    }
                    return out;
                }
                if !self.calls.contains_key(id) {
                    // An update for a call never announced: it is announced now.
                    self.flush_thinking(&mut out);
                    self.flush_text(&mut out);
                    let (name, input) = self.tool_of(u);
                    self.calls.insert(id.to_owned(), name.clone());
                    out.push(assistant(
                        &json!({ "type": "tool_use", "id": id, "name": name, "input": input }),
                    ));
                }
                self.result_of(id, u, &mut out);
            }
            Some("plan") => self.emit_todos(&Self::plan_todos(u), &mut out),
            Some("usage_update") => self.push_usage_update(u, &mut out),
            _ => {}
        }
        out
    }

    fn push_usage_update(&self, u: &Value, out: &mut Vec<Value>) {
        let Some(used) = u
            .get("used")
            .or_else(|| u.get("usedTokens"))
            .and_then(Value::as_u64)
        else {
            return;
        };
        let size = u
            .get("size")
            .or_else(|| u.get("maxTokens"))
            .or_else(|| u.get("contextWindow"))
            .and_then(Value::as_u64)
            .filter(|&s| s > 0);
        let model = u
            .get("model")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .or_else(|| self.model.clone());
        out.push(json!({
            "type": "system",
            "subtype": "context_usage",
            "used": used,
            "size": size,
            "model": model,
        }));
    }

    /// The prompt's answer: what is left of the turn's words and thinking, its usage, and its
    /// `result`.
    pub fn end(&mut self, answer: &Result<Value, String>) -> Vec<Value> {
        let mut out = Vec::new();
        self.flush_thinking(&mut out);
        self.flush_text(&mut out);
        let (ok, stop, usage) = match answer {
            Ok(v) => (
                true,
                v.get("stopReason")
                    .and_then(Value::as_str)
                    .unwrap_or("end_turn")
                    .to_owned(),
                v.get("usage").cloned().unwrap_or(Value::Null),
            ),
            Err(why) => (false, why.clone(), Value::Null),
        };
        let n = |k: &str| usage.get(k).and_then(Value::as_u64).unwrap_or(0);
        let output = n("outputTokens") + n("thoughtTokens");
        if output > 0 {
            out.push(stream(
                &json!({ "type": "message_delta", "usage": { "output_tokens": output } }),
            ));
        }
        let fine = ok && matches!(stop.as_str(), "end_turn" | "cancelled");
        let result = if !self.last_text.is_empty() {
            self.last_text.clone()
        } else if ok {
            String::new()
        } else {
            format!("The agent refused the turn: {stop}")
        };
        let mut usage_obj = Map::new();
        usage_obj.insert("input_tokens".to_owned(), json!(n("inputTokens")));
        usage_obj.insert(
            "cache_read_input_tokens".to_owned(),
            json!(n("cachedReadTokens")),
        );
        usage_obj.insert(
            "cache_creation_input_tokens".to_owned(),
            json!(n("cachedWriteTokens")),
        );
        usage_obj.insert("output_tokens".to_owned(), json!(output));
        if let Some(total) = usage.get("totalTokens").and_then(Value::as_u64) {
            usage_obj.insert("total_tokens".to_owned(), json!(total));
        }
        if let Some(window) = usage
            .get("size")
            .or_else(|| usage.get("contextWindow"))
            .and_then(Value::as_u64)
            .filter(|&w| w > 0)
        {
            usage_obj.insert("context_window".to_owned(), json!(window));
        }
        out.push(json!({
            "type": "result",
            "subtype": if fine { "success" } else { "error_during_execution" },
            "is_error": !fine,
            "result": result,
            "stop_reason": stop,
            "model": self.model,
            "errors": if fine { json!([]) } else { json!([format!("Turn ended: {stop}")]) },
            "usage": Value::Object(usage_obj),
        }));
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kinds(ms: &[Value]) -> Vec<String> {
        ms.iter()
            .map(|m| {
                let t = m.get("type").and_then(Value::as_str).unwrap_or_default();
                let inner = m
                    .pointer("/event/type")
                    .or_else(|| m.pointer("/message/content/0/type"))
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                format!("{t}:{inner}")
            })
            .collect()
    }

    #[test]
    fn a_turns_updates_become_stream_json() {
        let mut t = Translator::new(vec!["emberhut".to_owned()]);
        t.begin();
        let mut all = Vec::new();
        for u in [
            json!({ "sessionUpdate": "agent_thought_chunk", "content": { "type": "text", "text": "Hmm" } }),
            json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "Run" } }),
            json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "ning it" } }),
            json!({ "sessionUpdate": "tool_call", "toolCallId": "c1", "name": "run_command", "kind": "execute", "status": "in_progress",
                    "title": "ls", "rawInput": { "CommandLine": "ls", "toolSummary": "List files" } }),
            json!({ "sessionUpdate": "tool_call_update", "toolCallId": "c1", "status": "completed",
                    "content": [{ "type": "content", "content": { "type": "text", "text": "a b" } }] }),
            json!({ "sessionUpdate": "tool_call_update", "toolCallId": "c1", "status": "completed" }),
            json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "done" } }),
        ] {
            all.extend(t.update(&u));
        }
        all.extend(t.end(&Ok(
            json!({ "stopReason": "end_turn", "usage": { "inputTokens": 10, "outputTokens": 5 } }),
        )));
        assert_eq!(
            kinds(&all),
            [
                "stream_event:content_block_start",
                "stream_event:content_block_delta",
                "assistant:thinking",
                "stream_event:content_block_start",
                "stream_event:content_block_delta",
                "stream_event:content_block_delta",
                "assistant:text",
                "assistant:tool_use",
                "user:tool_result",
                "stream_event:content_block_start",
                "stream_event:content_block_delta",
                "assistant:text",
                "stream_event:message_delta",
                "result:",
            ]
        );
        let tool = &all[7];
        assert_eq!(
            tool.pointer("/message/content/0/name"),
            Some(&json!("Bash"))
        );
        assert_eq!(
            tool.pointer("/message/content/0/input/command"),
            Some(&json!("ls"))
        );
        assert_eq!(
            tool.pointer("/message/content/0/input/description"),
            Some(&json!("List files"))
        );
        assert_eq!(
            all[8].pointer("/message/content/0/content"),
            Some(&json!("a b"))
        );
        let result = all.last().cloned().unwrap_or_default();
        assert_eq!(result.get("subtype"), Some(&json!("success")));
        assert_eq!(result.get("result"), Some(&json!("done")));
        assert_eq!(result.pointer("/usage/input_tokens"), Some(&json!(10)));
    }

    #[test]
    fn tools_read_as_claude_codes() {
        let t = Translator::new(vec!["emberhut".to_owned()]);
        let (name, input) =
            t.tool_of(&json!({ "name": "mcp_emberhut_plan_read", "rawInput": { "task": 3 } }));
        assert_eq!(
            (name.as_str(), input),
            ("mcp__emberhut__plan_read", json!({ "task": 3 }))
        );
        let (name, input) = t.tool_of(&json!({ "kind": "edit", "title": "Edit a.rs",
            "content": [{ "type": "diff", "path": "/w/a.rs", "oldText": "x", "newText": "y" }] }));
        assert_eq!(name, "Edit");
        assert_eq!(input.get("file_path"), Some(&json!("/w/a.rs")));
        assert_eq!(input.get("new_string"), Some(&json!("y")));
        let (name, _) = t.tool_of(&json!({ "kind": "read", "locations": [{ "path": "/w/b.rs" }] }));
        assert_eq!(name, "Read");
    }

    #[test]
    fn a_plan_is_a_todo_list_and_a_refusal_fails_the_turn() {
        let mut t = Translator::default();
        let out = t.update(&json!({ "sessionUpdate": "plan", "entries": [
            { "content": "Read", "status": "completed" }, { "content": "Fix", "status": "in_progress" }] }));
        assert_eq!(
            out[0].pointer("/message/content/0/name"),
            Some(&json!("TodoWrite"))
        );
        assert_eq!(
            out[0].pointer("/message/content/0/input/todos/1/status"),
            Some(&json!("in_progress"))
        );
        let end = t.end(&Err("quota exhausted".to_owned()));
        let r = end.last().cloned().unwrap_or_default();
        assert_eq!(r.get("is_error"), Some(&json!(true)));
        assert!(
            r.get("result")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .contains("quota")
        );
    }

    #[test]
    fn update_steps_becomes_todo_write_across_calls_and_updates() {
        let mut t = Translator::default();
        let out = t.update(&json!({
            "sessionUpdate": "tool_call",
            "toolCallId": "u-1",
            "name": "update_steps",
            "status": "in_progress",
            "rawInput": {
                "steps": [
                    { "status": "done", "title": "Inspect" },
                    { "status": "in_progress", "title": "Implement" }
                ]
            }
        }));
        assert_eq!(
            out[0].pointer("/message/content/0/name"),
            Some(&json!("TodoWrite"))
        );
        assert_eq!(
            out[0].pointer("/message/content/0/input/todos/0/status"),
            Some(&json!("completed"))
        );
        assert_eq!(
            out[0].pointer("/message/content/0/input/todos/1/status"),
            Some(&json!("in_progress"))
        );
    }

    #[test]
    fn mcp_servers_become_acps_list_with_flat_schemas() {
        let servers = json!({ "emberhut": { "type": "http", "url": "http://s/mcp/runner",
            "headers": { "Authorization": "Bearer t", "x-emberhut-session": "${EMBERHUT_SESSION}" } } });
        let list = mcp_servers(
            Some(&servers),
            &[("EMBERHUT_SESSION".to_owned(), "r-1".to_owned())],
        );
        assert_eq!(list.pointer("/0/type"), Some(&json!("http")));
        assert_eq!(list.pointer("/0/name"), Some(&json!("emberhut")));
        let headers = list.pointer("/0/headers").cloned().unwrap_or_default();
        assert!(
            headers.as_array().is_some_and(
                |h| h.contains(&json!({ "name": "x-emberhut-session", "value": "r-1" }))
            )
        );
        assert!(
            headers
                .as_array()
                .is_some_and(|h| h.contains(&json!({ "name": SCHEMAS_HEADER, "value": "flat" })))
        );
    }

    #[test]
    fn a_model_takes_its_effort_when_the_agent_has_it() {
        let available = vec![
            "gemini-4-neon-high".to_owned(),
            "gemini-4-neon-xhigh".to_owned(),
        ];
        assert_eq!(
            model_at("gemini-4-neon", Some("high"), &available),
            "gemini-4-neon-high"
        );
        assert_eq!(
            model_at("gemini-4-neon", Some("max"), &available),
            "gemini-4-neon-xhigh"
        );
        assert_eq!(
            model_at("gemini-pro-orchestrator-neon", Some("high"), &available),
            "gemini-pro-orchestrator-neon"
        );
    }

    #[test]
    fn permission_answers_pick_their_option() {
        let options = vec![
            json!({ "optionId": "a", "kind": "allow_always" }),
            json!({ "optionId": "b", "kind": "allow_once" }),
            json!({ "optionId": "c", "kind": "reject_once" }),
        ];
        assert_eq!(
            permission_answer(&options, true),
            json!({ "outcome": { "outcome": "selected", "optionId": "b" } })
        );
        assert_eq!(
            permission_answer(&options, false),
            json!({ "outcome": { "outcome": "selected", "optionId": "c" } })
        );
        assert_eq!(
            permission_answer(&[], true),
            json!({ "outcome": { "outcome": "cancelled" } })
        );
    }

    #[test]
    fn dont_ask_mode_allows_only_emberhut_tools() {
        let options = vec![
            json!({ "optionId": "a", "kind": "allow_once" }),
            json!({ "optionId": "r", "kind": "reject_once" }),
        ];
        assert!(acp_tool_allowed_dont_ask("mcp__emberhut__send_file"));
        assert!(!acp_tool_allowed_dont_ask("Bash"));
        assert!(!acp_tool_allowed_dont_ask("Edit"));
        assert_eq!(
            permission_answer(&options, acp_tool_allowed_dont_ask("Bash")),
            json!({ "outcome": { "outcome": "selected", "optionId": "r" } })
        );
    }

    #[test]
    fn usage_update_and_prompt_usage_translate_context_messages() {
        let mut t = Translator::new(vec!["emberhut".to_owned()]);
        t.set_model(Some("gemini-pro-orchestrator-neon".to_owned()));
        t.begin();
        let with_size = t.update(&json!({
            "sessionUpdate": "usage_update",
            "used": 14_388,
            "size": 1_000_000,
        }));
        assert_eq!(with_size.len(), 1);
        assert_eq!(with_size[0]["type"], "system");
        assert_eq!(with_size[0]["subtype"], "context_usage");
        assert_eq!(with_size[0]["used"], 14_388);
        assert_eq!(with_size[0]["size"], 1_000_000);
        assert_eq!(with_size[0]["model"], "gemini-pro-orchestrator-neon");

        let without_size = t.update(&json!({
            "sessionUpdate": "usage_update",
            "used": 16_000,
        }));
        assert_eq!(without_size.len(), 1);
        assert_eq!(without_size[0]["used"], 16_000);
        assert!(without_size[0]["size"].is_null());

        let end = t.end(&Ok(json!({
            "stopReason": "end_turn",
            "usage": {
                "inputTokens": 1200,
                "cachedReadTokens": 800,
                "cachedWriteTokens": 100,
                "outputTokens": 50,
                "totalTokens": 2150
            }
        })));
        let res = end.last().unwrap();
        assert_eq!(res["model"], "gemini-pro-orchestrator-neon");
        assert_eq!(res["usage"]["total_tokens"], 2150);
    }
}
