//! A turn's activity: its calls in flight, its stretches of thinking and its trail of steps,
//! said on the room's live value as one change per event.
//!
//! The status line (`doing`) is the latest call still running; once none runs, the stretch's
//! thought (a heading, a plan's step) or [`THINKING`], unless the answer is being written. The
//! trail (`steps`) has a step per call (done or failed when it ends), per stretch of thinking the
//! agent reported (done when the next call, the answer or compaction comes) and per compaction:
//! the live stream receives the latest [`MAX_STEPS`] light steps, while the turn's persisted
//! trace keeps up to [`TRACE_MAX_STEPS`] steps with masked details.

use std::collections::HashSet;

use opensecond_api::live::{
    LiveActivityGroup, LivePlanItem, LiveStep, LiveStepKind, LiveStepStatus, LiveSubagent,
    LiveSubagentStatus, MAX_STEPS, StepDetail,
};
use opensecond_api::trace::MAX_STEPS as TRACE_MAX_STEPS;
use opensecond_core::trace::mask_trace_text;
use serde_json::Value;

use super::detail::{ToolOutcome, apply_outcome, sanitize_detail};
use super::groups::group_steps;
use super::plan::active_plan_label;
use super::{COMPACTING, THINKING, bare_name, status_line, thought_heading};
use crate::convert::timestamp_to_api;
use crate::services::private::PrivatePaths;
use crate::services::talk::LiveSink;

/// Maximum recent subagent action lines retained on [`LiveSubagent::recent_steps`].
const MAX_SUBAGENT_RECENT_STEPS: usize = 6;

/// Masks any secrets inside `line` without extra allocation when nothing was redacted.
fn mask_owned(line: String) -> String {
    let masked = mask_trace_text(&line);
    if masked == line { line } else { masked }
}

/// A turn's full recorded trace, kept on [`LiveSink`] for persistence with the assistant answer.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct RecordedTrace {
    /// Its steps in order, oldest first, capped at [`TRACE_MAX_STEPS`].
    pub(crate) steps: Vec<LiveStep>,
    /// Whether the turn produced more steps than [`TRACE_MAX_STEPS`].
    pub(crate) cut: bool,
    /// The runner session whose transcript holds the complete turn, when it ran on a hut.
    pub(crate) session: Option<String>,
}

#[derive(Debug)]
enum NoReplyGate {
    Off,
    Buffering(String),
    Released,
}

#[derive(Debug)]
enum ThoughtHeading {
    Open(Option<String>),
    Locked(Option<String>),
}

impl ThoughtHeading {
    fn current(&self) -> Option<String> {
        match self {
            Self::Open(h) | Self::Locked(h) => h.clone(),
        }
    }
}

/// A turn's live activity, said on its room's sink.
#[derive(Debug)]
pub struct Activity {
    live: LiveSink,
    /// The calls running, oldest first: each one's id and line.
    calls: Vec<(String, String)>,
    /// The line of the current stretch of thinking (a heading, or a plan's step), once one came.
    thought: Option<String>,
    /// The answer is being written since the last call.
    writing: bool,
    /// The live trail, oldest first, latest [`MAX_STEPS`] with light details.
    steps: Vec<LiveStep>,
    /// The turn's full trace, oldest first, first [`TRACE_MAX_STEPS`] with sanitized details.
    trace: Vec<LiveStep>,
    /// Call ids that touched a private path, whose detail must stay omitted.
    private_calls: HashSet<String>,
    /// Whether trace steps exceeded [`TRACE_MAX_STEPS`].
    trace_cut: bool,
    /// Runner session id, when running on a hut.
    session: Option<String>,
    /// Whether `finish` already flushed the trace to `live`.
    finished: bool,
    /// Steps given an id by the server so far.
    made: u32,
    /// Hold the opening text of non-owner turns until we know it isn't `NO_REPLY`.
    no_reply: NoReplyGate,
    /// Accumulated thinking text for extracting headings mid-stream.
    thought_buf: String,
    /// Masked thinking prefix already pushed to the live stream.
    thought_masked: String,
    /// Masked thinking heading state for the active thought block.
    thought_heading: ThoughtHeading,
    /// Structured live checklist for the active turn.
    plan: Vec<LivePlanItem>,
    /// Where [`Self::plan`] came from (`acp_steps`, `acp_plan`, `todo_write`).
    plan_source: Option<String>,
    /// Active and completed helper subagents in this turn.
    subagents: Vec<LiveSubagent>,
}

impl Activity {
    /// A turn's activity, said on `live`.
    #[must_use]
    pub fn new(live: LiveSink) -> Self {
        live.clear_trace();
        Self {
            live,
            calls: Vec::new(),
            thought: None,
            writing: false,
            steps: Vec::new(),
            trace: Vec::new(),
            private_calls: HashSet::new(),
            trace_cut: false,
            session: None,
            finished: false,
            made: 0,
            no_reply: NoReplyGate::Off,
            thought_buf: String::new(),
            thought_masked: String::new(),
            thought_heading: ThoughtHeading::Open(None),
            plan: Vec::new(),
            plan_source: None,
            subagents: Vec::new(),
        }
    }

    /// Holds opening text on event turns until it diverges from `NO_REPLY`.
    #[must_use]
    pub fn suppress_no_reply(mut self, suppress: bool) -> Self {
        self.no_reply = if suppress {
            NoReplyGate::Buffering(String::new())
        } else {
            NoReplyGate::Off
        };
        self
    }

    /// Records the runner session id whose transcript contains the full turn.
    pub fn set_session(&mut self, session: impl Into<String>) {
        self.session = Some(session.into());
    }

    /// The server's private paths for stripping private step details.
    #[must_use]
    pub(crate) const fn private(&self) -> &PrivatePaths {
        self.live.private()
    }

    /// Marks `id` as having touched a private path and clears any recorded detail for it.
    pub(crate) fn mark_private(&mut self, id: &str) {
        self.private_calls.insert(id.to_owned());
        if let Some(step) = live_step_mut(&mut self.steps, id) {
            step.detail = None;
        }
        if let Some(step) = live_step_mut(&mut self.trace, id) {
            step.detail = None;
        }
    }

    /// A call of `kind` started (or was heard of again): `line` is what it does.
    pub fn call_started(&mut self, id: &str, line: String, kind: LiveStepKind) {
        self.call_started_with(id, line, kind, None);
    }

    /// A call of `kind` started with optional `detail`: `line` is what it does.
    pub fn call_started_with(
        &mut self,
        id: &str,
        line: String,
        kind: LiveStepKind,
        detail: Option<StepDetail>,
    ) {
        let line = mask_owned(line);
        self.writing = false;
        self.thought = None;
        self.finished = false;
        self.end_running(&[LiveStepKind::Thinking], &LiveStepStatus::Done);
        if let Some(call) = self.calls.iter_mut().find(|(call, _)| call == id) {
            call.1.clone_from(&line);
        } else {
            self.calls.push((id.to_owned(), line.clone()));
        }
        let clean_detail = if self.private_calls.contains(id) {
            None
        } else {
            detail.and_then(|d| sanitize_detail(d, self.live.private()))
        };
        if live_step_mut(&mut self.trace, id).is_some()
            || live_step_mut(&mut self.steps, id).is_some()
        {
            if let Some(step) = live_step_mut(&mut self.steps, id) {
                step.label.clone_from(&line);
                step.status = LiveStepStatus::Running;
                if let Some(d) = &clean_detail {
                    step.detail = Some(d.light());
                }
            }
            if let Some(step) = live_step_mut(&mut self.trace, id) {
                step.label.clone_from(&line);
                step.status = LiveStepStatus::Running;
                if let Some(d) = clean_detail {
                    step.detail = Some(d);
                }
            }
        } else {
            self.push(id.to_owned(), kind, line.clone(), clean_detail);
        }
        self.show(Some(line));
    }

    /// A running call's line changed (the agent told more about it); the status line shows it
    /// when it is the latest call.
    pub fn call_changed(&mut self, id: &str, line: String) {
        self.call_changed_with(id, line, None, false);
    }

    /// A running call's line or detail changed; omits detail forever if `private_hit`.
    pub(crate) fn call_changed_with(
        &mut self,
        id: &str,
        line: String,
        detail: Option<StepDetail>,
        private_hit: bool,
    ) {
        let line = mask_owned(line);
        if private_hit {
            self.mark_private(id);
        }
        let latest = self.calls.last().is_some_and(|(call, _)| call == id);
        let Some(call) = self.calls.iter_mut().find(|(call, _)| call == id) else {
            return;
        };
        let label_changed = call.1 != line;
        let clean_detail = if self.private_calls.contains(id) {
            None
        } else {
            detail.and_then(|d| sanitize_detail(d, self.live.private()))
        };
        if !label_changed && clean_detail.is_none() && !private_hit {
            return;
        }
        self.finished = false;
        call.1.clone_from(&line);
        if let Some(step) = live_step_mut(&mut self.steps, id) {
            step.label.clone_from(&line);
            if self.private_calls.contains(id) {
                step.detail = None;
            } else if let Some(d) = &clean_detail {
                step.detail = Some(d.light());
            }
        }
        if let Some(step) = live_step_mut(&mut self.trace, id) {
            step.label.clone_from(&line);
            if self.private_calls.contains(id) {
                step.detail = None;
            } else if let Some(d) = clean_detail {
                step.detail = Some(d);
            }
        }
        self.show((latest && label_changed).then_some(line));
    }

    /// A call ended (`failed`: with an error): the latest one still running shows, else the
    /// assistant thinks again (unless its answer is being written).
    pub fn call_ended(&mut self, id: &str, failed: bool) {
        self.call_ended_with(id, failed, None);
    }

    /// A call ended (`failed`: with an error) with optional completion `outcome`.
    pub(crate) fn call_ended_with(
        &mut self,
        id: &str,
        failed: bool,
        outcome: Option<&ToolOutcome>,
    ) {
        let before = self.calls.len();
        self.calls.retain(|(call, _)| call != id);
        if self.calls.len() == before {
            return;
        }
        self.finished = false;
        self.thought = None;
        let status = if failed {
            LiveStepStatus::Failed
        } else {
            LiveStepStatus::Done
        };
        let is_private = self.private_calls.contains(id);
        let mut trace_updated = false;
        let final_detail = if let Some(step) = live_step_mut(&mut self.trace, id) {
            trace_updated = true;
            step.status = status.clone();
            if is_private {
                step.detail = None;
            } else {
                step.detail =
                    apply_outcome(step.detail.take(), failed, outcome, self.live.private());
            }
            step.detail.clone()
        } else {
            None
        };
        if let Some(step) = live_step_mut(&mut self.steps, id) {
            step.status = status;
            if is_private {
                step.detail = None;
            } else if trace_updated {
                step.detail = final_detail.map(|d| d.light());
            } else {
                step.detail =
                    apply_outcome(step.detail.take(), failed, outcome, self.live.private())
                        .map(|d| d.light());
            }
        }
        let line = if let Some((_, line)) = self.calls.last() {
            Some(line.clone())
        } else if self.writing {
            None
        } else {
            Some(THINKING.to_owned())
        };
        self.show(line);
    }

    /// The assistant thinks, with the thought's heading when it has one: shown while no call
    /// runs and the answer isn't being written; a stretch's heading stays until the next call.
    pub fn thinking(&mut self, heading: Option<String>) {
        if let Some(heading) = heading {
            self.thought = Some(mask_trace_text(&heading));
        }
        self.between(None);
    }

    /// The agent's plan moved to `step`: shown, like a thought's heading, between calls.
    pub fn planning(&mut self, step: String) {
        self.between(Some(mask_owned(step)));
    }

    /// Replaces the turn's live structured checklist from `source`.
    pub(crate) fn set_plan(&mut self, source: &str, items: Vec<LivePlanItem>) {
        if self.plan == items && self.plan_source.as_deref() == Some(source) {
            return;
        }
        self.plan_source = Some(source.to_owned());
        self.plan = items;
        self.live.plan(self.plan_source.clone(), &self.plan);
        if self.calls.is_empty()
            && !self.writing
            && self.thought.is_none()
            && let Some(label) = active_plan_label(&self.plan)
        {
            self.between(Some(status_line(&label)));
        }
    }

    /// Registers a helper subagent started under call `id`.
    pub(crate) fn subagent_started(&mut self, id: &str, role: String, model: Option<String>) {
        let role = mask_owned(role);
        let now = timestamp_to_api(jiff::Timestamp::now());
        if let Some(existing) = self.subagents.iter_mut().find(|s| s.id == id) {
            existing.role = role;
            if let Some(m) = model {
                existing.model = Some(m);
            }
            existing.status = LiveSubagentStatus::Running;
        } else {
            self.subagents.push(LiveSubagent {
                id: id.to_owned(),
                conversation_id: None,
                role,
                model,
                status: LiveSubagentStatus::Running,
                current_step: None,
                tool_count: 0,
                recent_steps: Vec::new(),
                started_at: Some(now),
                finished_at: None,
            });
        }
        self.live.subagents(&self.subagents);
    }

    /// Associates child ACP `conversation_id` with subagent call `id`.
    pub(crate) fn subagent_attach_conversation(&mut self, id: &str, conversation_id: String) {
        if let Some(sub) = self.subagents.iter_mut().find(|s| s.id == id)
            && sub.conversation_id.as_deref() != Some(conversation_id.as_str())
        {
            sub.conversation_id = Some(conversation_id);
            self.live.subagents(&self.subagents);
        }
    }

    /// Updates live subagent progress (`step`, discovered `model`, and/or `tool_count`).
    pub(crate) fn subagent_progress(
        &mut self,
        id: &str,
        step: Option<String>,
        model: Option<String>,
        increment_tool: bool,
    ) {
        let Some(sub) = self.subagents.iter_mut().find(|s| s.id == id) else {
            return;
        };
        let mut changed = false;
        if let Some(model) = model
            && sub.model.as_deref() != Some(model.as_str())
        {
            sub.model = Some(model);
            changed = true;
        }
        if increment_tool {
            sub.tool_count = sub.tool_count.saturating_add(1);
            changed = true;
        }
        if let Some(raw_step) = step {
            let clean = mask_owned(raw_step.trim().to_owned());
            if !clean.is_empty() {
                if sub.current_step.as_deref() != Some(clean.as_str()) {
                    sub.current_step = Some(clean.clone());
                    changed = true;
                }
                if sub.recent_steps.last().map(String::as_str) != Some(clean.as_str()) {
                    sub.recent_steps.push(clean);
                    if sub.recent_steps.len() > MAX_SUBAGENT_RECENT_STEPS {
                        let over = sub.recent_steps.len() - MAX_SUBAGENT_RECENT_STEPS;
                        sub.recent_steps.drain(..over);
                    }
                    changed = true;
                }
            }
        }
        if changed {
            self.live.subagents(&self.subagents);
        }
    }

    /// Marks subagent `id` as finished (`Done` or `Failed`).
    pub(crate) fn subagent_ended(&mut self, id: &str, failed: bool) {
        let Some(sub) = self.subagents.iter_mut().find(|s| s.id == id) else {
            return;
        };
        let next = if failed {
            LiveSubagentStatus::Failed
        } else {
            LiveSubagentStatus::Done
        };
        if sub.status == next && sub.finished_at.is_some() {
            return;
        }
        sub.status = next;
        if sub.finished_at.is_none() {
            sub.finished_at = Some(timestamp_to_api(jiff::Timestamp::now()));
        }
        self.live.subagents(&self.subagents);
    }

    /// The agent compacts its conversation.
    pub fn compacting(&mut self) {
        self.end_running(&[LiveStepKind::Thinking], &LiveStepStatus::Done);
        if !self.running(&LiveStepKind::System) {
            let id = self.made_id("system");
            self.push(id, LiveStepKind::System, COMPACTING.to_owned(), None);
        }
        self.show(Some(COMPACTING.to_owned()));
    }

    /// The agent finished compacting: it thinks again, unless a call runs.
    pub fn compacted(&mut self) {
        self.thought = None;
        self.end_running(&[LiveStepKind::System], &LiveStepStatus::Done);
        if !self.between(None) {
            self.show(None);
        }
    }

    /// A line of the assistant's own (its note, or a helper agent's call) for its status.
    pub fn note(&self, line: String) {
        self.show(Some(mask_owned(line)));
    }

    /// The answer so far: it shows as it is written, and ends the stretch of thinking.
    pub fn writing(&mut self, text: String) {
        self.writing = true;
        let ended = self.end_running(&[LiveStepKind::Thinking], &LiveStepStatus::Done);
        if ended {
            self.show(None);
        }
        self.live.writing(text);
    }

    /// Starts a fresh answer text block, ending any open stretch of thinking.
    pub fn text_start(&mut self) {
        self.writing = true;
        let ended = self.end_running(&[LiveStepKind::Thinking], &LiveStepStatus::Done);
        if ended {
            self.show(None);
        }
        match &mut self.no_reply {
            NoReplyGate::Off => self.live.text_start(),
            NoReplyGate::Buffering(buf) => buf.clear(),
            NoReplyGate::Released => {
                self.no_reply = NoReplyGate::Buffering(String::new());
            }
        }
    }

    /// Streams an incremental reply text chunk, holding `NO_REPLY` prefixes on event turns.
    pub fn text_delta(&mut self, chunk: &str) {
        if chunk.is_empty() {
            return;
        }
        self.writing = true;
        let ended = self.end_running(&[LiveStepKind::Thinking], &LiveStepStatus::Done);
        if ended {
            self.show(None);
        }
        if let NoReplyGate::Buffering(buf) = &mut self.no_reply {
            buf.push_str(chunk);
            let trimmed = buf.trim();
            if buf.len() <= 64 && "NO_REPLY".starts_with(trimmed) {
                return;
            }
            let buffered = std::mem::take(buf);
            self.no_reply = NoReplyGate::Released;
            self.live.text_start();
            self.live.text_delta(&buffered);
            return;
        }
        self.live.text_delta(chunk);
    }

    /// Starts a fresh thinking block.
    pub fn think_start(&mut self) {
        self.thought_buf.clear();
        self.thought_masked.clear();
        self.thought_heading = ThoughtHeading::Open(None);
        self.thinking(None);
        self.live.think_start();
    }

    /// Streams an incremental thinking summary chunk (masked), updating the heading when one
    /// forms at the start of the thought.
    pub fn think_delta(&mut self, chunk: &str) {
        if chunk.is_empty() {
            return;
        }
        self.thought_buf.push_str(chunk);
        if let ThoughtHeading::Open(slot) = &mut self.thought_heading {
            if let Some(heading) = thought_heading(&self.thought_buf) {
                *slot = Some(mask_trace_text(&heading));
            }
            if self.thought_buf.trim_start().contains('\n') {
                self.thought_heading = ThoughtHeading::Locked(slot.take());
            }
        }
        let max_bytes = crate::services::live::MAX_LIVE_THINKING_BYTES;
        if self.thought_buf.len() > max_bytes {
            let mut cut = self.thought_buf.len() - max_bytes;
            while cut < self.thought_buf.len() && !self.thought_buf.is_char_boundary(cut) {
                cut += 1;
            }
            self.thought_buf.drain(..cut);
            let current = self.thought_heading.current();
            self.thought_heading = ThoughtHeading::Locked(current);
        }
        let heading = self.thought_heading.current();
        self.thinking(heading.clone());
        let masked_full = mask_trace_text(&self.thought_buf);
        if let Some(delta) = masked_full.strip_prefix(&self.thought_masked) {
            let delta_owned = delta.to_owned();
            self.thought_masked = masked_full;
            if !delta_owned.is_empty() {
                self.live.think_delta(&delta_owned, heading);
            }
        } else {
            self.thought_masked = masked_full;
            self.live.think_replace(&self.thought_masked, heading);
        }
    }

    /// Closes any still-open thinking/system/subagent steps and stores the recorded trace on
    /// [`LiveSink`] when the turn used tools or helper agents.
    pub fn finish(&mut self) {
        self.finished = true;
        self.end_running(
            &[LiveStepKind::Thinking, LiveStepKind::System],
            &LiveStepStatus::Done,
        );
        let now = timestamp_to_api(jiff::Timestamp::now());
        let mut subagents_changed = false;
        for sub in &mut self.subagents {
            if sub.status == LiveSubagentStatus::Running {
                sub.status = LiveSubagentStatus::Done;
                if sub.finished_at.is_none() {
                    sub.finished_at = Some(now.clone());
                }
                subagents_changed = true;
            }
        }
        if subagents_changed {
            self.live.subagents(&self.subagents);
        }
        let used_tools = self
            .trace
            .iter()
            .any(|step| matches!(step.kind, LiveStepKind::Tool | LiveStepKind::Subagent));
        if used_tools {
            self.live.set_trace(RecordedTrace {
                steps: self.trace.clone(),
                cut: self.trace_cut,
                session: self.session.clone(),
            });
        }
    }

    /// Shows `line` (or the stretch's thought, active plan item, or [`THINKING`]) when nothing
    /// else is shown, without pushing redundant `thinking` filler rows into the trail.
    fn between(&mut self, line: Option<String>) -> bool {
        if !self.calls.is_empty() || self.writing {
            return false;
        }
        self.finished = false;
        if line.is_some() {
            self.thought = line;
        }
        let shown = self
            .thought
            .clone()
            .or_else(|| active_plan_label(&self.plan).map(|s| status_line(&s)))
            .unwrap_or_else(|| THINKING.to_owned());
        self.show(Some(shown));
        true
    }

    /// Says the trail and grouped summaries, with `doing` as the status line when it changes.
    fn show(&self, doing: Option<String>) {
        let groups: Vec<LiveActivityGroup> = group_steps(&self.steps);
        self.live.activity(doing, &self.steps, &groups);
    }

    fn running(&self, kind: &LiveStepKind) -> bool {
        self.steps
            .iter()
            .any(|step| step.kind == *kind && step.status == LiveStepStatus::Running)
    }

    /// Ends the running steps of `kinds` with `status`; whether any was running.
    fn end_running(&mut self, kinds: &[LiveStepKind], status: &LiveStepStatus) -> bool {
        let mut ended = false;
        for step in &mut self.steps {
            if step.status == LiveStepStatus::Running && kinds.contains(&step.kind) {
                step.status = status.clone();
                ended = true;
            }
        }
        for step in &mut self.trace {
            if step.status == LiveStepStatus::Running && kinds.contains(&step.kind) {
                step.status = status.clone();
                ended = true;
            }
        }
        ended
    }

    fn made_id(&mut self, kind: &str) -> String {
        self.made += 1;
        format!("{kind}-{}", self.made)
    }

    /// Adds a running step: light to the live stream (capped at [`MAX_STEPS`]), and full to the
    /// persisted trace (capped at [`TRACE_MAX_STEPS`]).
    fn push(&mut self, id: String, kind: LiveStepKind, label: String, detail: Option<StepDetail>) {
        let full = LiveStep {
            id,
            kind,
            label,
            status: LiveStepStatus::Running,
            detail,
        };
        let light = full.light();
        self.steps.push(light);
        if self.steps.len() > MAX_STEPS {
            let over = self.steps.len() - MAX_STEPS;
            self.steps.drain(..over);
        }
        if self.trace.len() < TRACE_MAX_STEPS {
            self.trace.push(full);
        } else {
            self.trace_cut = true;
        }
    }
}

impl Drop for Activity {
    fn drop(&mut self) {
        if !self.finished {
            self.finish();
        }
    }
}

fn live_step_mut<'a>(steps: &'a mut [LiveStep], id: &str) -> Option<&'a mut LiveStep> {
    steps.iter_mut().rev().find(|step| step.id == id)
}

/// Extracts `(role, optional_model)` metadata for a helper subagent tool call.
#[must_use]
pub(crate) fn subagent_meta(
    name: &str,
    input: &Value,
    title: Option<&str>,
) -> (String, Option<String>) {
    let bare = bare_name(name);
    let role = ["Role", "description", "subagent_type", "TypeName"]
        .iter()
        .find_map(|k| input.get(*k).and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(status_line)
        .or_else(|| {
            title
                .map(str::trim)
                .filter(|s| !s.is_empty() && *s != name && *s != bare)
                .map(status_line)
        })
        .unwrap_or_else(|| match bare {
            "browser_subagent" => "Browser agent".to_owned(),
            _ => "Helper agent".to_owned(),
        });
    let model = ["Model", "model"]
        .iter()
        .find_map(|k| input.get(*k).and_then(Value::as_str))
        .map(str::trim)
        .filter(|m| !m.is_empty() && !matches!(*m, "inherit" | "default"))
        .map(str::to_owned);
    (role, model)
}

#[cfg(test)]
mod tests {
    use opensecond_api::live::{Live, TouchedFile};
    use opensecond_core::RoomId;

    use super::*;
    use crate::services::live::LiveHub;

    fn activity() -> (Activity, impl Fn() -> Live) {
        let hub = LiveHub::default();
        let room = RoomId::MAIN;
        let activity = Activity::new(LiveSink::new(hub.clone(), room));
        (activity, move || hub.now(room).unwrap_or_default())
    }

    /// The trail as `(kind, label, status)` words.
    fn trail(live: &Live) -> Vec<(String, String, String)> {
        live.steps
            .iter()
            .map(|step| {
                (
                    step.kind.to_string(),
                    step.label.clone(),
                    step.status.to_string(),
                )
            })
            .collect()
    }

    fn step(kind: &str, label: &str, status: &str) -> (String, String, String) {
        (kind.to_owned(), label.to_owned(), status.to_owned())
    }

    #[test]
    fn each_call_moves_status_and_drops_filler_thinking_steps() {
        let (mut activity, now) = activity();
        activity.thinking(None);
        activity.thinking(Some("Planning".to_owned()));
        assert_eq!(now().doing.as_deref(), Some("Planning"));
        assert_eq!(now().steps, Vec::new());
        activity.call_started("a", "Reading main.rs".to_owned(), LiveStepKind::Tool);
        activity.call_started("b", "Asking a helper".to_owned(), LiveStepKind::Subagent);
        activity.call_changed("a", "Reading lib.rs".to_owned());
        assert_eq!(now().doing.as_deref(), Some("Asking a helper"));
        activity.call_ended("b", true);
        assert_eq!(now().doing.as_deref(), Some("Reading lib.rs"));
        activity.call_ended("a", false);
        assert_eq!(now().doing.as_deref(), Some(THINKING));
        activity.compacting();
        activity.compacted();
        activity.thinking(None);
        activity.writing("The answer".to_owned());
        let live = now();
        assert_eq!(
            trail(&live),
            [
                step("tool", "Reading lib.rs", "done"),
                step("subagent", "Asking a helper", "failed"),
                step("system", COMPACTING, "done"),
            ]
        );
        assert_eq!(live.text, "The answer");
        let ids: Vec<&str> = live.steps.iter().map(|step| step.id.as_str()).collect();
        assert_eq!(ids, ["a", "b", "system-1"]);
    }

    #[test]
    fn tracks_plan_groups_and_subagent_lifecycle() {
        use opensecond_api::live::{LivePlanItem, LivePlanStatus};

        let (mut activity, now) = activity();
        activity.set_plan(
            "acp_steps",
            vec![LivePlanItem {
                id: "1".to_owned(),
                title: "Inspect logs".to_owned(),
                status: LivePlanStatus::InProgress,
                active_label: None,
            }],
        );
        assert_eq!(now().doing.as_deref(), Some("Inspect logs"));
        assert_eq!(now().plan.len(), 1);

        activity.subagent_started(
            "sub-1",
            "Code Researcher".to_owned(),
            Some("flash".to_owned()),
        );
        activity.subagent_attach_conversation("sub-1", "conv-42".to_owned());
        activity.subagent_progress("sub-1", Some("Reading mod.rs".to_owned()), None, true);
        let live = now();
        assert_eq!(live.subagents.len(), 1);
        assert_eq!(
            live.subagents[0].conversation_id.as_deref(),
            Some("conv-42")
        );
        assert_eq!(live.subagents[0].tool_count, 1);

        activity.finish();
        assert_eq!(now().subagents[0].status, LiveSubagentStatus::Done);
    }

    #[test]
    fn a_call_heard_again_is_one_step_and_the_trail_keeps_the_latest() {
        let (mut activity, now) = activity();
        activity.call_started("a", "Reading a file".to_owned(), LiveStepKind::Tool);
        activity.call_started("a", "Reading main.rs".to_owned(), LiveStepKind::Tool);
        assert_eq!(trail(&now()), [step("tool", "Reading main.rs", "running")]);
        activity.call_ended("a", false);
        for n in 0..MAX_STEPS + 5 {
            let id = format!("c-{n}");
            activity.call_started(&id, format!("Step {n}"), LiveStepKind::Tool);
            activity.call_ended(&id, false);
        }
        let live = now();
        assert_eq!(live.steps.len(), MAX_STEPS);
        assert_eq!(live.steps[0].label, "Step 5");
        assert_eq!(
            live.steps.last().map(|step| step.label.as_str()),
            Some("Step 24")
        );
    }

    #[test]
    fn live_steps_drop_diff_and_output_while_recorded_trace_keeps_them_up_to_cap() {
        let hub = LiveHub::default();
        let room = RoomId::MAIN;
        let sink = LiveSink::new(hub.clone(), room);
        let mut activity = Activity::new(sink.clone());
        activity.set_session("sess-1");

        let edit_detail = StepDetail {
            files: vec![TouchedFile {
                path: "src/lib.rs".to_owned(),
                edited: true,
                added: 1,
                removed: 1,
            }],
            diff: Some("-old\n+new\n".to_owned()),
            ..StepDetail::default()
        };
        activity.call_started_with(
            "e-1",
            "Editing lib.rs".to_owned(),
            LiveStepKind::Tool,
            Some(edit_detail),
        );
        activity.call_ended("e-1", false);

        let live = hub.now(room).unwrap();
        let live_detail = live.steps[0].detail.as_ref().unwrap();
        assert_eq!(live_detail.files.len(), 1);
        assert!(live_detail.diff.is_none());

        for n in 0..(TRACE_MAX_STEPS + 5) {
            let id = format!("t-{n}");
            activity.call_started(&id, format!("Step {n}"), LiveStepKind::Tool);
            activity.call_ended(&id, false);
        }
        activity.finish();

        let trace = sink.take_trace().unwrap();
        assert!(trace.cut);
        assert_eq!(trace.session.as_deref(), Some("sess-1"));
        assert_eq!(trace.steps.len(), TRACE_MAX_STEPS);
        assert!(trace.steps[0].detail.as_ref().unwrap().diff.is_some());
    }

    #[test]
    fn event_turns_suppress_no_reply_until_text_diverges() {
        let hub = LiveHub::default();
        let room = RoomId::MAIN;
        let mut activity = Activity::new(LiveSink::new(hub.clone(), room)).suppress_no_reply(true);
        activity.text_start();
        activity.text_delta("  \nNO_");
        activity.text_delta("REPLY");
        activity.text_delta("\n  ");
        assert!(hub.now(room).is_none_or(|l| l.text.is_empty()));

        activity.text_start();
        activity.text_delta("NO");
        assert!(hub.now(room).is_none_or(|l| l.text.is_empty()));
        activity.text_delta(" problem at all");
        assert_eq!(hub.now(room).unwrap().text, "NO problem at all");
    }

    #[test]
    fn think_delta_extracts_heading_and_masks_secrets() {
        let hub = LiveHub::default();
        let room = RoomId::MAIN;
        let mut activity = Activity::new(LiveSink::new(hub.clone(), room));
        activity.think_start();
        activity.think_delta("**Checking ");
        activity.think_delta("logs**\nUsing token sk-12345");
        activity.think_delta("67890abcdefghijklmnop");
        let live = hub.now(room).unwrap();
        assert_eq!(live.doing.as_deref(), Some("Checking logs"));
        let thinking = live.thinking.unwrap();
        assert!(!thinking.contains("sk-12345"), "{thinking}");
        assert!(!thinking.contains("67890abcdefgh"), "{thinking}");
    }
}
