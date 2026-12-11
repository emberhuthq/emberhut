//! `OpenCode` HTTP engine (`opencode serve` or external `serverUrl`).
//!
//! Connects to a configured external `OpenCode` server URL or spawns a managed localhost
//! `opencode serve --hostname 127.0.0.1 --port <free_port>` with `OPENCODE_SERVER_PASSWORD`
//! passed solely via environment variable (never CLI arguments). Authenticates requests using
//! HTTP Basic auth (`opencode:<password>`), waits for `/global/health`, drives `POST /session`,
//! `POST /session/{id}/message`, and `POST /session/{id}/abort`, and translates responses into
//! OpenSecond stream-json [`AgentOutput`] messages.

use std::fmt::Write as _;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex as StdMutex, PoisonError};
use std::time::Duration;

use futures_util::future::BoxFuture;
use serde_json::{Map, Value, json};
use tokio::process::{Child, Command};
use tokio::sync::{Mutex, mpsc, oneshot};

use super::{Agent, AgentOutput, Control, Engine, EngineError, Launch, SessionStart};

const HEALTH_TIMEOUT: Duration = Duration::from_secs(30);
const HEALTH_POLL: Duration = Duration::from_millis(50);
const MESSAGE_TIMEOUT: Duration = Duration::from_mins(30);
const ABORT_TIMEOUT: Duration = Duration::from_secs(10);

/// `OpenCode` HTTP server engine.
#[derive(Debug, Clone)]
pub struct OpenCodeEngine {
    command: PathBuf,
    args: Vec<String>,
    server_url: Option<String>,
    server_password: Option<String>,
}

impl OpenCodeEngine {
    /// Creates an `OpenCode` engine for either an external `server_url` or a managed
    /// `opencode serve` process spawned from `command` with extra `args`.
    #[must_use]
    pub const fn new(
        command: PathBuf,
        args: Vec<String>,
        server_url: Option<String>,
        server_password: Option<String>,
    ) -> Self {
        Self {
            command,
            args,
            server_url,
            server_password,
        }
    }

    /// Builds the CLI arguments for spawning `opencode serve` on `port`.
    ///
    /// Never includes `OPENCODE_SERVER_PASSWORD` or credentials in arguments.
    #[must_use]
    pub fn serve_args(&self, port: u16, launch: &Launch) -> Vec<String> {
        let mut out = vec![
            "serve".to_owned(),
            "--hostname".to_owned(),
            "127.0.0.1".to_owned(),
            "--port".to_owned(),
            port.to_string(),
        ];
        let extra = if launch.program_args.is_empty() {
            &self.args
        } else {
            &launch.program_args
        };
        out.extend(extra.iter().cloned());
        out
    }
}

impl OpenCodeEngine {
    fn prepare_backend(&self, launch: &Launch) -> Result<PreparedBackend, EngineError> {
        if let Some(url) = &self.server_url {
            let parsed = url::Url::parse(url.trim()).map_err(|e| EngineError::Start {
                command: url.clone(),
                source: std::io::Error::other(format!("invalid OpenCode serverUrl: {e}")),
            })?;
            if !matches!(parsed.scheme(), "http" | "https")
                || parsed.host_str().is_none_or(str::is_empty)
                || !parsed.username().is_empty()
                || parsed.password().is_some()
            {
                return Err(EngineError::Start {
                    command: url.clone(),
                    source: std::io::Error::other(
                        "OpenCode serverUrl must be an http(s) URL without credentials",
                    ),
                });
            }
            return Ok(PreparedBackend {
                base_url: url.trim().trim_end_matches('/').to_owned(),
                password: self.server_password.clone(),
                child: None,
                stderr_tail: None,
            });
        }

        let port = allocate_loopback_port().map_err(|source| EngineError::Start {
            command: self.command.display().to_string(),
            source,
        })?;
        let password = self
            .server_password
            .clone()
            .unwrap_or_else(ephemeral_password);
        let command = launch.program.as_ref().unwrap_or(&self.command);
        let mut cmd = Command::new(command);
        cmd.args(self.serve_args(port, launch))
            .current_dir(&launch.cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        if launch.clear_env {
            cmd.env_clear();
        }
        for k in &launch.remove_env {
            cmd.env_remove(k);
        }
        for (k, v) in &launch.set_env {
            cmd.env(k, v);
        }
        cmd.env("OPENCODE_SERVER_PASSWORD", &password);
        let mut child = cmd.spawn().map_err(|source| EngineError::Start {
            command: command.display().to_string(),
            source,
        })?;
        let stderr_tail = child.stderr.take().map(super::keep_tail);
        Ok(PreparedBackend {
            base_url: format!("http://127.0.0.1:{port}"),
            password: Some(password),
            child: Some(child),
            stderr_tail,
        })
    }
}

struct PreparedBackend {
    base_url: String,
    password: Option<String>,
    child: Option<Child>,
    stderr_tail: Option<Arc<Mutex<String>>>,
}

impl Engine for OpenCodeEngine {
    fn start(
        &self,
        launch: &Launch,
    ) -> Result<(Agent, mpsc::UnboundedReceiver<AgentOutput>), EngineError> {
        let http = crate::client::client().map_err(|e| EngineError::Start {
            command: "opencode".to_owned(),
            source: std::io::Error::other(e.to_string()),
        })?;
        let backend = self.prepare_backend(launch)?;

        let (out_tx, out_rx) = mpsc::unbounded_channel();
        let (cmd_tx, cmd_rx) = mpsc::unbounded_channel();
        let (kill_tx, kill_rx) = oneshot::channel::<()>();

        let child = Arc::new(StdMutex::new(backend.child));
        let driver = OpenCodeDriver {
            http,
            base_url: backend.base_url,
            password: backend.password,
            model: launch.model.clone(),
            append_system_prompt: launch.append_system_prompt.clone(),
            session: launch.session.clone(),
            session_id: String::new(),
            preface: None,
            out: out_tx.clone(),
            child: Arc::clone(&child),
            stderr_tail: backend.stderr_tail,
        };

        let mut driving = tokio::spawn(driver.run(cmd_rx));
        let child_for_cleanup = Arc::clone(&child);
        tokio::spawn(async move {
            tokio::select! {
                ended = &mut driving => {
                    kill_child(&child_for_cleanup);
                    let why = match ended {
                        Ok(Err(why)) => why,
                        _ => "opencode session ended".to_owned(),
                    };
                    drop(out_tx.send(AgentOutput::Exited { why }));
                }
                _ = kill_rx => {
                    driving.abort();
                    kill_child(&child_for_cleanup);
                }
            }
        });

        Ok((
            Agent::new(Arc::new(OpenCodeControl {
                cmds: cmd_tx,
                kill: StdMutex::new(Some(kill_tx)),
                child,
            })),
            out_rx,
        ))
    }
}

fn kill_child(child: &StdMutex<Option<Child>>) {
    if let Some(mut proc) = child.lock().unwrap_or_else(PoisonError::into_inner).take() {
        drop(proc.start_kill());
    }
}

fn allocate_loopback_port() -> std::io::Result<u16> {
    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    Ok(listener.local_addr()?.port())
}

fn ephemeral_password() -> String {
    let mut bytes = [0_u8; 24];
    if getrandom::getrandom(&mut bytes).is_err() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        for (i, b) in bytes.iter_mut().enumerate() {
            *b = u8::try_from((nanos >> ((i % 16) * 8)) & 0xff).unwrap_or(0x5a);
        }
    }
    let mut s = String::with_capacity(48);
    for b in bytes {
        write!(s, "{b:02x}").unwrap_or_default();
    }
    s
}

#[derive(Debug)]
enum Cmd {
    Say(String),
    Cancel,
}

struct OpenCodeControl {
    cmds: mpsc::UnboundedSender<Cmd>,
    kill: StdMutex<Option<oneshot::Sender<()>>>,
    child: Arc<StdMutex<Option<Child>>>,
}

impl Drop for OpenCodeControl {
    fn drop(&mut self) {
        if let Some(kill) = self
            .kill
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take()
        {
            kill.send(()).unwrap_or_default();
        }
        kill_child(&self.child);
    }
}

impl Control for OpenCodeControl {
    fn say<'a>(&'a self, text: &'a str) -> BoxFuture<'a, Result<(), EngineError>> {
        let sent = self
            .cmds
            .send(Cmd::Say(text.to_owned()))
            .map_err(|_| EngineError::Ended);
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
                why: "OpenCode takes no stream-json control requests".to_owned(),
            })
        })
    }

    fn interrupt(&self) -> BoxFuture<'_, Result<(), EngineError>> {
        let sent = self.cmds.send(Cmd::Cancel).map_err(|_| EngineError::Ended);
        Box::pin(async move { sent })
    }

    fn answer<'a>(
        &'a self,
        _request_id: &'a str,
        _allow: Result<Value, String>,
    ) -> BoxFuture<'a, Result<(), EngineError>> {
        Box::pin(async move { Ok(()) })
    }

    fn close(&self) -> BoxFuture<'_, ()> {
        Box::pin(async move {
            if let Some(kill) = self
                .kill
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .take()
            {
                kill.send(()).unwrap_or_default();
            }
            kill_child(&self.child);
        })
    }
}

struct OpenCodeDriver {
    http: reqwest::Client,
    base_url: String,
    password: Option<String>,
    model: Option<String>,
    append_system_prompt: Option<String>,
    session: SessionStart,
    session_id: String,
    preface: Option<String>,
    out: mpsc::UnboundedSender<AgentOutput>,
    child: Arc<StdMutex<Option<Child>>>,
    stderr_tail: Option<Arc<Mutex<String>>>,
}

impl OpenCodeDriver {
    fn auth(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        match &self.password {
            Some(pw) => req.basic_auth("opencode", Some(pw)),
            None => req,
        }
    }

    fn emit(&self, v: Value) {
        drop(self.out.send(AgentOutput::Message(v)));
    }

    async fn child_exited(&self) -> Option<String> {
        let exited = {
            let mut guard = self.child.lock().unwrap_or_else(PoisonError::into_inner);
            let child = guard.as_mut()?;
            match child.try_wait() {
                Ok(Some(status)) => Some(Ok(status)),
                Ok(None) => None,
                Err(e) => Some(Err(e)),
            }
        };
        let status = exited?;
        Some(match &self.stderr_tail {
            Some(t) => super::exit_words(status, t).await,
            None => format!("{status:?}"),
        })
    }

    async fn wait_for_health(&self) -> Result<(), String> {
        let url = format!("{}/global/health", self.base_url);
        let deadline = tokio::time::Instant::now() + HEALTH_TIMEOUT;
        loop {
            if let Some(why) = self.child_exited().await {
                return Err(format!("opencode serve exited before healthy: {why}"));
            }
            let res = self
                .auth(self.http.get(&url))
                .timeout(Duration::from_secs(2))
                .send()
                .await;
            match res {
                Ok(r) if r.status().is_success() => return Ok(()),
                Ok(r) if r.status() == reqwest::StatusCode::UNAUTHORIZED => {
                    return Err("opencode server rejected Basic auth credentials".to_owned());
                }
                _ => {}
            }
            if tokio::time::Instant::now() >= deadline {
                return Err(format!(
                    "opencode server at {} did not pass /global/health within {} s",
                    self.base_url,
                    HEALTH_TIMEOUT.as_secs()
                ));
            }
            tokio::time::sleep(HEALTH_POLL).await;
        }
    }

    async fn open_session(&mut self) -> Result<(bool, bool), String> {
        let mut lost_kept = false;
        if let SessionStart::Resume(kept) = &self.session {
            let url = format!("{}/session/{kept}", self.base_url);
            if let Ok(r) = self
                .auth(self.http.get(&url))
                .timeout(Duration::from_secs(10))
                .send()
                .await
                && r.status().is_success()
            {
                self.session_id.clone_from(kept);
                return Ok((true, false));
            }
            lost_kept = true;
        }
        let url = format!("{}/session", self.base_url);
        let resp = self
            .auth(self.http.post(&url).json(&json!({})))
            .timeout(Duration::from_secs(15))
            .send()
            .await
            .map_err(|e| format!("POST /session failed: {e}"))?;
        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(format!("POST /session returned {status}: {text}"));
        }
        let body: Value = resp
            .json()
            .await
            .map_err(|e| format!("invalid POST /session JSON: {e}"))?;
        let id = body
            .get("id")
            .or_else(|| body.get("sessionId"))
            .and_then(Value::as_str)
            .map(str::to_owned)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "OpenCode POST /session returned no id".to_owned())?;
        self.session_id = id;
        Ok((false, lost_kept))
    }

    async fn run(mut self, mut cmds: mpsc::UnboundedReceiver<Cmd>) -> Result<(), String> {
        self.wait_for_health().await?;
        let (resumed, lost_kept) = self.open_session().await?;
        if lost_kept {
            self.preface =
                Some(opensecond_core::providers::continuation::STARTED_AFRESH_PREFACE.to_owned());
        }
        self.emit(json!({
            "type": "system",
            "subtype": "init",
            "engine": "opencode",
            "session_id": self.session_id,
            "model": self.model,
            "resumed": resumed,
        }));

        while let Some(cmd) = cmds.recv().await {
            match cmd {
                Cmd::Say(text) => {
                    self.run_message(&text, &mut cmds).await?;
                }
                Cmd::Cancel => {
                    self.abort_session().await;
                }
            }
        }
        Ok(())
    }

    async fn run_message(
        &mut self,
        text: &str,
        cmds: &mut mpsc::UnboundedReceiver<Cmd>,
    ) -> Result<(), String> {
        let prompt = match self.preface.take() {
            Some(p) => format!("{p}\n\n{text}"),
            None => text.to_owned(),
        };
        let mut body = Map::new();
        body.insert(
            "parts".to_owned(),
            json!([{ "type": "text", "text": prompt }]),
        );
        if let Some(model) = &self.model {
            let model_obj = if let Some((provider_id, model_id)) = model.split_once('/') {
                json!({ "providerID": provider_id, "modelID": model_id })
            } else {
                json!({ "modelID": model })
            };
            body.insert("model".to_owned(), model_obj);
        }
        if let Some(sys) = self
            .append_system_prompt
            .as_deref()
            .filter(|s| !s.trim().is_empty())
        {
            body.insert("system".to_owned(), json!(sys));
        }

        let url = format!("{}/session/{}/message", self.base_url, self.session_id);
        let fut = self
            .auth(self.http.post(&url).json(&Value::Object(body)))
            .timeout(MESSAGE_TIMEOUT)
            .send();
        tokio::pin!(fut);

        let mut queued = Vec::new();
        let mut aborted = false;
        let response = loop {
            tokio::select! {
                res = &mut fut => break res,
                cmd = cmds.recv() => match cmd {
                    Some(Cmd::Cancel) => {
                        aborted = true;
                        self.abort_session().await;
                    }
                    Some(Cmd::Say(next)) => queued.push(next),
                    None => return Ok(()),
                }
            }
        };

        let result_msgs = match response {
            Ok(resp) if resp.status().is_success() => match resp.json::<Value>().await {
                Ok(v) => translate_response(&v, self.model.as_deref(), aborted),
                Err(e) => vec![error_result(
                    &format!("invalid OpenCode message JSON: {e}"),
                    aborted,
                )],
            },
            Ok(resp) => {
                let status = resp.status();
                let err_body = resp.text().await.unwrap_or_default();
                vec![error_result(
                    &format!("OpenCode POST /message returned {status}: {err_body}"),
                    aborted,
                )]
            }
            Err(e) => vec![error_result(
                &format!("OpenCode message request failed: {e}"),
                aborted,
            )],
        };

        for msg in result_msgs {
            self.emit(msg);
        }

        for next in queued {
            Box::pin(self.run_message(&next, cmds)).await?;
        }
        Ok(())
    }

    async fn abort_session(&self) {
        if self.session_id.is_empty() {
            return;
        }
        let url = format!("{}/session/{}/abort", self.base_url, self.session_id);
        drop(
            self.auth(self.http.post(&url).json(&json!({})))
                .timeout(ABORT_TIMEOUT)
                .send()
                .await,
        );
    }
}

fn error_result(msg: &str, aborted: bool) -> Value {
    json!({
        "type": "result",
        "subtype": if aborted { "success" } else { "error_during_execution" },
        "is_error": !aborted,
        "result": if aborted { "" } else { msg },
        "stop_reason": if aborted { "cancelled" } else { "error" },
        "errors": if aborted { json!([]) } else { json!([msg]) },
    })
}

/// Translates an `OpenCode` `POST /session/{id}/message` response into OpenSecond stream-json
/// messages.
#[must_use]
pub fn translate_response(resp: &Value, model: Option<&str>, aborted: bool) -> Vec<Value> {
    let mut out = Vec::new();
    let mut last_text = String::new();

    if let Some(parts) = resp.get("parts").and_then(Value::as_array) {
        for (idx, part) in parts.iter().enumerate() {
            push_part(part, idx, &mut last_text, &mut out);
        }
    } else if let Some(text) = resp.get("text").and_then(Value::as_str)
        && !text.is_empty()
    {
        text.clone_into(&mut last_text);
        out.push(json!({
            "type": "assistant",
            "message": { "role": "assistant", "content": [{ "type": "text", "text": text }] },
            "parent_tool_use_id": null,
        }));
    }

    out.push(build_result_message(resp, model, aborted, last_text));
    out
}

fn push_part(part: &Value, idx: usize, last_text: &mut String, out: &mut Vec<Value>) {
    match part.get("type").and_then(Value::as_str) {
        Some("reasoning") => {
            if let Some(t) = part.get("text").and_then(Value::as_str)
                && !t.is_empty()
            {
                out.push(json!({
                    "type": "assistant",
                    "message": { "role": "assistant", "content": [{ "type": "thinking", "thinking": t }] },
                    "parent_tool_use_id": null,
                }));
            }
        }
        Some("text") => {
            if let Some(t) = part.get("text").and_then(Value::as_str)
                && !t.is_empty()
            {
                t.clone_into(last_text);
                out.push(json!({
                    "type": "assistant",
                    "message": { "role": "assistant", "content": [{ "type": "text", "text": t }] },
                    "parent_tool_use_id": null,
                }));
            }
        }
        Some("tool" | "tool-invocation") => {
            let call_id = part
                .get("callID")
                .or_else(|| part.get("id"))
                .and_then(Value::as_str)
                .map_or_else(|| format!("oc-tool-{idx}"), str::to_owned);
            let tool_name = part
                .get("tool")
                .or_else(|| part.get("name"))
                .and_then(Value::as_str)
                .unwrap_or("tool");
            let state = part.get("state").unwrap_or(&Value::Null);
            let input = state
                .get("input")
                .or_else(|| part.get("input"))
                .cloned()
                .unwrap_or_else(|| json!({}));
            out.push(json!({
                "type": "assistant",
                "message": {
                    "role": "assistant",
                    "content": [{ "type": "tool_use", "id": call_id, "name": tool_name, "input": input }]
                },
                "parent_tool_use_id": null,
            }));
            let status = state.get("status").and_then(Value::as_str);
            if let Some(output) = state
                .get("output")
                .or_else(|| state.get("error"))
                .and_then(Value::as_str)
            {
                out.push(json!({
                    "type": "user",
                    "message": {
                        "role": "user",
                        "content": [{
                            "type": "tool_result",
                            "tool_use_id": call_id,
                            "content": output,
                            "is_error": status == Some("error") || state.get("error").is_some(),
                        }]
                    },
                    "parent_tool_use_id": null,
                }));
            }
        }
        _ => {}
    }
}

fn build_result_message(
    resp: &Value,
    model: Option<&str>,
    aborted: bool,
    last_text: String,
) -> Value {
    let info = resp.get("info").unwrap_or(&Value::Null);
    let tokens = info.get("tokens").unwrap_or(&Value::Null);
    let n = |k: &str| tokens.get(k).and_then(Value::as_u64).unwrap_or(0);
    let cache_read = tokens
        .pointer("/cache/read")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let cache_write = tokens
        .pointer("/cache/write")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let err_text = info
        .pointer("/error/message")
        .or_else(|| info.pointer("/error/data/message"))
        .or_else(|| info.get("error"))
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);

    let is_error = !aborted && err_text.is_some();
    let result_text = err_text.unwrap_or(last_text);
    let mut result = Map::new();
    result.insert("type".to_owned(), json!("result"));
    result.insert(
        "subtype".to_owned(),
        json!(if is_error {
            "error_during_execution"
        } else {
            "success"
        }),
    );
    result.insert("is_error".to_owned(), json!(is_error));
    result.insert("result".to_owned(), json!(result_text));
    result.insert(
        "errors".to_owned(),
        if is_error {
            json!([result_text])
        } else {
            json!([])
        },
    );
    result.insert(
        "stop_reason".to_owned(),
        json!(if aborted { "cancelled" } else { "end_turn" }),
    );
    if let Some(m) = model {
        result.insert("model".to_owned(), json!(m));
    }
    result.insert(
        "usage".to_owned(),
        json!({
            "input_tokens": n("input"),
            "cache_read_input_tokens": cache_read,
            "cache_creation_input_tokens": cache_write,
            "output_tokens": n("output") + n("reasoning"),
        }),
    );
    if let Some(cost) = info.get("cost").and_then(Value::as_f64) {
        result.insert("total_cost_usd".to_owned(), json!(cost));
    }
    Value::Object(result)
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicBool, Ordering};

    use axum::Router;
    use axum::body::to_bytes;
    use axum::extract::{Request, State};
    use axum::http::{HeaderMap, Method, StatusCode, header};
    use axum::response::{IntoResponse, Response};
    use tokio::net::TcpListener;

    use super::*;

    #[derive(Clone, Default)]
    struct MockOpenCode {
        expected_auth: String,
        aborted: Arc<AtomicBool>,
        slow_notify: Arc<tokio::sync::Notify>,
    }

    fn b64_encode(input: &[u8]) -> String {
        const TABLE: &[u8; 64] =
            b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::new();
        for chunk in input.chunks(3) {
            let b0 = chunk[0];
            let b1 = chunk.get(1).copied().unwrap_or(0);
            let b2 = chunk.get(2).copied().unwrap_or(0);
            out.push(TABLE[(b0 >> 2) as usize] as char);
            out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
            if chunk.len() > 1 {
                out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
            } else {
                out.push('=');
            }
            if chunk.len() > 2 {
                out.push(TABLE[(b2 & 0x3f) as usize] as char);
            } else {
                out.push('=');
            }
        }
        out
    }

    async fn start_mock_opencode(
        password: &str,
    ) -> (String, MockOpenCode, tokio::task::JoinHandle<()>) {
        fn authed(st: &MockOpenCode, headers: &HeaderMap) -> bool {
            headers
                .get(header::AUTHORIZATION)
                .and_then(|v| v.to_str().ok())
                == Some(st.expected_auth.as_str())
        }

        async fn handle(State(st): State<MockOpenCode>, req: Request) -> Response {
            if !authed(&st, req.headers()) {
                return StatusCode::UNAUTHORIZED.into_response();
            }
            let method = req.method().clone();
            let path = req.uri().path().to_owned();
            match (method, path.as_str()) {
                (Method::GET, "/global/health") => (
                    StatusCode::OK,
                    axum::Json(json!({ "healthy": true, "version": "1.2.3" })),
                )
                    .into_response(),
                (Method::POST, "/session") => {
                    (StatusCode::OK, axum::Json(json!({ "id": "ses-oc-1" }))).into_response()
                }
                (Method::POST, "/session/ses-oc-1/message") => {
                    let bytes = to_bytes(req.into_body(), 1024 * 1024).await.unwrap();
                    let body: Value = serde_json::from_slice(&bytes).unwrap();
                    let text = body["parts"][0]["text"].as_str().unwrap_or_default();
                    if text.contains("SLOW") {
                        st.slow_notify.notified().await;
                        return (
                            StatusCode::OK,
                            axum::Json(json!({ "parts": [{ "type": "text", "text": "" }] })),
                        )
                            .into_response();
                    }
                    (
                        StatusCode::OK,
                        axum::Json(json!({
                            "info": {
                                "tokens": { "input": 12, "output": 8, "cache": { "read": 4, "write": 0 } },
                                "cost": 0.002
                            },
                            "parts": [
                                { "type": "reasoning", "text": "Checking files" },
                                { "type": "tool", "tool": "read", "callID": "c-1", "state": { "status": "completed", "input": { "path": "a.rs" }, "output": "fn main() {}" } },
                                { "type": "text", "text": "OpenCode answer." }
                            ]
                        })),
                    )
                        .into_response()
                }
                (Method::POST, "/session/ses-oc-1/abort") => {
                    st.aborted.store(true, Ordering::Relaxed);
                    st.slow_notify.notify_waiters();
                    StatusCode::OK.into_response()
                }
                _ => StatusCode::NOT_FOUND.into_response(),
            }
        }

        let encoded = b64_encode(format!("opencode:{password}").as_bytes());
        let state = MockOpenCode {
            expected_auth: format!("Basic {encoded}"),
            aborted: Arc::default(),
            slow_notify: Arc::default(),
        };

        let app = Router::new().fallback(handle).with_state(state.clone());
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let task = tokio::spawn(async move {
            drop(axum::serve(listener, app).await);
        });
        (format!("http://{addr}"), state, task)
    }

    #[test]
    fn serve_args_never_contain_password() {
        let engine = OpenCodeEngine::new(
            PathBuf::from("opencode"),
            vec!["--print-logs".to_owned()],
            None,
            Some("super-secret-pw".to_owned()),
        );
        let args = engine.serve_args(4096, &Launch::default());
        assert_eq!(
            args,
            [
                "serve",
                "--hostname",
                "127.0.0.1",
                "--port",
                "4096",
                "--print-logs"
            ]
        );
        assert!(!args.join(" ").contains("super-secret-pw"));
    }

    #[tokio::test]
    async fn connects_with_basic_auth_streams_messages_and_aborts() {
        let (url, state, task) = start_mock_opencode("test-pass-42").await;
        let engine = OpenCodeEngine::new(
            PathBuf::from("opencode"),
            Vec::new(),
            Some(url),
            Some("test-pass-42".to_owned()),
        );
        let launch = Launch {
            cwd: PathBuf::from("/tmp"),
            model: Some("anthropic/claude-sonnet-4-5".to_owned()),
            ..Launch::default()
        };
        let (agent, mut rx) = engine.start(&launch).unwrap();

        let init = rx.recv().await.unwrap();
        let AgentOutput::Message(m) = init else {
            panic!("expected init");
        };
        assert_eq!(m["engine"], "opencode");
        assert_eq!(m["session_id"], "ses-oc-1");

        agent.say("Hello OpenCode").await.unwrap();
        let mut saw_text = false;
        let mut saw_result = false;
        while let Some(ev) = rx.recv().await {
            if let AgentOutput::Message(msg) = ev {
                match msg.get("type").and_then(Value::as_str) {
                    Some("assistant") => {
                        if msg
                            .pointer("/message/content/0/text")
                            .and_then(Value::as_str)
                            == Some("OpenCode answer.")
                        {
                            saw_text = true;
                        }
                    }
                    Some("result") => {
                        assert_eq!(msg["subtype"], "success");
                        assert_eq!(msg["result"], "OpenCode answer.");
                        assert_eq!(msg["usage"]["input_tokens"], 12);
                        saw_result = true;
                        break;
                    }
                    _ => {}
                }
            }
        }
        assert!(saw_text && saw_result);

        agent.say("SLOW turn").await.unwrap();
        tokio::time::sleep(Duration::from_millis(50)).await;
        agent.interrupt().await.unwrap();
        let mut saw_cancelled = false;
        while let Some(ev) = rx.recv().await {
            if let AgentOutput::Message(msg) = ev
                && msg.get("type").and_then(Value::as_str) == Some("result")
            {
                assert_eq!(msg["stop_reason"], "cancelled");
                saw_cancelled = true;
                break;
            }
        }
        assert!(saw_cancelled);
        assert!(state.aborted.load(Ordering::Relaxed));

        agent.close().await;
        task.abort();
    }
}
