//! Documented local transcript tailer for Antigravity ACP subagents.
//!
//! When an ACP session calls `invoke_subagent`, the stdout JSON-RPC stream emits only a short
//! asynchronous launch acknowledgement. Antigravity persists the launched child `conversationId`
//! and the child's live steps in `<brain>/<conversationId>/.system_generated/logs/transcript.jsonl`.
//! This tailer watches only from the parent's current byte offset at turn start and fails
//! silently whenever local transcripts are absent (e.g. mocked/remote runs).

use std::collections::{HashSet, VecDeque};
use std::io::{Read as _, Seek as _, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::Value;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

use crate::services::live_steps::{thought_heading, tool_label};

/// Polling cadence while at least one ACP subagent is active during a turn.
const POLL_INTERVAL: Duration = Duration::from_millis(200);

/// Live updates discovered from local ACP transcript files.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum TranscriptUpdate {
    /// Discovered the child `conversationId` launched for `call_id`.
    Attached {
        call_id: String,
        conversation_id: String,
    },
    /// Observed a step, heading, tool call, or model name inside the child transcript.
    Progress {
        call_id: String,
        step: Option<String>,
        model: Option<String>,
        increment_tool: bool,
    },
    /// Observed completion of the child conversation in parent or child transcript logs.
    Ended { call_id: String, failed: bool },
}

/// Default Antigravity CLI transcript root (`$HOME/.gemini/antigravity-cli/brain`).
#[must_use]
pub(crate) fn default_transcripts_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .filter(|h| !h.is_empty())
        .map(PathBuf::from)
        .map(|home| home.join(".gemini/antigravity-cli/brain"))
}

/// Turn-scoped watcher that stays idle (zero background tasks) unless `invoke_subagent` runs.
#[derive(Debug)]
pub(crate) struct SubagentWatcher {
    root: Option<PathBuf>,
    parent_session_id: String,
    parent_start_offset: u64,
    spawn_tx: Option<mpsc::UnboundedSender<String>>,
    updates_rx: mpsc::UnboundedReceiver<TranscriptUpdate>,
    updates_tx: mpsc::UnboundedSender<TranscriptUpdate>,
    stop: CancellationToken,
}

impl SubagentWatcher {
    /// Prepares watcher state at the start of a turn without spawning any background task yet.
    pub(crate) fn prepare(
        root: Option<PathBuf>,
        parent_session_id: String,
        parent_stop: &CancellationToken,
    ) -> Self {
        let parent_start_offset = root
            .as_deref()
            .map(|r| transcript_path(r, &parent_session_id))
            .and_then(|p| std::fs::metadata(p).ok().map(|m| m.len()))
            .unwrap_or(0);
        let (updates_tx, updates_rx) = mpsc::unbounded_channel();
        Self {
            root,
            parent_session_id,
            parent_start_offset,
            spawn_tx: None,
            updates_rx,
            updates_tx,
            stop: parent_stop.child_token(),
        }
    }

    /// Starts the background poller on first `invoke_subagent` launch and queues `call_id`.
    pub(crate) fn track_spawn(&mut self, call_id: String) {
        let Some(root) = self.root.clone() else {
            return;
        };
        if let Some(tx) = &self.spawn_tx {
            drop(tx.send(call_id));
            return;
        }
        let (spawn_tx, spawn_rx) = mpsc::unbounded_channel();
        drop(spawn_tx.send(call_id));
        self.spawn_tx = Some(spawn_tx);
        let parent_id = self.parent_session_id.clone();
        let parent_offset = self.parent_start_offset;
        let updates_tx = self.updates_tx.clone();
        let stop = self.stop.clone();
        tokio::spawn(async move {
            poll_loop(root, parent_id, parent_offset, spawn_rx, updates_tx, stop).await;
        });
    }

    /// Whether background tailing has been started for this turn.
    pub(crate) const fn is_active(&self) -> bool {
        self.spawn_tx.is_some()
    }

    /// Receives the next live transcript update, if the watcher is active.
    pub(crate) async fn recv(&mut self) -> Option<TranscriptUpdate> {
        self.updates_rx.recv().await
    }
}

impl Drop for SubagentWatcher {
    fn drop(&mut self) {
        self.stop.cancel();
    }
}

fn transcript_path(root: &Path, conversation_id: &str) -> PathBuf {
    root.join(conversation_id)
        .join(".system_generated")
        .join("logs")
        .join("transcript.jsonl")
}

#[derive(Debug)]
struct TrackedChild {
    call_id: String,
    conversation_id: String,
    offset: u64,
    ended: bool,
}

#[derive(Debug)]
struct TailState {
    root: PathBuf,
    parent_path: PathBuf,
    parent_offset: u64,
    pending_calls: VecDeque<String>,
    seen_children: HashSet<String>,
    children: Vec<TrackedChild>,
}

impl TailState {
    fn new(root: PathBuf, parent_id: &str, parent_offset: u64) -> Self {
        Self {
            parent_path: transcript_path(&root, parent_id),
            root,
            parent_offset,
            pending_calls: VecDeque::new(),
            seen_children: HashSet::new(),
            children: Vec::new(),
        }
    }

    fn add_spawn(&mut self, call_id: String) {
        self.pending_calls.push_back(call_id);
    }

    fn poll_once(&mut self) -> Vec<TranscriptUpdate> {
        let mut out = Vec::new();
        for entry in read_new_json_lines(&self.parent_path, &mut self.parent_offset) {
            self.process_parent_entry(&entry, &mut out);
        }
        for child in &mut self.children {
            if child.ended {
                continue;
            }
            let path = transcript_path(&self.root, &child.conversation_id);
            for entry in read_new_json_lines(&path, &mut child.offset) {
                if process_child_entry(&child.call_id, &entry, &mut out) {
                    child.ended = true;
                    break;
                }
            }
        }
        out
    }

    fn process_parent_entry(&mut self, entry: &Value, out: &mut Vec<TranscriptUpdate>) {
        let content = entry.get("content").and_then(Value::as_str).unwrap_or("");
        if content.is_empty() {
            return;
        }
        let kind = entry.get("type").and_then(Value::as_str).unwrap_or("");
        if kind == "GENERIC"
            && let Some(conv_id) = extract_conversation_id(content)
            && !self.seen_children.contains(&conv_id)
            && let Some(call_id) = self.pending_calls.pop_front()
        {
            self.seen_children.insert(conv_id.clone());
            self.children.push(TrackedChild {
                call_id: call_id.clone(),
                conversation_id: conv_id.clone(),
                offset: 0,
                ended: false,
            });
            out.push(TranscriptUpdate::Attached {
                call_id,
                conversation_id: conv_id,
            });
            return;
        }

        if kind == "SYSTEM_MESSAGE" {
            for child in &mut self.children {
                if !child.ended
                    && (content.contains(&format!("sender={}", child.conversation_id))
                        || content.contains(&format!("sender=\"{}\"", child.conversation_id)))
                {
                    child.ended = true;
                    out.push(TranscriptUpdate::Ended {
                        call_id: child.call_id.clone(),
                        failed: false,
                    });
                }
            }
        }
    }
}

async fn poll_loop(
    root: PathBuf,
    parent_id: String,
    parent_offset: u64,
    mut spawn_rx: mpsc::UnboundedReceiver<String>,
    updates_tx: mpsc::UnboundedSender<TranscriptUpdate>,
    stop: CancellationToken,
) {
    let mut state = TailState::new(root, &parent_id, parent_offset);
    let mut interval = tokio::time::interval(POLL_INTERVAL);
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            () = stop.cancelled() => break,
            maybe_call = spawn_rx.recv() => {
                if let Some(call_id) = maybe_call {
                    state.add_spawn(call_id);
                } else {
                    break;
                }
            }
            _ = interval.tick() => {
                while let Ok(call_id) = spawn_rx.try_recv() {
                    state.add_spawn(call_id);
                }
                for update in state.poll_once() {
                    if updates_tx.send(update).is_err() {
                        return;
                    }
                }
            }
        }
    }
}

fn process_child_entry(call_id: &str, entry: &Value, out: &mut Vec<TranscriptUpdate>) -> bool {
    if entry.get("type").and_then(Value::as_str) != Some("PLANNER_RESPONSE") {
        return false;
    }
    let model = entry
        .get("model")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .map(str::to_owned);
    let tool_calls = entry
        .get("tool_calls")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    if !tool_calls.is_empty() {
        for tc in tool_calls {
            let name = tc.get("name").and_then(Value::as_str).unwrap_or_default();
            let args = tc
                .get("args")
                .or_else(|| tc.get("arguments"))
                .unwrap_or(&Value::Null);
            let label = if name == "send_message" {
                "Reporting findings to parent".to_owned()
            } else {
                tool_label(name, args, None)
            };
            out.push(TranscriptUpdate::Progress {
                call_id: call_id.to_owned(),
                step: Some(label),
                model: model.clone(),
                increment_tool: true,
            });
        }
        return false;
    }

    if let Some(thinking) = entry.get("thinking").and_then(Value::as_str)
        && let Some(heading) = thought_heading(thinking)
    {
        out.push(TranscriptUpdate::Progress {
            call_id: call_id.to_owned(),
            step: Some(heading),
            model: model.clone(),
            increment_tool: false,
        });
    } else if let Some(model) = model {
        out.push(TranscriptUpdate::Progress {
            call_id: call_id.to_owned(),
            step: None,
            model: Some(model),
            increment_tool: false,
        });
    }

    let status_done = entry.get("status").and_then(Value::as_str) == Some("DONE");
    let has_response = entry
        .get("response")
        .or_else(|| entry.get("content"))
        .and_then(Value::as_str)
        .is_some_and(|s| !s.trim().is_empty());
    if status_done && has_response {
        out.push(TranscriptUpdate::Ended {
            call_id: call_id.to_owned(),
            failed: false,
        });
        return true;
    }
    false
}

fn read_new_json_lines(path: &Path, offset: &mut u64) -> Vec<Value> {
    let Ok(mut file) = std::fs::File::open(path) else {
        return Vec::new();
    };
    let Ok(meta) = file.metadata() else {
        return Vec::new();
    };
    let len = meta.len();
    if len < *offset {
        *offset = 0;
    }
    if len == *offset {
        return Vec::new();
    }
    if file.seek(SeekFrom::Start(*offset)).is_err() {
        return Vec::new();
    }
    let to_read = usize::try_from(len - *offset).unwrap_or(0);
    let mut buf = vec![0_u8; to_read];
    let Ok(n) = file.read(&mut buf) else {
        return Vec::new();
    };
    buf.truncate(n);
    let Some(last_nl) = buf.iter().rposition(|&b| b == b'\n') else {
        return Vec::new();
    };
    *offset += u64::try_from(last_nl + 1).unwrap_or(0);
    let text = String::from_utf8_lossy(&buf[..=last_nl]);
    text.lines()
        .filter_map(|line| serde_json::from_str::<Value>(line.trim()).ok())
        .collect()
}

fn extract_conversation_id(content: &str) -> Option<String> {
    if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(content)
        && let Some(id) = find_conv_id_in_value(&Value::Object(map))
    {
        return Some(id);
    }
    for needle in ["\"conversationId\"", "\"conversation_id\""] {
        let mut search_from = 0;
        while let Some(rel) = content[search_from..].find(needle) {
            let after_key = search_from + rel + needle.len();
            let rest = content[after_key..].trim_start();
            if let Some(after_colon) = rest.strip_prefix(':') {
                let val = after_colon.trim_start();
                if let Some(quoted) = val.strip_prefix('"')
                    && let Some(end) = quoted.find('"')
                {
                    let candidate = &quoted[..end];
                    if looks_like_id(candidate) {
                        return Some(candidate.to_owned());
                    }
                }
            }
            search_from = after_key;
        }
    }
    None
}

fn find_conv_id_in_value(v: &Value) -> Option<String> {
    match v {
        Value::Object(map) => {
            if let Some(id) = map
                .get("conversationId")
                .or_else(|| map.get("conversation_id"))
                .and_then(Value::as_str)
                .filter(|s| looks_like_id(s))
            {
                return Some(id.to_owned());
            }
            map.values().find_map(find_conv_id_in_value)
        }
        Value::Array(arr) => arr.iter().find_map(find_conv_id_in_value),
        _ => None,
    }
}

fn looks_like_id(s: &str) -> bool {
    let trimmed = s.trim();
    trimmed.len() >= 8
        && trimmed.len() <= 64
        && trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

#[cfg(test)]
mod tests {
    use std::io::Write as _;

    use serde_json::json;

    use super::*;

    fn append_line(path: &Path, line: &Value) {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        let mut f = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .unwrap();
        writeln!(f, "{line}").unwrap();
    }

    #[test]
    fn correlates_parent_and_child_transcripts_without_errors_when_absent() {
        let dir = tempfile::tempdir().unwrap();
        let parent_id = "00000000-0000-0000-0000-000000000001";
        let child_id = "00000000-0000-0000-0000-000000000002";

        let mut state = TailState::new(dir.path().to_path_buf(), parent_id, 0);
        // No files yet: silent empty poll.
        assert_eq!(state.poll_once(), Vec::new());

        state.add_spawn("call-sub-1".to_owned());
        let parent_log = transcript_path(dir.path(), parent_id);
        append_line(
            &parent_log,
            &json!({
                "type": "GENERIC",
                "source": "MODEL",
                "content": format!("Launch result: {{\"conversationId\": \"{child_id}\"}}")
            }),
        );

        let child_log = transcript_path(dir.path(), child_id);
        append_line(
            &child_log,
            &json!({
                "type": "PLANNER_RESPONSE",
                "source": "MODEL",
                "status": "DONE",
                "model": "gemini-flash-lite",
                "tool_calls": [
                    { "name": "read_file", "args": { "Path": "src/lib.rs" } }
                ]
            }),
        );

        let updates = state.poll_once();
        assert_eq!(
            updates,
            vec![
                TranscriptUpdate::Attached {
                    call_id: "call-sub-1".to_owned(),
                    conversation_id: child_id.to_owned(),
                },
                TranscriptUpdate::Progress {
                    call_id: "call-sub-1".to_owned(),
                    step: Some("Reading lib.rs".to_owned()),
                    model: Some("gemini-flash-lite".to_owned()),
                    increment_tool: true,
                },
            ]
        );

        append_line(
            &child_log,
            &json!({
                "type": "PLANNER_RESPONSE",
                "source": "MODEL",
                "status": "DONE",
                "model": "gemini-flash-lite",
                "tool_calls": [],
                "response": "Found the bug."
            }),
        );
        let done_updates = state.poll_once();
        assert_eq!(
            done_updates,
            vec![
                TranscriptUpdate::Progress {
                    call_id: "call-sub-1".to_owned(),
                    step: None,
                    model: Some("gemini-flash-lite".to_owned()),
                    increment_tool: false,
                },
                TranscriptUpdate::Ended {
                    call_id: "call-sub-1".to_owned(),
                    failed: false,
                },
            ]
        );
    }

    #[test]
    fn skips_historical_parent_lines_via_start_offset() {
        let dir = tempfile::tempdir().unwrap();
        let parent_id = "00000000-0000-0000-0000-000000000010";
        let old_child = "00000000-0000-0000-0000-000000000011";
        let parent_log = transcript_path(dir.path(), parent_id);
        append_line(
            &parent_log,
            &json!({
                "type": "GENERIC",
                "content": format!("{{\"conversationId\":\"{old_child}\"}}")
            }),
        );
        let start_offset = std::fs::metadata(&parent_log).unwrap().len();
        let mut state = TailState::new(dir.path().to_path_buf(), parent_id, start_offset);
        state.add_spawn("call-new".to_owned());
        assert_eq!(state.poll_once(), Vec::new());
    }
}
