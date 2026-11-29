//! The Agent Client Protocol's lines as the server writes and reads them: JSON-RPC 2.0, one
//! message per line.

use serde_json::{Value, json};

use super::AcpError;
use crate::services::claude::CliPipes;

/// JSON-RPC's code for a method the receiver doesn't have.
const NO_METHOD: i64 = -32601;

/// What the server tells the agent it is: no files or terminal of its own to lend.
pub(super) fn initialize() -> Value {
    json!({
        "protocolVersion": 1,
        "clientCapabilities": {
            "fs": { "readTextFile": false, "writeTextFile": false },
            "terminal": false,
        },
        "clientInfo": { "name": "emberhut", "version": env!("CARGO_PKG_VERSION") },
    })
}

/// The server's MCP endpoint at `url`, called with `token` when there is one.
pub(super) fn mcp_servers(url: &str, token: Option<&str>) -> Value {
    // Flat tool schemas: the agent's function calling drops a tool whose schema has a
    // reference or a choice of types.
    let mut headers = vec![json!({ "name": crate::mcp::flat::FLAT_HEADER, "value": "flat" })];
    if let Some(token) = token {
        headers.push(json!({ "name": "Authorization", "value": format!("Bearer {token}") }));
    }
    json!([{
        "type": "http",
        "name": emberhut_api::mcp::SERVER_NAME,
        "url": url,
        "headers": headers,
    }])
}

/// The `_meta` that appends `prompt` to the agent's own system prompt.
pub(super) fn system_prompt(prompt: &str) -> Value {
    json!({ "antigravity": { "systemPrompt": { "append": prompt } } })
}

/// The notification that stops session `id`'s turn.
pub(super) fn cancel(id: &str) -> String {
    json!({ "jsonrpc": "2.0", "method": "session/cancel", "params": { "sessionId": id } })
        .to_string()
}

/// A line read from the agent.
#[derive(Debug)]
pub(super) enum Incoming {
    /// The answer to the server's request `id`: its result, or its error's message.
    Response {
        id: u64,
        result: Result<Value, String>,
    },
    /// A `session/update` notification's update.
    Update(Value),
    /// Anything else (answered already when it was a request).
    Other,
}

/// The server's side of the conversation with one agent: its request ids.
#[derive(Debug, Default)]
pub(super) struct Rpc {
    next: u64,
}

impl Rpc {
    /// Writes request `method` with `params`; its id, or none when the agent is gone.
    pub(super) fn request(
        &mut self,
        pipes: &CliPipes,
        method: &str,
        params: &Value,
    ) -> Option<u64> {
        self.next += 1;
        let id = self.next;
        let line = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        pipes.send(line.to_string()).then_some(id)
    }

    /// Sends request `method` and reads until its answer, answering the agent's own requests
    /// and passing over its notifications meanwhile.
    pub(super) async fn call(
        &mut self,
        pipes: &mut CliPipes,
        method: &'static str,
        params: Value,
    ) -> Result<Value, AcpError> {
        let request = self
            .request(pipes, method, &params)
            .ok_or(AcpError::Ended)?;
        loop {
            let line = pipes.output.recv().await.ok_or(AcpError::Ended)?;
            if let Incoming::Response { id, result } = Self::read(pipes, &line)
                && id == request
            {
                return result.map_err(|message| AcpError::Refused { method, message });
            }
        }
    }

    /// Reads `line`: a request from the agent is answered on `pipes` here.
    pub(super) fn read(pipes: &CliPipes, line: &str) -> Incoming {
        match hear(line) {
            Heard::Request { id, method, params } => {
                if !pipes.send(answer(&method, &id, Some(&params)).to_string()) {
                    tracing::debug!(
                        method,
                        "the ACP agent was gone before its request was answered"
                    );
                }
                Incoming::Other
            }
            Heard::Response { id, result } => Incoming::Response { id, result },
            Heard::Update(update) => Incoming::Update(update),
            Heard::Other => Incoming::Other,
        }
    }
}

/// A line read from the agent, its requests left for the reader to answer.
#[derive(Debug)]
pub(super) enum Heard {
    /// The agent's request: its id (to answer), its method and its parameters.
    Request {
        id: Value,
        method: String,
        params: Value,
    },
    /// The answer to the server's request `id`: its result, or its error's message.
    Response {
        id: u64,
        result: Result<Value, String>,
    },
    /// A `session/update` notification's update.
    Update(Value),
    /// Anything else.
    Other,
}

/// Reads `line`, answering nothing.
pub(super) fn hear(line: &str) -> Heard {
    let Ok(message) = serde_json::from_str::<Value>(line) else {
        return Heard::Other;
    };
    let method = message.get("method").and_then(Value::as_str);
    let id = message.get("id").cloned();
    match (method, id) {
        (Some(method), Some(id)) => Heard::Request {
            id,
            method: method.to_owned(),
            params: message.get("params").cloned().unwrap_or(Value::Null),
        },
        (Some("session/update"), None) => message
            .get("params")
            .and_then(|params| params.get("update"))
            .cloned()
            .map_or(Heard::Other, Heard::Update),
        (None, Some(id)) => {
            let Some(id) = id.as_u64() else {
                return Heard::Other;
            };
            let result = match message.get("error") {
                Some(error) => Err(error
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("an error")
                    .to_owned()),
                None => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
            };
            Heard::Response { id, result }
        }
        _ => Heard::Other,
    }
}

/// The answer to permission request `id` (its `params` list the options): its first allowing
/// option when `allow`, else its first refusing one (or cancelled, when it has none).
pub(super) fn permission(id: &Value, params: &Value, allow: bool) -> Value {
    let options = params
        .get("options")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let kind = |option: &Value| {
        option
            .get("kind")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    let (once, any) = if allow {
        ("allow_once", "allow")
    } else {
        ("reject_once", "reject")
    };
    let chosen = options
        .iter()
        .find(|option| kind(option) == once)
        .or_else(|| options.iter().find(|option| kind(option).starts_with(any)))
        .and_then(|option| option.get("optionId"))
        .cloned();
    let outcome = chosen.map_or_else(
        || json!({ "outcome": "cancelled" }),
        |option| json!({ "outcome": "selected", "optionId": option }),
    );
    json!({ "jsonrpc": "2.0", "id": id, "result": { "outcome": outcome } })
}

/// The refusal of the agent's request `method` (`id`), one the server doesn't offer.
pub(super) fn not_offered(method: &str, id: &Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": { "code": NO_METHOD, "message": format!("{method} is not offered") },
    })
}

/// The answer to the agent's request `method` (`id`): a permission request gets its first
/// allowing option; anything else is a method the server hasn't.
fn answer(method: &str, id: &Value, params: Option<&Value>) -> Value {
    if method == "session/request_permission" {
        return permission(id, params.unwrap_or(&Value::Null), true);
    }
    not_offered(method, id)
}
