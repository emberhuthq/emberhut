//! The CLI's stream-json protocol, as far as the server speaks it: the lines it writes (one
//! JSON message each) read into [`Said`], and the lines the server writes to it (a user
//! message, the `initialize` and `interrupt` control requests, the answer to a control request
//! it does not serve).

use jiff::Timestamp;
use serde_json::{Value, json};

use crate::services::live_steps::detail::{
    PatchDiff, ToolOutcome, extract_raw_output, patch_from_structured,
};

/// A tool call declared inside an assistant message.
#[derive(Clone, Debug, PartialEq)]
pub struct ToolUse {
    /// The tool call's id.
    pub id: String,
    /// The tool's name.
    pub name: String,
    /// Its raw input object.
    pub input: Value,
}

/// The outcome of one tool call inside a user tool-result message.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ToolOutcomeRecord {
    pub(crate) id: String,
    pub(crate) failed: bool,
    pub(crate) output: Option<String>,
    pub(crate) exit: Option<i32>,
    pub(crate) patch: Option<PatchDiff>,
}

impl ToolOutcomeRecord {
    pub(crate) fn as_outcome(&self) -> ToolOutcome {
        ToolOutcome {
            output: self.output.clone(),
            exit: self.exit,
            patch: self.patch.clone(),
        }
    }
}

/// What one line of the CLI's output says, as far as a turn cares.
#[derive(Clone, Debug, PartialEq)]
pub enum Said {
    /// The session started: its id, for resuming it later.
    Init {
        /// The session's id.
        session_id: String,
    },
    /// The conversation is being compacted (summarised to make room).
    Compacting,
    /// The conversation was compacted.
    Compacted,
    /// The model is thinking (the CLI counts its thinking as it streams).
    Thinking,
    /// A text block started streaming (`--include-partial-messages`).
    TextStart,
    /// Incremental text delta (`content_block_delta` / `text_delta`).
    TextDelta(String),
    /// A thinking block started streaming.
    ThinkingStart,
    /// Incremental thinking summary delta (`content_block_delta` / `thinking_delta`).
    ThinkingDelta(String),
    /// The assistant's message: its words and the tool it calls last, if any.
    Assistant {
        /// Its text blocks, joined.
        text: String,
        /// The last tool call: its name and input.
        tool: Option<(String, Value)>,
        /// The ids of its tool calls.
        calls: Vec<String>,
        /// All tool calls in this message, in order.
        tools: Vec<ToolUse>,
        /// It has a thinking block.
        thinking: bool,
        /// It is a helper agent's (a sub-agent's), not the session's own.
        nested: bool,
        /// Helper agent call id (`parent_tool_use_id`), when nested.
        parent_tool_use_id: Option<String>,
        /// The service refused it for the account's usage.
        rate_limited: bool,
    },
    /// Tool calls ended: their results came back.
    ToolResults {
        /// The ids of the calls, each with whether it failed (its result is an error).
        calls: Vec<(String, bool)>,
        /// Detailed outcomes per call (output, exit code, structured patch).
        outcomes: Vec<ToolOutcomeRecord>,
        /// They are a helper agent's (a sub-agent's), not the session's own.
        nested: bool,
        /// Helper agent call id (`parent_tool_use_id`), when nested.
        parent_tool_use_id: Option<String>,
    },
    /// The account's usage, as the service sees it; `rejected` when it is out.
    RateLimit {
        /// It refused the turn.
        rejected: bool,
        /// Which window (`five_hour`, `seven_day`).
        kind: Option<String>,
        /// When it takes work again.
        resets_at: Option<Timestamp>,
    },
    /// The CLI asks the server something (a permission, a hook): its request's id and kind.
    ControlRequest {
        /// The request's id.
        id: String,
        /// Its kind.
        subtype: String,
    },
    /// The turn ended.
    Result {
        /// `success`, or how it failed (`error_max_turns`, `error_during_execution`).
        subtype: String,
        /// It is an error.
        is_error: bool,
        /// The answer's text (on success), or the errors (otherwise).
        text: String,
    },
    /// A background task (a background agent or command) started: its id.
    TaskStarted {
        /// The task's id.
        id: String,
    },
    /// The session's background tasks running now (its own, not ambient ones or sub-tasks):
    /// each one's id, description and type.
    BackgroundTasks {
        /// The running tasks.
        tasks: Vec<(String, String, String)>,
    },
    /// A background task ended: its id, how (`completed`, `failed`, `stopped`) and its summary.
    TaskEnded {
        /// The task's id.
        id: String,
        /// How it ended.
        status: String,
        /// What it said it did.
        summary: String,
    },
    /// Anything else (control answers, progress, keep-alives).
    Other,
}

impl Said {
    /// Reads one line; a line that isn't a JSON object says nothing.
    #[must_use]
    pub fn read(line: &str) -> Self {
        let Ok(Value::Object(message)) = serde_json::from_str::<Value>(line) else {
            return Self::Other;
        };
        let text = |key: &str| message.get(key).and_then(Value::as_str).unwrap_or_default();
        match (text("type"), text("subtype")) {
            ("system", "init") => Self::Init {
                session_id: text("session_id").to_owned(),
            },
            ("system", "compact_boundary") => Self::Compacted,
            ("system", "status") if text("status") == "compacting" => Self::Compacting,
            ("system", "thinking_tokens") => Self::Thinking,
            ("stream_event", _) if !truthy(message.get("parent_tool_use_id")) => {
                stream_event(&message)
            }
            ("system", "task_started") => Self::TaskStarted {
                id: text("task_id").to_owned(),
            },
            ("system", "background_tasks_changed") => background_tasks(&message),
            ("system", "task_notification") => Self::TaskEnded {
                id: text("task_id").to_owned(),
                status: text("status").to_owned(),
                summary: text("summary").to_owned(),
            },
            ("user", _) => tool_results(&message),
            ("assistant", _) => assistant(&message),
            ("rate_limit_event", _) => {
                let info = message.get("rate_limit_info");
                let field = |key: &str| info.and_then(|info| info.get(key));
                let rejected = field("status").and_then(Value::as_str) == Some("rejected")
                    && field("overageStatus").and_then(Value::as_str) != Some("allowed");
                Self::RateLimit {
                    rejected,
                    kind: field("rateLimitType")
                        .and_then(Value::as_str)
                        .map(str::to_owned),
                    resets_at: field("resetsAt").and_then(seconds),
                }
            }
            ("control_request", _) => Self::ControlRequest {
                id: text("request_id").to_owned(),
                subtype: message
                    .get("request")
                    .and_then(|request| request.get("subtype"))
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
            },
            ("result", subtype) => {
                let is_error = message
                    .get("is_error")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let text = if subtype == "success" {
                    text("result").to_owned()
                } else {
                    message.get("errors").and_then(Value::as_array).map_or_else(
                        String::new,
                        |errors| {
                            errors
                                .iter()
                                .filter_map(Value::as_str)
                                .map(str::trim)
                                .filter(|error| !error.is_empty())
                                .collect::<Vec<_>>()
                                .join("\n")
                        },
                    )
                };
                Self::Result {
                    subtype: subtype.to_owned(),
                    is_error,
                    text,
                }
            }
            _ => Self::Other,
        }
    }
}

/// A `stream_event` line emitted when `--include-partial-messages` is enabled.
fn stream_event(message: &serde_json::Map<String, Value>) -> Said {
    let Some(event) = message.get("event") else {
        return Said::Other;
    };
    let event_type = event
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let block = event.pointer("/content_block/type").and_then(Value::as_str);
    let delta = event.get("delta");
    let delta_type = delta.and_then(|d| d.get("type")).and_then(Value::as_str);
    match (event_type, block, delta_type) {
        ("content_block_start", Some("text"), _) => Said::TextStart,
        ("content_block_start", Some("thinking"), _) => Said::ThinkingStart,
        ("content_block_delta", _, Some("text_delta")) => delta
            .and_then(|d| d.get("text"))
            .and_then(Value::as_str)
            .filter(|t| !t.is_empty())
            .map_or(Said::Other, |t| Said::TextDelta(t.to_owned())),
        ("content_block_delta", _, Some("thinking_delta")) => delta
            .and_then(|d| d.get("thinking"))
            .and_then(Value::as_str)
            .filter(|t| !t.is_empty())
            .map_or(Said::Other, |t| Said::ThinkingDelta(t.to_owned())),
        _ => Said::Other,
    }
}

/// A user message: the results of tool calls, when it carries some.
fn tool_results(message: &serde_json::Map<String, Value>) -> Said {
    let blocks_slice = blocks(message);
    let raw_calls: Vec<(&str, bool, &Value)> = blocks_slice
        .iter()
        .filter(|block| block.get("type").and_then(Value::as_str) == Some("tool_result"))
        .filter_map(|block| {
            let id = block.get("tool_use_id").and_then(Value::as_str)?;
            let content = block.get("content").unwrap_or(&Value::Null);
            Some((id, truthy(block.get("is_error")), content))
        })
        .collect();
    if raw_calls.is_empty() {
        return Said::Other;
    }
    let result_meta = message.get("tool_use_result");
    let single = raw_calls.len() == 1;
    let mut calls = Vec::with_capacity(raw_calls.len());
    let mut outcomes = Vec::with_capacity(raw_calls.len());
    for (id, failed, content) in raw_calls {
        calls.push((id.to_owned(), failed));
        let (mut output, mut exit) = extract_raw_output(content);
        let mut patch = None;
        if single && let Some(meta) = result_meta {
            let (meta_output, meta_exit) = extract_raw_output(meta);
            if (output.is_none() || (meta_output.is_some() && meta.is_object()))
                && let Some(mo) = meta_output
            {
                output = Some(mo);
            }
            exit = exit.or(meta_exit);
            if let Some(sp) = meta.get("structuredPatch") {
                let file_path = meta.get("filePath").and_then(Value::as_str);
                patch = patch_from_structured(file_path, sp);
            }
        }
        outcomes.push(ToolOutcomeRecord {
            id: id.to_owned(),
            failed,
            output,
            exit,
            patch,
        });
    }
    let parent_tool_use_id = message
        .get("parent_tool_use_id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    Said::ToolResults {
        calls,
        outcomes,
        nested: parent_tool_use_id.is_some(),
        parent_tool_use_id,
    }
}

/// An assistant message: its words, its tool calls, whether it thinks.
fn assistant(message: &serde_json::Map<String, Value>) -> Said {
    let blocks = blocks(message);
    let words: Vec<&str> = blocks
        .iter()
        .filter(|block| block.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|block| block.get("text").and_then(Value::as_str))
        .collect();
    let tools: Vec<ToolUse> = blocks
        .iter()
        .filter(|block| block.get("type").and_then(Value::as_str) == Some("tool_use"))
        .filter_map(|block| {
            let id = block.get("id").and_then(Value::as_str)?;
            Some(ToolUse {
                id: id.to_owned(),
                name: block
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                input: block.get("input").cloned().unwrap_or(Value::Null),
            })
        })
        .collect();
    let tool = blocks
        .iter()
        .rev()
        .find(|block| block.get("type").and_then(Value::as_str) == Some("tool_use"))
        .map(|block| {
            (
                block
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                block.get("input").cloned().unwrap_or(Value::Null),
            )
        });
    let parent_tool_use_id = message
        .get("parent_tool_use_id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    Said::Assistant {
        text: words.join(" ").trim().to_owned(),
        tool,
        calls: call_ids(blocks),
        tools,
        thinking: blocks.iter().any(|block| {
            matches!(
                block.get("type").and_then(Value::as_str),
                Some("thinking" | "redacted_thinking")
            )
        }),
        nested: parent_tool_use_id.is_some(),
        parent_tool_use_id,
        rate_limited: message.get("error").and_then(Value::as_str) == Some("rate_limit"),
    }
}

/// A message's content blocks.
fn blocks(message: &serde_json::Map<String, Value>) -> &[Value] {
    message
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
}

/// The ids of the tool calls among `blocks`.
fn call_ids(blocks: &[Value]) -> Vec<String> {
    blocks
        .iter()
        .filter(|block| block.get("type").and_then(Value::as_str) == Some("tool_use"))
        .filter_map(|block| block.get("id").and_then(Value::as_str))
        .map(str::to_owned)
        .collect()
}

/// The session's background tasks running now, its own: not ambient ones or sub-tasks.
fn background_tasks(message: &serde_json::Map<String, Value>) -> Said {
    let tasks = message
        .get("tasks")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|task| !truthy(task.get("ambient")) && !truthy(task.get("parent_task_id")))
        .map(|task| {
            let field = |key: &str| {
                task.get(key)
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned()
            };
            (field("task_id"), field("description"), field("task_type"))
        })
        .collect();
    Said::BackgroundTasks { tasks }
}

/// A JSON value that counts as set: not null, false, 0 or empty.
fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(set)) => *set,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|n| n != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// Seconds since 1970 as an instant; none for nothing, zero or not a number.
fn seconds(value: &Value) -> Option<Timestamp> {
    let seconds = value.as_f64().filter(|seconds| *seconds > 0.0)?;
    #[expect(
        clippy::cast_possible_truncation,
        reason = "a reset time in seconds, far inside i64's range"
    )]
    let millis = (seconds * 1000.0).round() as i64;
    Timestamp::from_millisecond(millis).ok()
}

/// A user message with `text`, as the agent SDK writes one.
#[must_use]
pub(super) fn user_message(text: &str) -> String {
    json!({
        "type": "user",
        "message": { "role": "user", "content": text },
        "parent_tool_use_id": null,
        "session_id": "",
    })
    .to_string()
}

/// The `initialize` control request, with `append` after the CLI's own system prompt.
#[must_use]
pub(super) fn initialize(id: &str, append: &str) -> String {
    json!({
        "type": "control_request",
        "request_id": id,
        "request": { "subtype": "initialize", "appendSystemPrompt": append },
    })
    .to_string()
}

/// The `interrupt` control request: the turn in flight stops (its result still comes).
#[must_use]
pub(super) fn interrupt(id: &str) -> String {
    json!({
        "type": "control_request",
        "request_id": id,
        "request": { "subtype": "interrupt" },
    })
    .to_string()
}

/// The `stop_task` control request: the session's background task `task` stops.
#[must_use]
pub(super) fn stop_task(id: &str, task: &str) -> String {
    json!({
        "type": "control_request",
        "request_id": id,
        "request": { "subtype": "stop_task", "task_id": task },
    })
    .to_string()
}

/// The answer to a control request the server does not serve.
#[must_use]
pub(super) fn unsupported(id: &str, subtype: &str) -> String {
    json!({
        "type": "control_response",
        "response": {
            "subtype": "error",
            "request_id": id,
            "error": format!("Unsupported control request subtype: {subtype}"),
        },
    })
    .to_string()
}

/// The variable the room's MCP token is passed in: the CLI expands `${NAME}` in its
/// `--mcp-config`, so the token stays off the command line (which any local user can read).
pub const MCP_TOKEN_VAR: &str = "EMBERHUT_MCP_TOKEN";

/// The `--mcp-config` value naming the server's MCP endpoint at `url`, called with the token
/// in [`MCP_TOKEN_VAR`].
#[must_use]
pub(super) fn mcp_config(server: &str, url: &str) -> String {
    let mut servers = serde_json::Map::new();
    servers.insert(
        server.to_owned(),
        json!({
            "type": "http",
            "url": url,
            "headers": { "Authorization": format!("Bearer ${{{MCP_TOKEN_VAR}}}") },
        }),
    );
    json!({ "mcpServers": servers }).to_string()
}

#[cfg(test)]
mod tests {
    use emberhut_api::mcp::SERVER_NAME;
    use emberhut_api::paths::MCP_ROOM;

    use super::*;

    #[test]
    fn the_cli_s_messages_read_as_a_turn_needs_them() {
        assert_eq!(
            Said::read(r#"{"type":"system","subtype":"init","session_id":"s-1"}"#),
            Said::Init {
                session_id: "s-1".to_owned()
            }
        );
        let said = Said::read(
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Let me look."},
            {"type":"tool_use","id":"t-1","name":"Bash","input":{"command":"ls"}}]}}"#,
        );
        assert_eq!(
            said,
            Said::Assistant {
                text: "Let me look.".to_owned(),
                tool: Some(("Bash".to_owned(), json!({ "command": "ls" }))),
                calls: vec!["t-1".to_owned()],
                tools: vec![ToolUse {
                    id: "t-1".to_owned(),
                    name: "Bash".to_owned(),
                    input: json!({ "command": "ls" }),
                }],
                thinking: false,
                nested: false,
                parent_tool_use_id: None,
                rate_limited: false,
            }
        );
        assert_eq!(
            Said::read(
                r#"{"type":"rate_limit_event","rate_limit_info":{"status":"rejected",
                "rateLimitType":"five_hour","resetsAt":1764151200}}"#
            ),
            Said::RateLimit {
                rejected: true,
                kind: Some("five_hour".to_owned()),
                resets_at: Timestamp::from_second(1_764_151_200).ok(),
            }
        );
        assert_eq!(
            Said::read(
                r#"{"type":"result","subtype":"error_during_execution","is_error":true,
                "errors":[" boom ",""]}"#
            ),
            Said::Result {
                subtype: "error_during_execution".to_owned(),
                is_error: true,
                text: "boom".to_owned(),
            }
        );
        assert_eq!(Said::read("not json"), Said::Other);
        assert_eq!(Said::read(r#"{"type":"keep_alive"}"#), Said::Other);
    }

    #[test]
    fn thinking_compaction_and_tool_results_are_read() {
        // As the CLI writes them: thinking counted as it streams, then its (often empty) block.
        assert_eq!(
            Said::read(
                r#"{"type":"system","subtype":"thinking_tokens","estimated_tokens":50,
                "estimated_tokens_delta":50}"#
            ),
            Said::Thinking
        );
        let said = Said::read(
            r#"{"type":"assistant","parent_tool_use_id":null,"message":{"content":[
            {"type":"thinking","thinking":"","signature":"x"}]}}"#,
        );
        assert!(matches!(
            said,
            Said::Assistant { thinking: true, nested: false, ref calls, ref text, .. }
                if calls.is_empty() && text.is_empty()
        ));
        let helper = Said::read(
            r#"{"type":"assistant","parent_tool_use_id":"t-9","message":{"content":[
            {"type":"tool_use","id":"t-10","name":"Read","input":{}}]}}"#,
        );
        assert!(matches!(helper, Said::Assistant { nested: true, .. }));
        assert_eq!(
            Said::read(
                r#"{"type":"user","message":{"content":[
                {"type":"tool_result","tool_use_id":"t-1","content":"ok"},
                {"type":"tool_result","tool_use_id":"t-2","content":"no","is_error":true}]}}"#
            ),
            Said::ToolResults {
                calls: vec![("t-1".to_owned(), false), ("t-2".to_owned(), true)],
                outcomes: vec![
                    ToolOutcomeRecord {
                        id: "t-1".to_owned(),
                        failed: false,
                        output: Some("ok".to_owned()),
                        exit: None,
                        patch: None,
                    },
                    ToolOutcomeRecord {
                        id: "t-2".to_owned(),
                        failed: true,
                        output: Some("no".to_owned()),
                        exit: None,
                        patch: None,
                    },
                ],
                nested: false,
                parent_tool_use_id: None,
            }
        );

        let patched = Said::read(
            r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t-3","content":"updated"}]},
            "tool_use_result":{"filePath":"src/lib.rs","structuredPatch":[{"oldStart":1,"oldLines":1,"newStart":1,"newLines":2,"lines":[" old","+new"]}]}}"#,
        );
        let Said::ToolResults { outcomes, .. } = patched else {
            panic!("expected ToolResults");
        };
        assert_eq!(outcomes.len(), 1);
        let patch = outcomes[0].patch.as_ref().unwrap();
        assert_eq!(patch.file_path.as_deref(), Some("src/lib.rs"));
        assert_eq!(patch.added, 1);
        assert!(patch.diff.contains("+new"));
        assert_eq!(
            Said::read(r#"{"type":"user","message":{"content":"hi"}}"#),
            Said::Other
        );
        assert_eq!(
            Said::read(r#"{"type":"system","subtype":"status","status":"compacting"}"#),
            Said::Compacting
        );
        assert_eq!(
            Said::read(r#"{"type":"system","subtype":"status","status":null}"#),
            Said::Other
        );
        assert_eq!(
            Said::read(r#"{"type":"system","subtype":"compact_boundary"}"#),
            Said::Compacted
        );
    }

    #[test]
    fn the_server_s_lines_are_the_sdk_s() {
        let user: Value = serde_json::from_str(&user_message("hi")).unwrap();
        assert_eq!(user["message"], json!({ "role": "user", "content": "hi" }));
        let url = format!("http://127.0.0.1:1{MCP_ROOM}");
        let config: Value = serde_json::from_str(&mcp_config(SERVER_NAME, &url)).unwrap();
        assert_eq!(config["mcpServers"][SERVER_NAME]["url"], url);
        assert_eq!(
            config["mcpServers"][SERVER_NAME]["headers"]["Authorization"],
            "Bearer ${EMBERHUT_MCP_TOKEN}"
        );
        let init: Value = serde_json::from_str(&initialize("i", "rules")).unwrap();
        assert_eq!(init["request"]["appendSystemPrompt"], "rules");
        let stop: Value = serde_json::from_str(&interrupt("x")).unwrap();
        assert_eq!(stop["request"]["subtype"], "interrupt");
        let no: Value = serde_json::from_str(&unsupported("r", "can_use_tool")).unwrap();
        assert_eq!(no["response"]["subtype"], "error");
    }

    #[test]
    fn partial_stream_events_decode_text_and_thinking_deltas() {
        assert_eq!(
            Said::read(
                r#"{"type":"stream_event","parent_tool_use_id":null,"event":{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}}"#
            ),
            Said::ThinkingStart
        );
        assert_eq!(
            Said::read(
                r#"{"type":"stream_event","parent_tool_use_id":null,"event":{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"**Plan**\nLook"}}}"#
            ),
            Said::ThinkingDelta("**Plan**\nLook".to_owned())
        );
        assert_eq!(
            Said::read(
                r#"{"type":"stream_event","parent_tool_use_id":null,"event":{"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}}"#
            ),
            Said::TextStart
        );
        assert_eq!(
            Said::read(
                r#"{"type":"stream_event","parent_tool_use_id":null,"event":{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Hello"}}}"#
            ),
            Said::TextDelta("Hello".to_owned())
        );
        assert_eq!(
            Said::read(
                r#"{"type":"stream_event","parent_tool_use_id":"sub-1","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"nested"}}}"#
            ),
            Said::Other,
            "nested helper deltas do not leak into the room answer stream"
        );
    }
}
