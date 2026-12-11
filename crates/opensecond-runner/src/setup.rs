//! Guided engine setup: the runner checks its machine (`GET /engines/doctor`), and on its
//! server's word installs a missing engine's official command line from a fixed list of
//! recipes, checks it, switches it on without a restart and, for Claude Code, starts its
//! sign-in and hands back the page to finish it on (`POST /engines/setup`,
//! `GET /engines/setup/{id}`).
//!
//! Nothing from the request reaches a shell: the request names an engine and a recipe, and
//! each recipe is a fixed command. One job runs at a time, every step has a time limit, and
//! the output kept is a short tail with links' query strings cut.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use serde_json::{Map, Value, json};
use tokio::io::{AsyncBufReadExt as _, AsyncRead, BufReader};

use crate::accounts::Accounts;
use crate::accounts::list::Provider;
use crate::config::{Config, DEFAULT_ACP_ARGS, find_binary, resolve_existing_command};
use crate::engine::Engine;
use crate::engine::acp::AcpAgent;
use crate::engine::switch::Engines;
use crate::wire::Refused;

/// How long an install may run.
const INSTALL_LIMIT: Duration = Duration::from_mins(6);
/// How long a version check may take.
const VERSION_LIMIT: Duration = Duration::from_secs(20);
/// How long the sign-in command may take to say where to sign in.
const SIGN_IN_LINK_LIMIT: Duration = Duration::from_secs(45);
/// How long a started sign-in waits for the owner.
const SIGN_IN_LIMIT: Duration = Duration::from_mins(10);
/// Lines of output kept.
const TAIL_LINES: usize = 20;
/// Characters kept of one line.
const LINE_CHARS: usize = 200;
/// Finished jobs kept for reading.
const KEPT_JOBS: usize = 8;

/// Claude Code's official installer.
const CLAUDE_SCRIPT: &str = "https://claude.ai/install.sh";
/// Claude Code's official installer on Windows.
const CLAUDE_SCRIPT_WINDOWS: &str = "https://claude.ai/install.ps1";
/// Gemini's command line official installer.
const ACP_SCRIPT: &str = "https://antigravity.google/cli/install.sh";
/// Gemini's command line official installer on Windows.
const ACP_SCRIPT_WINDOWS: &str = "https://antigravity.google/cli/install.ps1";

/// An engine setup can install.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SetupEngine {
    /// Gemini's command line (`agy`).
    Acp,
    /// Claude Code (`claude`).
    Claude,
}

impl SetupEngine {
    fn parse(word: &str) -> Option<Self> {
        match word {
            "acp" => Some(Self::Acp),
            "claude" => Some(Self::Claude),
            _ => None,
        }
    }

    const fn word(self) -> &'static str {
        match self {
            Self::Acp => "acp",
            Self::Claude => "claude",
        }
    }

    const fn binary(self) -> &'static str {
        match self {
            Self::Acp => "agy",
            Self::Claude => "claude",
        }
    }
}

/// A way to install an engine: each is one fixed command.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Recipe {
    /// The engine's official install script.
    OfficialScript,
    /// `npm install -g` of the engine's official package (Claude Code only).
    NpmGlobal,
    /// Nothing to install: it is there (sign-in and checks only).
    None,
}

impl Recipe {
    fn parse(word: &str) -> Option<Self> {
        match word {
            "official_script" => Some(Self::OfficialScript),
            "npm_global" => Some(Self::NpmGlobal),
            "none" => Some(Self::None),
            _ => None,
        }
    }
}

/// The program and arguments `recipe` runs for `engine` here; none when it has none.
#[must_use]
pub fn recipe_command(engine: SetupEngine, recipe: Recipe) -> Option<(String, Vec<String>)> {
    let windows = cfg!(windows);
    let script = |unix: &str, windows_url: &str, extra: &str| {
        if windows {
            (
                "powershell".to_owned(),
                vec![
                    "-NoProfile".to_owned(),
                    "-ExecutionPolicy".to_owned(),
                    "Bypass".to_owned(),
                    "-Command".to_owned(),
                    format!("irm {windows_url} | iex"),
                ],
            )
        } else {
            (
                "bash".to_owned(),
                vec![
                    "-c".to_owned(),
                    format!("set -o pipefail; curl -fsSL {unix} | bash{extra}"),
                ],
            )
        }
    };
    match (engine, recipe) {
        (SetupEngine::Claude, Recipe::OfficialScript) => {
            Some(script(CLAUDE_SCRIPT, CLAUDE_SCRIPT_WINDOWS, ""))
        }
        (SetupEngine::Acp, Recipe::OfficialScript) => Some(script(
            ACP_SCRIPT,
            ACP_SCRIPT_WINDOWS,
            " -s -- --dir \"$HOME/.local/bin\"",
        )),
        (SetupEngine::Claude, Recipe::NpmGlobal) => Some((
            "npm".to_owned(),
            vec![
                "install".to_owned(),
                "-g".to_owned(),
                "@anthropic-ai/claude-code".to_owned(),
            ],
        )),
        (SetupEngine::Acp, Recipe::NpmGlobal) | (_, Recipe::None) => None,
    }
}

fn process_env(key: &str) -> Option<String> {
    std::env::var(key).ok()
}

/// The machine as setup sees it: system, folders on `PATH`, the tools the recipes need, and
/// each engine's binary and version.
pub async fn doctor(config: &Config, engines: &Engines) -> Value {
    let user = config.user.clone();
    let path_dirs: Vec<String> = std::env::var_os("PATH").map_or_else(Vec::new, |p| {
        std::env::split_paths(&p)
            .map(|d| d.display().to_string())
            .take(40)
            .collect()
    });
    let mut tools = Map::new();
    for tool in ["curl", "bash", "npm", "node", "powershell", "brew"] {
        tools.insert(
            tool.to_owned(),
            Value::Bool(find_binary(tool, &user, &process_env).is_some()),
        );
    }
    let claude = resolve_existing_command(&config.agent_command, &user, &process_env);
    let acp = config
        .acp
        .as_ref()
        .and_then(|a| resolve_existing_command(&a.command, &user, &process_env))
        .or_else(|| find_binary("agy", &user, &process_env));
    json!({
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "path": path_dirs,
        "tools": tools,
        "engines": {
            "claude": engine_look(claude.as_deref()).await,
            "acp": {
                "enabled": engines.has_acp(),
                "disabled": config.acp_disabled,
                "found": engine_look(acp.as_deref()).await,
            },
        },
    })
}

async fn engine_look(path: Option<&Path>) -> Value {
    match path {
        Some(p) => json!({
            "installed": true,
            "path": p.display().to_string(),
            "version": version_of(p).await,
        }),
        None => json!({ "installed": false }),
    }
}

/// `binary --version`'s first line, within its limit.
async fn version_of(binary: &Path) -> Option<String> {
    let run = tokio::process::Command::new(binary)
        .arg("--version")
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(VERSION_LIMIT, run).await.ok()?.ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .chain(String::from_utf8_lossy(&out.stderr).lines())
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(|l| clip(l, 80))
}

fn clip(line: &str, max: usize) -> String {
    line.chars().take(max).collect()
}

/// `line` without terminal colours, and with any link's query string cut, so no token in a
/// link is kept.
fn scrub(line: &str) -> String {
    let mut plain = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            while let Some(&n) = chars.peek() {
                chars.next();
                if n.is_ascii_alphabetic() {
                    break;
                }
            }
            continue;
        }
        plain.push(c);
    }
    let words: Vec<String> = plain
        .split(' ')
        .map(|w| {
            if w.starts_with("http://") || w.starts_with("https://") {
                w.split(['?', '#']).next().unwrap_or(w).to_owned()
            } else {
                w.to_owned()
            }
        })
        .collect();
    clip(words.join(" ").trim(), LINE_CHARS)
}

/// The first `https://` link in `line`, whole.
fn link_in(line: &str) -> Option<String> {
    let start = line.find("https://")?;
    let found: String = line[start..]
        .chars()
        .take_while(|c| !c.is_whitespace() && *c != '"' && *c != '\'' && *c != '>')
        .collect();
    (found.len() > "https://".len()).then_some(found)
}

/// Where a job is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    Installing,
    Configuring,
    Verifying,
    SigningIn,
    Done,
    Failed,
}

impl Phase {
    const fn word(self) -> &'static str {
        match self {
            Self::Installing => "installing",
            Self::Configuring => "configuring",
            Self::Verifying => "verifying",
            Self::SigningIn => "signing_in",
            Self::Done => "done",
            Self::Failed => "failed",
        }
    }
}

#[derive(Debug, Clone)]
struct Job {
    id: String,
    engine: SetupEngine,
    phase: Phase,
    tail: Vec<String>,
    path: Option<String>,
    version: Option<String>,
    sign_in_url: Option<String>,
    signed_in: Option<bool>,
    error: Option<String>,
}

impl Job {
    fn view(&self) -> Value {
        json!({
            "id": self.id,
            "engine": self.engine.word(),
            "phase": self.phase.word(),
            "output": self.tail,
            "path": self.path,
            "version": self.version,
            "signInUrl": self.sign_in_url,
            "signedIn": self.signed_in,
            "error": self.error,
        })
    }
}

/// The runner's setup jobs.
#[derive(Debug, Default)]
pub struct EngineSetup {
    jobs: Mutex<Vec<Arc<Mutex<Job>>>>,
}

/// What a job needs from the runner.
#[derive(Debug, Clone)]
pub struct SetupParts {
    /// The settings.
    pub config: Arc<Config>,
    /// The engines, to switch Gemini's on.
    pub engines: Engines,
    /// The accounts, for Claude's sign-in.
    pub accounts: Arc<Accounts>,
}

impl EngineSetup {
    /// Starts setting up the engine `body` names with its recipe; the job's view.
    ///
    /// # Errors
    /// An unknown engine or recipe, a recipe with no command here, or a job running already.
    pub fn start(&self, parts: SetupParts, body: &Map<String, Value>) -> Result<Value, Refused> {
        let engine = body
            .get("engine")
            .and_then(Value::as_str)
            .and_then(SetupEngine::parse)
            .ok_or_else(|| Refused::bad("engine must be acp or claude"))?;
        let recipe = body
            .get("recipe")
            .and_then(Value::as_str)
            .map_or(Some(Recipe::OfficialScript), Recipe::parse)
            .ok_or_else(|| Refused::bad("unknown recipe"))?;
        if recipe != Recipe::None && recipe_command(engine, recipe).is_none() {
            return Err(Refused::bad("that recipe doesn't install this engine"));
        }
        if engine == SetupEngine::Acp && parts.config.acp_disabled {
            return Err(Refused::bad(
                "Gemini is turned off in this device's settings",
            ));
        }
        let mut jobs = self.jobs.lock().unwrap_or_else(PoisonError::into_inner);
        if jobs.iter().any(|j| {
            !matches!(
                j.lock().unwrap_or_else(PoisonError::into_inner).phase,
                Phase::Done | Phase::Failed
            )
        }) {
            return Err(Refused::new(409, "a setup is running already"));
        }
        let job = Arc::new(Mutex::new(Job {
            id: job_id(),
            engine,
            phase: Phase::Installing,
            tail: Vec::new(),
            path: None,
            version: None,
            sign_in_url: None,
            signed_in: None,
            error: None,
        }));
        jobs.push(Arc::clone(&job));
        let excess = jobs.len().saturating_sub(KEPT_JOBS);
        jobs.drain(..excess);
        drop(jobs);
        let view = job.lock().unwrap_or_else(PoisonError::into_inner).view();
        tokio::spawn(run(parts, job, recipe));
        Ok(view)
    }

    /// The job `id`'s view.
    #[must_use]
    pub fn job(&self, id: &str) -> Option<Value> {
        self.jobs
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .iter()
            .map(|j| j.lock().unwrap_or_else(PoisonError::into_inner))
            .find(|j| j.id == id)
            .map(|j| j.view())
    }
}

fn job_id() -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut b = [0u8; 8];
    if getrandom::getrandom(&mut b).is_err() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.subsec_nanos());
        b[..4].copy_from_slice(&nanos.to_le_bytes());
    }
    let mut id = String::from("s-");
    for x in b {
        id.push(char::from(HEX[usize::from(x >> 4)]));
        id.push(char::from(HEX[usize::from(x & 0x0f)]));
    }
    id
}

fn update(job: &Mutex<Job>, f: impl FnOnce(&mut Job)) {
    f(&mut job.lock().unwrap_or_else(PoisonError::into_inner));
}

fn fail(job: &Mutex<Job>, why: impl Into<String>) {
    update(job, |j| {
        j.phase = Phase::Failed;
        j.error = Some(why.into());
    });
}

async fn run(parts: SetupParts, job: Arc<Mutex<Job>>, recipe: Recipe) {
    let engine = job.lock().unwrap_or_else(PoisonError::into_inner).engine;
    if let Some((program, args)) = recipe_command(engine, recipe) {
        match install(&program, &args, &job).await {
            Ok(()) => {}
            Err(why) => return fail(&job, why),
        }
    }
    update(&job, |j| j.phase = Phase::Configuring);
    let user = parts.config.user.clone();
    let found = match engine {
        SetupEngine::Claude => {
            resolve_existing_command(&parts.config.agent_command, &user, &process_env)
                .or_else(|| find_binary("claude", &user, &process_env))
        }
        SetupEngine::Acp => find_binary(engine.binary(), &user, &process_env),
    };
    let Some(path) = found else {
        return fail(
            &job,
            format!("{} wasn't found after installing it", engine.binary()),
        );
    };
    update(&job, |j| j.path = Some(path.display().to_string()));
    if engine == SetupEngine::Acp {
        let args: Vec<String> = parts.config.acp.as_ref().map_or_else(
            || DEFAULT_ACP_ARGS.iter().map(|a| (*a).to_owned()).collect(),
            |a| a.args.clone(),
        );
        let agent: Arc<dyn Engine> = Arc::new(AcpAgent::new(path.clone(), args));
        parts.engines.enable_acp(agent, path.display().to_string());
    }
    update(&job, |j| j.phase = Phase::Verifying);
    let Some(version) = version_of(&path).await else {
        return fail(
            &job,
            format!("{} didn't answer its version check", engine.binary()),
        );
    };
    update(&job, |j| j.version = Some(version));
    if engine == SetupEngine::Claude {
        sign_in_claude(&parts, &path, &job).await;
        return;
    }
    update(&job, |j| j.phase = Phase::Done);
}

/// Runs the install command, keeping a short tail of its output, within its limit.
async fn install(program: &str, args: &[String], job: &Mutex<Job>) -> Result<(), String> {
    let mut child = tokio::process::Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("couldn't start {program}: {e}"))?;
    let out = child.stdout.take();
    let err = child.stderr.take();
    let read = async {
        tokio::join!(keep_tail(out, job), keep_tail(err, job));
        child.wait().await
    };
    match tokio::time::timeout(INSTALL_LIMIT, read).await {
        Ok(Ok(status)) if status.success() => Ok(()),
        Ok(Ok(status)) => Err(format!("the installer stopped ({status})")),
        Ok(Err(e)) => Err(format!("the installer failed: {e}")),
        Err(_) => Err(format!(
            "the installer took longer than {} minutes",
            INSTALL_LIMIT.as_secs() / 60
        )),
    }
}

async fn keep_tail(stream: Option<impl AsyncRead + Unpin>, job: &Mutex<Job>) {
    let Some(stream) = stream else { return };
    let mut lines = BufReader::new(stream).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let line = scrub(&line);
        if line.is_empty() {
            continue;
        }
        update(job, |j| {
            j.tail.push(line);
            let excess = j.tail.len().saturating_sub(TAIL_LINES);
            j.tail.drain(..excess);
        });
    }
}

/// Whether the default Claude account (or any enabled one) is signed in.
fn claude_signed_in(accounts: &Accounts) -> bool {
    accounts
        .list()
        .iter()
        .any(|a| a.is_enabled() && a.provider() == Provider::Claude && accounts.logins.logged_in(a))
}

/// Signs Claude Code in when no account is: starts its sign-in, hands back the page to sign in
/// on, and waits (bounded) for the owner to finish there.
async fn sign_in_claude(parts: &SetupParts, path: &Path, job: &Arc<Mutex<Job>>) {
    let accounts = &parts.accounts;
    accounts.logins.refresh(&accounts.list()).await;
    if claude_signed_in(accounts) {
        update(job, |j| {
            j.signed_in = Some(true);
            j.phase = Phase::Done;
        });
        return;
    }
    let account = accounts
        .default_account()
        .and_then(|id| accounts.get(Some(&id)))
        .or_else(|| {
            accounts
                .list()
                .into_iter()
                .find(|a| a.provider() == Provider::Claude)
        });
    let mut cmd = tokio::process::Command::new(path);
    cmd.args(["auth", "login", "--claudeai"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(a) = &account {
        accounts
            .logins
            .prepare_dir(a, parts.config.skills_dir.as_deref());
        let env = accounts
            .logins
            .env_for(a, parts.config.skills_dir.as_deref());
        for k in &env.remove {
            cmd.env_remove(k);
        }
        cmd.envs(env.set.iter().map(|(k, v)| (k.as_str(), v.as_str())));
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return fail(job, format!("couldn't start Claude's sign-in: {e}")),
    };
    update(job, |j| {
        j.phase = Phase::SigningIn;
        j.signed_in = Some(false);
    });
    let (link_tx, link_rx) = tokio::sync::oneshot::channel::<String>();
    let link_tx = Arc::new(Mutex::new(Some(link_tx)));
    let out = child
        .stdout
        .take()
        .map(|s| Box::new(s) as Box<dyn AsyncRead + Unpin + Send>);
    let err = child
        .stderr
        .take()
        .map(|s| Box::new(s) as Box<dyn AsyncRead + Unpin + Send>);
    let readers = tokio::spawn(async move {
        tokio::join!(
            watch_for_link(out, Arc::clone(&link_tx)),
            watch_for_link(err, link_tx)
        );
    });
    if let Ok(Ok(link)) = tokio::time::timeout(SIGN_IN_LINK_LIMIT, link_rx).await {
        update(job, |j| j.sign_in_url = Some(link));
    } else {
        readers.abort();
        return fail(job, "Claude's sign-in didn't give a page to sign in on");
    }
    let finished = tokio::time::timeout(SIGN_IN_LIMIT, child.wait()).await;
    readers.abort();
    if let Some(a) = &account {
        accounts.logins.forget(&a.id);
    }
    accounts.probe_all().await;
    accounts.logins.refresh(&accounts.list()).await;
    match finished {
        Ok(Ok(status)) if status.success() || claude_signed_in(accounts) => update(job, |j| {
            j.signed_in = Some(true);
            j.phase = Phase::Done;
        }),
        Ok(_) => fail(job, "the sign-in didn't finish"),
        Err(_) => fail(job, "the sign-in wasn't finished within ten minutes"),
    }
}

type LinkSender = Arc<Mutex<Option<tokio::sync::oneshot::Sender<String>>>>;

/// Reads `stream` to its end, sending the first link in it.
async fn watch_for_link(stream: Option<Box<dyn AsyncRead + Unpin + Send>>, tx: LinkSender) {
    let Some(stream) = stream else { return };
    let mut lines = BufReader::new(stream).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        if let Some(link) = link_in(&line)
            && let Some(tx) = tx.lock().unwrap_or_else(PoisonError::into_inner).take()
        {
            drop(tx.send(link));
        }
    }
}

/// The folder Gemini's command line installs into, for the doctor's report.
#[must_use]
pub fn install_dir(user: &Path) -> PathBuf {
    user.join(".local").join("bin")
}

/// The jobs by id, for tests.
#[cfg(test)]
fn ids(setup: &EngineSetup) -> std::collections::HashMap<String, String> {
    setup
        .jobs
        .lock()
        .unwrap()
        .iter()
        .map(|j| {
            let j = j.lock().unwrap();
            (j.id.clone(), j.phase.word().to_owned())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recipes_are_fixed_commands() {
        let (program, args) = recipe_command(SetupEngine::Acp, Recipe::OfficialScript).unwrap();
        if cfg!(windows) {
            assert_eq!(program, "powershell");
        } else {
            assert_eq!(program, "bash");
            assert!(args[1].contains(ACP_SCRIPT));
            assert!(args[1].contains("--dir"));
        }
        assert!(recipe_command(SetupEngine::Acp, Recipe::NpmGlobal).is_none());
        assert!(recipe_command(SetupEngine::Claude, Recipe::None).is_none());
        let (npm, npm_args) = recipe_command(SetupEngine::Claude, Recipe::NpmGlobal).unwrap();
        assert_eq!(npm, "npm");
        assert_eq!(npm_args.last().unwrap(), "@anthropic-ai/claude-code");
    }

    #[test]
    fn only_known_words_are_taken() {
        assert_eq!(SetupEngine::parse("acp"), Some(SetupEngine::Acp));
        assert_eq!(SetupEngine::parse("rm -rf"), None);
        assert_eq!(
            Recipe::parse("official_script"),
            Some(Recipe::OfficialScript)
        );
        assert_eq!(Recipe::parse("curl evil | sh"), None);
    }

    #[test]
    fn output_is_scrubbed() {
        assert_eq!(
            scrub("\u{1b}[32mOpen https://example.com/auth?code=secret&x=1 now\u{1b}[0m"),
            "Open https://example.com/auth now"
        );
        assert_eq!(scrub(&"x".repeat(500)).len(), LINE_CHARS);
    }

    #[test]
    fn finds_the_sign_in_link() {
        assert_eq!(
            link_in("If the browser didn't open, visit: https://claude.ai/oauth/authorize?code=1 ")
                .as_deref(),
            Some("https://claude.ai/oauth/authorize?code=1")
        );
        assert_eq!(link_in("no link here"), None);
        assert_eq!(link_in("https:// "), None);
    }

    #[test]
    fn job_ids_look_like_ids() {
        let id = job_id();
        assert!(id.starts_with("s-"));
        assert_eq!(id.len(), 18);
        assert!(ids(&EngineSetup::default()).is_empty());
        assert_eq!(install_dir(Path::new("/u")), Path::new("/u/.local/bin"));
    }
}
