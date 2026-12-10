//! A worker's run on an agent that speaks the Agent Client Protocol (ACP), in place of the
//! agent CLI's ([`crate::services::claude::worker`]): [`AcpWorkerSession`].
//!
//! - **The same worker.** Its session gets the worker's rules appended to the agent's own
//!   system prompt, and the server's worker endpoint (`POST /mcp/worker`, its tools act on its
//!   own task) with its task's token and the flat-schemas header, sent over the protocol
//!   (never on a command line or in a file). Its brief is the session's one prompt; the run
//!   ends with that prompt's end.
//! - **The same steps.** What it does is written as the agent CLI's stream-json lines (an
//!   `init` with its session, its words, each tool call and what came of it, a `result`), so
//!   the task's turn file, its steps in the apps and its live status read it as they read the
//!   CLI's. Its session's id is kept as `acp:<id>` ([`SESSION_PREFIX`]): a follow-up run (the
//!   owner's answer, a new brief) resumes it (`session/resume`), and a session of the other
//!   engine is never handed to this one.
//! - **The same gate.** The agent runs with its own permission prompts on (the configured
//!   arguments' `--dangerously-skip-permissions` is dropped), and each `session/request_permission`
//!   is answered by the server's rules for workers ([`verdict`]): the outward commands of
//!   [`DENY`] refused outright unless the owner's words cover them, each shell command then
//!   through the gate ([`WorkerGate`], as `POST /ultra/gate` answers the agent CLI's hook) when
//!   it has to be, and only the server's own MCP tools from outside the agent. A configured
//!   agent's file tools go through the gate path by path, which keeps them to the agent's
//!   folders.
//! - **Stopping.** A stopped run sends `session/cancel` and gives the agent a moment to end
//!   its turn before its process group is ended.
//!
//! What the protocol leaves out: a permission's answer carries no reason, and the agent this
//! was built against ends its turn at a refused step. So the reason is written to the run's
//! steps, and when a turn ends with steps held back the same session is sent what was held
//! back and why, to carry on with the rest (a few times a run at most). And an agent asks only about the steps it wants to ask about
//! (the ACP agent this was built against asks before every shell command and before files
//! outside its workspace, never before files in its workspace or the temporary folder, or
//! before reading the web). So a configured agent's task, whose files must stay in its own
//! folders, and an ultra run, whose lead's sub-agents are counted from the CLI's stream, run
//! on the agent CLI.

use std::collections::{HashSet, VecDeque};
use std::fmt;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use futures_util::future::BoxFuture;
use serde_json::{Value, json};

use super::protocol::{self, Heard, Rpc};
use crate::services::claude::worker::{AgentWorker, DENY, WORKER_RULES};
use crate::services::claude::{CliPipes, CliSpawner, Launch, SpawnError};

/// What a kept session id of an ACP worker starts with.
pub const SESSION_PREFIX: &str = "acp:";

/// The argument that answers every permission request inside the agent: never a worker's.
pub const SKIP_PERMISSIONS: &str = "--dangerously-skip-permissions";

/// How long the agent gets to start the session (initialize, then resume or new, the model).
const START_WITHIN: Duration = Duration::from_secs(120);

/// How long a step waits for the gate before it is refused (as the CLI's hook does).
const GATE_WITHIN: Duration = Duration::from_secs(50);

/// How long a stopped run waits for the agent to end its turn before it is ended.
const CANCEL_GRACE: Duration = Duration::from_secs(10);

/// The most characters of a tool's result kept in the run's steps.
const RESULT_CHARS: usize = 4000;

/// The most follow-up prompts a run sends to say what was held back.
const FOLLOW_UPS: usize = 3;

/// What the gate says when it can't be asked in time.
const GATE_DOWN: &str = "The server didn't answer the gate; wait a minute and try again.";

/// What an ACP worker is told about refusals, after [`WORKER_RULES`].
const ACP_RULES: &str = "A tool call the server refuses fails with no reason given: it was \
held back (an outward step waits for the owner's OK, which the server asks them for itself; a \
tool or folder that isn't yours). Don't retry it or work around it: carry on with the rest, \
and say in task_note what was held back.";

/// The agent's own tools that only plan or report, run without asking the gate.
const PLANNING: [&str; 4] = [
    "exit_plan_mode",
    "update_steps",
    "task_boundary",
    "notify_user",
];

/// The session id an ACP worker's kept `session` names, when it is one.
#[must_use]
pub fn acp_session(kept: &str) -> Option<&str> {
    kept.strip_prefix(SESSION_PREFIX)
        .filter(|id| !id.is_empty())
}

/// How workers run on the ACP agent.
#[derive(Clone, Debug)]
pub struct AcpWorkerConfig {
    /// Its program (`agy`, or a path).
    pub command: PathBuf,
    /// Its arguments ([`SKIP_PERMISSIONS`] among them is left out).
    pub args: Vec<String>,
    /// The ACP agent's models (the first is the default for a task on it that names none).
    pub models: Vec<String>,
    /// The model workers run on when their task names none and no setting chooses: one of
    /// [`Self::models`] when workers run on the ACP agent by default.
    pub worker_model: Option<String>,
    /// The worker endpoint, as the agent reaches it.
    pub mcp_url: String,
    /// Where workers run when their task names no folder; the server's when none.
    pub workdir: Option<PathBuf>,
    /// The workers' permission mode (as the agent CLI's): `bypassPermissions` lets every step
    /// the gate lets through run; any other refuses the agent's steps that ask, but its shell
    /// commands' gate and the server's tools.
    pub permission_mode: Option<String>,
}

impl AcpWorkerConfig {
    /// Whether `model` is the ACP agent's: one of its models, or one of the ACP driver's
    /// families ([`crate::services::providers::runs_on_acp`]).
    #[must_use]
    pub fn runs(&self, model: &str) -> bool {
        crate::services::providers::runs_on_acp(model, &self.models)
    }

    /// Whether the permission mode lets through the steps the gate does.
    #[must_use]
    pub fn open(&self) -> bool {
        crate::services::agent_permissions::resolve(
            &emberhut_api::agent_permissions::AgentPermissionMode::Full,
            self.permission_mode.as_deref(),
        )
        .allows_all()
    }

    /// What the agent runs with for a worker in `folder`: the configured arguments, without
    /// [`SKIP_PERMISSIONS`], and the task's folder in its workspace.
    #[must_use]
    pub fn launch(&self, folder: &std::path::Path) -> Launch {
        let mut args: Vec<String> = self
            .args
            .iter()
            .filter(|arg| arg.as_str() != SKIP_PERMISSIONS)
            .cloned()
            .collect();
        args.push(format!("--add-dir={}", folder.display()));
        Launch {
            program: self.command.clone(),
            args,
            env: Vec::new(),
            env_remove: vec!["CLAUDECODE".to_owned()],
            env_remove_prefixed: Vec::new(),
            cwd: self.workdir.clone(),
            bridge: None,
        }
    }
}

/// The ACP agent the server's workers can run on, and what starts it.
#[derive(Clone)]
pub struct AcpWorkers {
    /// What starts the agent.
    pub spawner: Arc<dyn CliSpawner>,
    /// How it runs.
    pub config: AcpWorkerConfig,
}

impl fmt::Debug for AcpWorkers {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AcpWorkers")
            .field("config", &self.config)
            .finish_non_exhaustive()
    }
}

/// The server's rules a worker's steps go by.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AcpPolicy {
    /// Its outward commands are refused, and each shell command goes through the gate.
    pub deny_outward: bool,
    /// On a configured agent's task: only the file tools (and the shell when its agent allows
    /// one), each through the gate.
    pub agent: Option<AgentWorker>,
    /// The permission mode lets through what the gate does ([`AcpWorkerConfig::open`]).
    pub open: bool,
}

/// The gate before a worker's step: the server's answer to a hook input (`tool_name`,
/// `tool_input`, `tool_use_id`, `cwd`), as `POST /ultra/gate` gives it to the agent CLI.
pub trait WorkerGate: Send + Sync + fmt::Debug {
    /// None lets the step run; otherwise why not.
    fn check(&self, hook: Value) -> BoxFuture<'_, Option<String>>;
}

/// What the server says to a step the agent asks about.
#[derive(Clone, Debug, PartialEq)]
pub enum Verdict {
    /// It runs.
    Allow,
    /// It doesn't, and why.
    Refuse(String),
    /// It runs if the gate lets each of these hook inputs through.
    Gate(Vec<Value>),
}

/// A step the agent asks about, as the server's rules see it.
#[derive(Clone, Debug, PartialEq)]
enum Step {
    /// One of the server's own MCP tools.
    Own,
    /// Another MCP server's tool.
    Foreign(String),
    /// A shell command, and where it runs when it says.
    Shell {
        command: String,
        cwd: Option<String>,
    },
    /// A file tool, as the agent CLI's would be named (`Read`, `Grep`, `Write`, `Edit`), on
    /// these paths.
    Files {
        tool: &'static str,
        paths: Vec<String>,
    },
    /// The agent planning or reporting.
    Planning,
    /// Anything else (the web, a sub-agent, a browser), by its name.
    Other(String),
}

/// The step `call` (a permission request's `toolCall`) is.
fn step_of(call: &Value) -> Step {
    let name = call.get("name").and_then(Value::as_str).unwrap_or_default();
    let kind = call.get("kind").and_then(Value::as_str).unwrap_or_default();
    let input = raw_input(call);
    let server = emberhut_api::mcp::SERVER_NAME;
    if name.starts_with(&format!("mcp_{server}_")) || name.starts_with(&format!("mcp__{server}__"))
    {
        return Step::Own;
    }
    if name.starts_with("mcp_") {
        return Step::Foreign(name.to_owned());
    }
    if PLANNING.contains(&name) || kind == "think" {
        return Step::Planning;
    }
    let field = |keys: &[&str]| {
        keys.iter()
            .find_map(|key| input.get(*key).and_then(Value::as_str))
            .map(str::to_owned)
    };
    if kind == "execute" || name == "run_command" {
        let command = field(&["CommandLine", "command", "Command", "cmd"])
            .or_else(|| call.get("title").and_then(Value::as_str).map(str::to_owned))
            .unwrap_or_default();
        return Step::Shell {
            command,
            cwd: field(&["Cwd", "cwd"]),
        };
    }
    let tool = match (kind, name) {
        ("read", _) | (_, "read_file" | "view_file" | "list_dir") => "Read",
        ("search", _) | (_, "grep_search" | "find_by_name") => "Grep",
        ("edit" | "delete" | "move", _) | (_, "edit_file" | "replace_file_content") => "Edit",
        (_, "write_file" | "write_to_file") => "Write",
        _ => return Step::Other(if name.is_empty() { kind } else { name }.to_owned()),
    };
    let mut paths: Vec<String> = call
        .get("locations")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|location| location.get("path").and_then(Value::as_str))
        .map(str::to_owned)
        .collect();
    for key in [
        "Path",
        "AbsolutePath",
        "DirectoryPath",
        "SearchPath",
        "TargetFile",
        "path",
        "file_path",
    ] {
        if let Some(path) = input.get(key).and_then(Value::as_str)
            && !paths.iter().any(|known| known == path)
        {
            paths.push(path.to_owned());
        }
    }
    Step::Files { tool, paths }
}

/// A tool call's input as the agent gives it.
fn raw_input(call: &Value) -> Value {
    call.get("rawInput")
        .or_else(|| call.get("args"))
        .cloned()
        .unwrap_or(Value::Null)
}

/// The first of [`DENY`]'s outward commands `command` runs, in any of its parts (`a && b`,
/// `a; b`, `a | b`, `$(a)`), past a leading `sudo`, `env` or variable.
#[must_use]
pub fn outward_denied(command: &str) -> Option<&'static str> {
    command
        .split(['\n', ';', '|', '&', '(', ')', '`', '{', '}'])
        .find_map(|part| {
            let words: Vec<&str> = part
                .split_whitespace()
                .skip_while(|word| {
                    matches!(
                        *word,
                        "sudo" | "env" | "command" | "exec" | "nohup" | "time"
                    ) || (word.contains('=') && !word.starts_with('-'))
                })
                .collect();
            let said = words.join(" ");
            DENY.iter().copied().find(|denied| {
                said == *denied
                    || said
                        .strip_prefix(denied)
                        .is_some_and(|rest| rest.starts_with(' '))
            })
        })
}

/// What the server says to `call` (a permission request's `toolCall`) under `policy`, the
/// session working in `cwd`.
#[must_use]
pub fn verdict(policy: &AcpPolicy, call: &Value, cwd: &str) -> Verdict {
    let id = call
        .get("toolCallId")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let hook = |tool: &str, input: Value, at: Option<&str>| {
        json!({
            "tool_name": tool,
            "tool_input": input,
            "tool_use_id": id,
            "cwd": at.unwrap_or(cwd),
        })
    };
    match step_of(call) {
        Step::Own | Step::Planning => Verdict::Allow,
        Step::Foreign(name) => Verdict::Refuse(format!(
            "{name} is another server's tool: a worker has only its own server's."
        )),
        Step::Shell { command, cwd: at } => {
            if policy.agent.is_some_and(|agent| !agent.shell) {
                return Verdict::Refuse("This agent's workers run no shell commands.".to_owned());
            }
            if policy.deny_outward
                && policy.agent.is_none()
                && let Some(denied) = outward_denied(&command)
            {
                return Verdict::Refuse(format!(
                    "`{denied}` is an outward step this task's request doesn't cover: prepare \
                     it and ask with task_ask."
                ));
            }
            if policy.agent.is_none() && !policy.open {
                return Verdict::Refuse(
                    "This server's workers run no shell commands that have to ask.".to_owned(),
                );
            }
            if policy.agent.is_some() || policy.deny_outward {
                Verdict::Gate(vec![hook(
                    "Bash",
                    json!({ "command": command }),
                    at.as_deref(),
                )])
            } else {
                Verdict::Allow
            }
        }
        Step::Files { tool, paths } => {
            if policy.agent.is_none() {
                return if policy.open {
                    Verdict::Allow
                } else {
                    Verdict::Refuse(format!(
                        "This server's workers don't use {tool} where it has to ask."
                    ))
                };
            }
            if paths.is_empty() {
                return Verdict::Refuse(format!(
                    "{tool} names no file: an agent's worker works only in its own folders."
                ));
            }
            Verdict::Gate(
                paths
                    .into_iter()
                    .map(|path| {
                        let input = if tool == "Grep" {
                            json!({ "pattern": ".", "path": path })
                        } else {
                            json!({ "file_path": path })
                        };
                        hook(tool, input, None)
                    })
                    .collect(),
            )
        }
        Step::Other(name) => {
            if policy.agent.is_none() && policy.open {
                Verdict::Allow
            } else {
                Verdict::Refuse(format!("{name} is not a tool this worker runs."))
            }
        }
    }
}

/// One worker run to start on the ACP agent.
#[derive(Clone, Debug)]
pub struct AcpRun {
    /// The brief: the session's prompt.
    pub brief: String,
    /// The ACP session to resume (its id, without [`SESSION_PREFIX`]).
    pub resume: Option<String>,
    /// The model; the agent's default when none.
    pub model: Option<String>,
    /// The task's folder.
    pub folder: PathBuf,
    /// The worker's token for the worker endpoint.
    pub token: String,
    /// The rules its steps go by.
    pub policy: AcpPolicy,
}

/// Where the session's start is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Phase {
    Initializing(u64),
    Opening { request: u64, resuming: bool },
    Choosing(u64),
    Prompting(u64),
    Ended,
}

/// A worker's run on the ACP agent: its steps as the agent CLI's stream-json lines.
pub struct AcpWorkerSession {
    pipes: CliPipes,
    rpc: Rpc,
    phase: Phase,
    run: AcpRun,
    mcp_url: String,
    cwd: String,
    gate: Arc<dyn WorkerGate>,
    session: Option<String>,
    /// Lines written and not yet read.
    queue: VecDeque<String>,
    /// The words since the last tool call.
    text: String,
    /// The last words written: the run's answer.
    answer: String,
    /// The tool calls whose end has not been written.
    open_calls: HashSet<String>,
    /// The steps held back in the turn under way: what each was and why.
    held: Vec<String>,
    /// The follow-up prompts sent so far.
    follow_ups: usize,
    started: tokio::time::Instant,
}

impl fmt::Debug for AcpWorkerSession {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AcpWorkerSession")
            .field("session", &self.session)
            .field("phase", &self.phase)
            .finish_non_exhaustive()
    }
}

impl AcpWorkerSession {
    /// Starts the agent for `run` on `workers`, its steps asked of `gate`; the session itself
    /// starts as its lines are read.
    ///
    /// # Errors
    ///
    /// [`SpawnError`] when the agent could not start.
    pub fn start(
        workers: &AcpWorkers,
        run: AcpRun,
        gate: Arc<dyn WorkerGate>,
    ) -> Result<Self, SpawnError> {
        let launch = workers.config.launch(&run.folder);
        let cwd = launch
            .cwd
            .as_ref()
            .map_or_else(|| ".".to_owned(), |dir| dir.display().to_string());
        let pipes = workers.spawner.spawn(&launch)?;
        let mut rpc = Rpc::default();
        let phase = rpc
            .request(&pipes, "initialize", &protocol::initialize())
            .map_or(Phase::Ended, Phase::Initializing);
        let mut session = Self {
            pipes,
            rpc,
            phase,
            run,
            mcp_url: workers.config.mcp_url.clone(),
            cwd,
            gate,
            session: None,
            queue: VecDeque::new(),
            text: String::new(),
            answer: String::new(),
            open_calls: HashSet::new(),
            held: Vec::new(),
            follow_ups: 0,
            started: tokio::time::Instant::now(),
        };
        if session.phase == Phase::Ended {
            session.fail("it ended before it was set up");
        }
        Ok(session)
    }

    /// The next line of its run, as the agent CLI's stream-json; none once it has ended. A
    /// permission it asks for is answered as it passes.
    pub async fn line(&mut self) -> Option<String> {
        loop {
            if let Some(line) = self.queue.pop_front() {
                return Some(line);
            }
            if self.phase == Phase::Ended {
                return None;
            }
            let heard = if matches!(self.phase, Phase::Prompting(_)) {
                self.pipes.output.recv().await
            } else if let Ok(heard) =
                tokio::time::timeout_at(self.started + START_WITHIN, self.pipes.output.recv()).await
            {
                heard
            } else {
                self.fail("it didn't start in time");
                continue;
            };
            match heard {
                Some(line) => self.take(&line).await,
                None => self.fail("it stopped answering"),
            }
        }
    }

    /// Stops it: a turn under way is cancelled and given a few seconds to end, then the
    /// agent's process group is ended. Resolves once it has exited.
    pub async fn close(mut self) {
        if let Phase::Prompting(request) = self.phase
            && let Some(id) = self.session.clone()
            && self.pipes.send(protocol::cancel(&id))
        {
            let ended = tokio::time::timeout(CANCEL_GRACE, async {
                while let Some(line) = self.pipes.output.recv().await {
                    match protocol::hear(&line) {
                        Heard::Response { id, .. } if id == request => return,
                        Heard::Request { id, method, params } => {
                            let answer = if method == "session/request_permission" {
                                protocol::permission(&id, &params, false)
                            } else {
                                protocol::not_offered(&method, &id)
                            };
                            let _sent = self.pipes.send(answer.to_string());
                        }
                        _ => {}
                    }
                }
            })
            .await;
            if ended.is_err() {
                tracing::info!(session = %id, "the ACP worker didn't end its stopped turn in time");
            }
        }
        self.phase = Phase::Ended;
        self.pipes.close().await;
    }

    /// Takes one line from the agent.
    async fn take(&mut self, line: &str) {
        match protocol::hear(line) {
            Heard::Request { id, method, params } if method == "session/request_permission" => {
                let held = self.decide(&params).await;
                let answer = protocol::permission(&id, &params, held.is_none());
                if !self.pipes.send(answer.to_string()) {
                    tracing::debug!("the ACP worker was gone before its permission was answered");
                }
                if let Some(why) = held {
                    let call = params
                        .pointer("/toolCall/toolCallId")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_owned();
                    tracing::info!(%why, "a step of an ACP worker was held back");
                    self.held.push(format!("{}: {why}", step_title(&params)));
                    self.open_calls.remove(&call);
                    self.queue
                        .push_back(tool_result(&call, &format!("Held back: {why}"), true));
                }
            }
            Heard::Request { id, method, .. } => {
                if !self
                    .pipes
                    .send(protocol::not_offered(&method, &id).to_string())
                {
                    tracing::debug!(
                        method,
                        "the ACP worker was gone before its request was answered"
                    );
                }
            }
            Heard::Response { id, result } => self.answered(id, result),
            Heard::Update(update) => self.update(&update),
            Heard::Other => {}
        }
    }

    /// The server's answer to a permission request: none lets it run, otherwise why not.
    async fn decide(&self, params: &Value) -> Option<String> {
        let call = params.get("toolCall").cloned().unwrap_or(Value::Null);
        match verdict(&self.run.policy, &call, &self.cwd) {
            Verdict::Allow => None,
            Verdict::Refuse(why) => Some(why),
            Verdict::Gate(hooks) => {
                for hook in hooks {
                    match tokio::time::timeout(GATE_WITHIN, self.gate.check(hook)).await {
                        Ok(None) => {}
                        Ok(Some(why)) => return Some(why),
                        Err(_) => return Some(GATE_DOWN.to_owned()),
                    }
                }
                None
            }
        }
    }

    /// The agent answered the server's request `id`: the session's start goes on, or its run
    /// ends.
    fn answered(&mut self, id: u64, result: Result<Value, String>) {
        match self.phase {
            Phase::Initializing(request) if request == id => match result {
                Ok(_) => self.open(self.run.resume.is_some()),
                Err(message) => self.fail(&format!("it couldn't start ({message})")),
            },
            Phase::Opening { request, resuming } if request == id => match result {
                Ok(made) => {
                    let id = if resuming {
                        self.run.resume.clone()
                    } else {
                        made.get("sessionId")
                            .and_then(Value::as_str)
                            .map(str::to_owned)
                    };
                    let Some(id) = id else {
                        self.fail("it gave no session id");
                        return;
                    };
                    self.queue.push_back(
                        json!({
                            "type": "system",
                            "subtype": "init",
                            "session_id": format!("{SESSION_PREFIX}{id}"),
                            "model": self.run.model,
                            "engine": "acp",
                        })
                        .to_string(),
                    );
                    self.session = Some(id.clone());
                    match self.run.model.clone() {
                        Some(model) => {
                            let params = json!({ "sessionId": id, "modelId": model });
                            self.phase = self
                                .rpc
                                .request(&self.pipes, "session/set_model", &params)
                                .map_or(Phase::Ended, Phase::Choosing);
                        }
                        None => self.prompt(),
                    }
                    if self.phase == Phase::Ended {
                        self.fail("it stopped answering");
                    }
                }
                Err(message) if resuming => {
                    tracing::info!(%message, "the ACP worker's session wasn't resumed: a new one");
                    self.run.brief = format!(
                        "(Your earlier session couldn't be resumed: read your task with the task \
                         tool first.)\n\n{}",
                        self.run.brief
                    );
                    self.open(false);
                }
                Err(message) => self.fail(&format!("it couldn't open a session ({message})")),
            },
            Phase::Choosing(request) if request == id => match result {
                Ok(_) => self.prompt(),
                Err(message) => self.fail(&format!(
                    "it couldn't run on {} ({message})",
                    self.run.model.as_deref().unwrap_or("its model")
                )),
            },
            Phase::Prompting(request) if request == id => {
                self.flush();
                match result {
                    Ok(done) => {
                        let stop = done.get("stopReason").and_then(Value::as_str);
                        if matches!(stop, None | Some("end_turn"))
                            && !self.held.is_empty()
                            && self.follow_ups < FOLLOW_UPS
                        {
                            self.follow_up();
                        } else {
                            self.end(&done);
                        }
                    }
                    Err(message) => self.fail(&message),
                }
            }
            _ => {}
        }
    }

    /// Asks for the session: the kept one resumed, or a new one.
    fn open(&mut self, resuming: bool) {
        let servers = protocol::mcp_servers(&self.mcp_url, Some(&self.run.token));
        let meta = protocol::system_prompt(&format!("{WORKER_RULES}\n\n{ACP_RULES}"));
        let (method, params) = match (&self.run.resume, resuming) {
            (Some(kept), true) => (
                "session/resume",
                json!({ "sessionId": kept, "cwd": self.cwd, "mcpServers": servers, "_meta": meta }),
            ),
            _ => (
                "session/new",
                json!({ "cwd": self.cwd, "mcpServers": servers, "_meta": meta }),
            ),
        };
        match self.rpc.request(&self.pipes, method, &params) {
            Some(request) => self.phase = Phase::Opening { request, resuming },
            None => self.fail("it stopped answering"),
        }
    }

    /// Sends the brief.
    fn prompt(&mut self) {
        let Some(id) = self.session.clone() else {
            self.fail("it gave no session id");
            return;
        };
        let params = json!({
            "sessionId": id,
            "prompt": [{ "type": "text", "text": self.run.brief }],
        });
        match self.rpc.request(&self.pipes, "session/prompt", &params) {
            Some(request) => self.phase = Phase::Prompting(request),
            None => self.fail("it stopped answering"),
        }
    }

    /// The turn ended after the server held steps back: the agent ends its turn at a refusal,
    /// without its reason, so the same session is told what was held back and why, to carry
    /// on with the rest.
    fn follow_up(&mut self) {
        let held: Vec<String> = self
            .held
            .drain(..)
            .map(|step| format!("- {step}"))
            .collect();
        self.follow_ups += 1;
        self.run.brief = format!(
            "The server held back these steps, so they didn't run:\n{}\n\nDon't retry them or \
             work around them. Carry on with the rest of your task, then finish with task_done \
             or task_ask (for an outward step, prepare it and ask). If you finished already, \
             stop here.",
            held.join("\n")
        );
        self.prompt();
    }

    /// The prompt ended (`done`, its result): the run's `result` line.
    fn end(&mut self, done: &Value) {
        let stop = done
            .get("stopReason")
            .and_then(Value::as_str)
            .unwrap_or("end_turn");
        let usage = done.get("usage").cloned().unwrap_or(Value::Null);
        let line = if stop == "end_turn" {
            json!({
                "type": "result",
                "subtype": "success",
                "is_error": false,
                "result": self.answer,
                "session_id": self.kept_id(),
                "stop_reason": stop,
                "usage": usage,
            })
        } else {
            let why = match stop {
                "cancelled" => "it was stopped".to_owned(),
                "max_tokens" => "it reached its output limit".to_owned(),
                "max_turn_requests" => "it reached its limit of steps".to_owned(),
                "refusal" => "the model refused to carry on".to_owned(),
                other => format!("it stopped ({other})"),
            };
            json!({
                "type": "result",
                "subtype": "error_during_execution",
                "is_error": true,
                "errors": [why],
                "session_id": self.kept_id(),
                "stop_reason": stop,
                "usage": usage,
            })
        };
        self.queue.push_back(line.to_string());
        self.phase = Phase::Ended;
    }

    /// The run fails (`why`, in a few words): its `result` line says so.
    fn fail(&mut self, why: &str) {
        self.flush();
        self.queue.push_back(
            json!({
                "type": "result",
                "subtype": "error_during_execution",
                "is_error": true,
                "errors": [format!("The ACP agent failed: {why}")],
                "session_id": self.kept_id(),
            })
            .to_string(),
        );
        self.phase = Phase::Ended;
    }

    fn kept_id(&self) -> Value {
        self.session.as_ref().map_or(Value::Null, |id| {
            Value::String(format!("{SESSION_PREFIX}{id}"))
        })
    }

    /// Writes the words since the last tool call as an assistant message.
    fn flush(&mut self) {
        let words = self.text.trim();
        if !words.is_empty() {
            self.answer = words.to_owned();
            self.queue.push_back(
                json!({
                    "type": "assistant",
                    "message": { "role": "assistant", "content": [{ "type": "text", "text": words }] },
                    "session_id": self.kept_id(),
                })
                .to_string(),
            );
        }
        self.text.clear();
    }

    /// Takes one `session/update` into the run's lines.
    fn update(&mut self, update: &Value) {
        match update.get("sessionUpdate").and_then(Value::as_str) {
            Some("agent_message_chunk") => {
                if let Some(text) = update
                    .get("content")
                    .filter(|content| content.get("type").and_then(Value::as_str) == Some("text"))
                    .and_then(|content| content.get("text"))
                    .and_then(Value::as_str)
                {
                    self.text.push_str(text);
                }
            }
            Some("tool_call") => {
                self.flush();
                let id = update
                    .get("toolCallId")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned();
                if !self.open_calls.insert(id.clone()) {
                    return;
                }
                let (name, input) = tool_view(update);
                self.queue.push_back(
                    json!({
                        "type": "assistant",
                        "message": { "role": "assistant", "content": [{
                            "type": "tool_use", "id": id, "name": name, "input": input,
                        }] },
                        "session_id": self.kept_id(),
                    })
                    .to_string(),
                );
                self.finished(update);
            }
            Some("tool_call_update") => self.finished(update),
            _ => {}
        }
    }

    /// A tool call's update: when it ended, what came of it.
    fn finished(&mut self, update: &Value) {
        let status = update.get("status").and_then(Value::as_str);
        if !matches!(status, Some("completed" | "failed")) {
            return;
        }
        let id = update
            .get("toolCallId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        if !self.open_calls.remove(&id) {
            return;
        }
        let text = result_text(update);
        self.queue
            .push_back(tool_result(&id, &text, status == Some("failed")));
    }
}

/// What a permission request's step is, in a few words: its command, or its title.
fn step_title(params: &Value) -> String {
    let call = params.get("toolCall").unwrap_or(&Value::Null);
    let said = match step_of(call) {
        Step::Shell { command, .. } if !command.is_empty() => command,
        _ => call
            .get("title")
            .or_else(|| call.get("name"))
            .and_then(Value::as_str)
            .unwrap_or("a step")
            .to_owned(),
    };
    format!("`{}`", said.chars().take(200).collect::<String>())
}

/// A tool call's end, as the agent CLI's stream writes it.
fn tool_result(id: &str, text: &str, failed: bool) -> String {
    let text: String = text.chars().take(RESULT_CHARS).collect();
    json!({
        "type": "user",
        "message": { "role": "user", "content": [{
            "type": "tool_result", "tool_use_id": id, "content": text, "is_error": failed,
        }] },
    })
    .to_string()
}

/// What a tool call's update says came of it.
fn result_text(update: &Value) -> String {
    if let Some(output) = update
        .get("rawOutput")
        .and_then(|raw| raw.get("output").or_else(|| raw.get("content")))
        .and_then(Value::as_str)
        .filter(|output| !output.trim().is_empty())
    {
        return output.to_owned();
    }
    update
        .get("content")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|item| item.pointer("/content/text").and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join("\n")
}

/// A tool call as the agent CLI's would read, for the run's steps and live status: a shell
/// command is `Bash`, a file tool `Read`, `Grep`, `Write` or `Edit`, the server's own tools
/// `mcp__<server>__<tool>`; any other keeps its name.
fn tool_view(call: &Value) -> (String, Value) {
    let input = raw_input(call);
    let summary = input.get("toolSummary").cloned().unwrap_or(Value::Null);
    let name = call.get("name").and_then(Value::as_str).unwrap_or_default();
    let server = emberhut_api::mcp::SERVER_NAME;
    if let Some(tool) = name.strip_prefix(&format!("mcp_{server}_")) {
        return (format!("mcp__{server}__{tool}"), input);
    }
    match step_of(call) {
        Step::Shell { command, .. } => (
            "Bash".to_owned(),
            json!({ "command": command, "description": summary }),
        ),
        Step::Files { tool, paths } => {
            let path = paths.into_iter().next().unwrap_or_default();
            let input = if tool == "Grep" {
                json!({ "path": path, "description": summary })
            } else {
                json!({ "file_path": path })
            };
            (tool.to_owned(), input)
        }
        _ if name.is_empty() => (
            call.get("title")
                .and_then(Value::as_str)
                .unwrap_or("a tool")
                .to_owned(),
            input,
        ),
        _ => (name.to_owned(), input),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const OWNER: AcpPolicy = AcpPolicy {
        deny_outward: true,
        agent: None,
        open: true,
    };

    fn shell(command: &str) -> Value {
        json!({
            "toolCallId": "call_1", "name": "run_command", "kind": "execute", "title": command,
            "rawInput": { "CommandLine": command, "toolSummary": "a step" },
        })
    }

    fn file(name: &str, kind: &str, path: &str) -> Value {
        json!({
            "toolCallId": "call_2", "name": name, "kind": kind,
            "locations": [{ "path": path }], "rawInput": { "Path": path },
        })
    }

    #[test]
    fn outward_commands_are_found_in_any_part() {
        assert_eq!(outward_denied("git push origin main"), Some("git push"));
        assert_eq!(outward_denied("cd /x && git push"), Some("git push"));
        assert_eq!(
            outward_denied("echo hi; gh pr merge 3"),
            Some("gh pr merge")
        );
        assert_eq!(
            outward_denied("FOO=1 sudo gh pr create -t x"),
            Some("gh pr create")
        );
        assert_eq!(outward_denied("echo $(gh api /user)"), Some("gh api"));
        assert_eq!(outward_denied("git pushy"), None);
        assert_eq!(outward_denied("git status && gh pr view 3"), None);
        assert_eq!(outward_denied("echo 'git log'"), None);
    }

    #[test]
    fn an_outward_command_is_refused_and_another_goes_through_the_gate() {
        let Verdict::Refuse(why) = verdict(&OWNER, &shell("git push origin main"), "/work") else {
            panic!("a push isn't refused");
        };
        assert!(why.contains("git push"), "{why}");
        let Verdict::Gate(hooks) = verdict(&OWNER, &shell("cargo test"), "/work") else {
            panic!("a shell command doesn't go through the gate");
        };
        assert_eq!(
            hooks,
            vec![json!({
                "tool_name": "Bash", "tool_input": { "command": "cargo test" },
                "tool_use_id": "call_1", "cwd": "/work",
            })]
        );
    }

    #[test]
    fn a_covered_task_runs_its_commands_ungated() {
        let covered = AcpPolicy {
            deny_outward: false,
            ..OWNER
        };
        assert_eq!(
            verdict(&covered, &shell("git push origin main"), "/w"),
            Verdict::Allow
        );
    }

    #[test]
    fn a_closed_permission_mode_refuses_what_asks_but_the_servers_tools() {
        let closed = AcpPolicy {
            open: false,
            ..OWNER
        };
        assert!(matches!(
            verdict(&closed, &shell("ls"), "/w"),
            Verdict::Refuse(_)
        ));
        assert!(matches!(
            verdict(&closed, &file("read_file", "read", "/etc/hosts"), "/w"),
            Verdict::Refuse(_)
        ));
        let own = json!({ "toolCallId": "c", "name": "mcp_emberhut_task_note", "kind": "other" });
        assert_eq!(verdict(&closed, &own, "/w"), Verdict::Allow);
    }

    #[test]
    fn another_servers_tools_are_refused() {
        let foreign = json!({ "toolCallId": "c", "name": "mcp_github_create_pr", "kind": "other" });
        assert!(matches!(
            verdict(&OWNER, &foreign, "/w"),
            Verdict::Refuse(_)
        ));
    }

    #[test]
    fn an_agents_worker_has_its_file_tools_gated_path_by_path_and_no_shell_unless_allowed() {
        let agent = AcpPolicy {
            deny_outward: true,
            agent: Some(AgentWorker { shell: false }),
            open: true,
        };
        assert!(matches!(
            verdict(&agent, &shell("ls"), "/t"),
            Verdict::Refuse(_)
        ));
        let Verdict::Gate(hooks) =
            verdict(&agent, &file("write_file", "edit", "/elsewhere/x"), "/t")
        else {
            panic!("a file tool isn't gated");
        };
        assert_eq!(hooks[0]["tool_name"], "Edit");
        assert_eq!(
            hooks[0]["tool_input"],
            json!({ "file_path": "/elsewhere/x" })
        );
        let web = json!({ "toolCallId": "c", "name": "search_web", "kind": "fetch" });
        assert!(matches!(verdict(&agent, &web, "/t"), Verdict::Refuse(_)));
        let with_shell = AcpPolicy {
            agent: Some(AgentWorker { shell: true }),
            ..agent
        };
        assert!(matches!(
            verdict(&with_shell, &shell("ls"), "/t"),
            Verdict::Gate(_)
        ));
        // An outward command goes to the gate too, which decides it by the agent's policy.
        assert!(matches!(
            verdict(&with_shell, &shell("git push"), "/t"),
            Verdict::Gate(_)
        ));
    }

    #[test]
    fn the_skip_permissions_argument_never_reaches_a_worker() {
        let config = AcpWorkerConfig {
            command: "agy".into(),
            args: vec!["acp".to_owned(), SKIP_PERMISSIONS.to_owned()],
            models: vec!["gemini-pro-orchestrator-neon".to_owned()],
            worker_model: None,
            mcp_url: "http://127.0.0.1:1/mcp/worker".to_owned(),
            workdir: Some("/srv/work".into()),
            permission_mode: Some("bypassPermissions".to_owned()),
        };
        let launch = config.launch(std::path::Path::new("/work/T-1"));
        assert_eq!(launch.args, vec!["acp", "--add-dir=/work/T-1"]);
        assert!(config.runs("gemini-pro-orchestrator-neon") && config.runs("gemini-4-neon-high"));
        assert!(!config.runs("claude-opus-5-5"));
        assert!(config.open());
    }

    #[test]
    fn tool_calls_read_as_the_clis() {
        assert_eq!(
            tool_view(&shell("cargo test")),
            (
                "Bash".to_owned(),
                json!({ "command": "cargo test", "description": "a step" })
            )
        );
        let own = json!({ "name": "mcp_emberhut_task_note", "rawInput": { "text": "x" } });
        assert_eq!(
            tool_view(&own),
            (
                "mcp__emberhut__task_note".to_owned(),
                json!({ "text": "x" })
            )
        );
        assert_eq!(
            tool_view(&file("read_file", "read", "/a/b.rs")).0,
            "Read".to_owned()
        );
        assert_eq!(acp_session("acp:abc"), Some("abc"));
        assert_eq!(acp_session("abc"), None);
    }
}
