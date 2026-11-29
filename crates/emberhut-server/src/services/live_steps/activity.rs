//! A turn's activity: its calls in flight, its stretches of thinking and its trail of steps,
//! said on the room's live value as one change per event.
//!
//! The status line (`doing`) is the latest call still running; once none runs, the stretch's
//! thought (a heading, a plan's step) or [`THINKING`], unless the answer is being written. The
//! trail (`steps`) has a step per call (done or failed when it ends), per stretch of thinking the
//! agent reported (done when the next call, the answer or compaction comes) and per compaction,
//! the latest [`MAX_STEPS`] of them.

use emberhut_api::live::{LiveStep, LiveStepKind, LiveStepStatus, MAX_STEPS};

use super::{COMPACTING, THINKING};
use crate::services::talk::LiveSink;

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
    /// The trail, oldest first.
    steps: Vec<LiveStep>,
    /// Steps given an id by the server so far.
    made: u32,
}

impl Activity {
    /// A turn's activity, said on `live`.
    #[must_use]
    pub const fn new(live: LiveSink) -> Self {
        Self {
            live,
            calls: Vec::new(),
            thought: None,
            writing: false,
            steps: Vec::new(),
            made: 0,
        }
    }

    /// A call of `kind` started (or was heard of again): `line` is what it does.
    pub fn call_started(&mut self, id: &str, line: String, kind: LiveStepKind) {
        self.writing = false;
        self.thought = None;
        self.end_running(&[LiveStepKind::Thinking], &LiveStepStatus::Done);
        if let Some(call) = self.calls.iter_mut().find(|(call, _)| call == id) {
            call.1.clone_from(&line);
        } else {
            self.calls.push((id.to_owned(), line.clone()));
        }
        if let Some(step) = self.step_mut(id) {
            step.label.clone_from(&line);
            step.status = LiveStepStatus::Running;
        } else {
            self.push(id.to_owned(), kind, line.clone());
        }
        self.show(Some(line));
    }

    /// A running call's line changed (the agent told more about it); the status line shows it
    /// when it is the latest call.
    pub fn call_changed(&mut self, id: &str, line: String) {
        let latest = self.calls.last().is_some_and(|(call, _)| call == id);
        let Some(call) = self.calls.iter_mut().find(|(call, _)| call == id) else {
            return;
        };
        if call.1 == line {
            return;
        }
        call.1.clone_from(&line);
        if let Some(step) = self.step_mut(id) {
            step.label.clone_from(&line);
        }
        self.show(latest.then_some(line));
    }

    /// A call ended (`failed`: with an error): the latest one still running shows, else the
    /// assistant thinks again (unless its answer is being written).
    pub fn call_ended(&mut self, id: &str, failed: bool) {
        let before = self.calls.len();
        self.calls.retain(|(call, _)| call != id);
        if self.calls.len() == before {
            return;
        }
        self.thought = None;
        if let Some(step) = self.step_mut(id) {
            step.status = if failed {
                LiveStepStatus::Failed
            } else {
                LiveStepStatus::Done
            };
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
        if heading.is_some() {
            self.thought = heading;
        }
        self.between(None);
    }

    /// The agent's plan moved to `step`: shown, like a thought's heading, between calls.
    pub fn planning(&mut self, step: String) {
        self.between(Some(step));
    }

    /// The agent compacts its conversation.
    pub fn compacting(&mut self) {
        self.end_running(&[LiveStepKind::Thinking], &LiveStepStatus::Done);
        if !self.running(&LiveStepKind::System) {
            let id = self.made_id("system");
            self.push(id, LiveStepKind::System, COMPACTING.to_owned());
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
        self.show(Some(line));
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

    /// Shows `line` (or the stretch's thought, or [`THINKING`]) when nothing else is shown,
    /// with the stretch's step in the trail; whether it did.
    fn between(&mut self, line: Option<String>) -> bool {
        if !self.calls.is_empty() || self.writing {
            return false;
        }
        if line.is_some() {
            self.thought = line;
        }
        let shown = self.thought.clone().unwrap_or_else(|| THINKING.to_owned());
        let stretch = self.steps.iter_mut().rev().find(|step| {
            step.kind == LiveStepKind::Thinking && step.status == LiveStepStatus::Running
        });
        if let Some(step) = stretch {
            step.label.clone_from(&shown);
        } else {
            let id = self.made_id("thinking");
            self.push(id, LiveStepKind::Thinking, shown.clone());
        }
        self.show(Some(shown));
        true
    }

    /// Says the trail, with `doing` as the status line when it changes.
    fn show(&self, doing: Option<String>) {
        self.live.activity(doing, &self.steps);
    }

    fn step_mut(&mut self, id: &str) -> Option<&mut LiveStep> {
        self.steps.iter_mut().rev().find(|step| step.id == id)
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
        ended
    }

    fn made_id(&mut self, kind: &str) -> String {
        self.made += 1;
        format!("{kind}-{}", self.made)
    }

    /// Adds a running step, keeping the latest [`MAX_STEPS`].
    fn push(&mut self, id: String, kind: LiveStepKind, label: String) {
        self.steps.push(LiveStep {
            id,
            kind,
            label,
            status: LiveStepStatus::Running,
            detail: None,
        });
        if self.steps.len() > MAX_STEPS {
            let over = self.steps.len() - MAX_STEPS;
            self.steps.drain(..over);
        }
    }
}

#[cfg(test)]
mod tests {
    use emberhut_api::live::Live;
    use emberhut_core::RoomId;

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
    fn each_call_and_stretch_of_thinking_is_a_step_with_its_end() {
        let (mut activity, now) = activity();
        activity.thinking(None);
        activity.thinking(Some("Planning".to_owned()));
        assert_eq!(trail(&now()), [step("thinking", "Planning", "running")]);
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
                step("thinking", "Planning", "done"),
                step("tool", "Reading lib.rs", "done"),
                step("subagent", "Asking a helper", "failed"),
                step("system", COMPACTING, "done"),
                step("thinking", THINKING, "done"),
            ]
        );
        assert_eq!(live.text, "The answer");
        let ids: Vec<&str> = live.steps.iter().map(|step| step.id.as_str()).collect();
        assert_eq!(ids, ["thinking-1", "a", "b", "system-2", "thinking-3"]);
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
}
