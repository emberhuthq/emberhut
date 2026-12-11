//! The live stream's events, one fixture per kind.

use opensecond_api::live::{Live, LiveEvent, LiveStepKind, LiveStepStatus};

use crate::support::assert_round_trip;

#[test]
fn a_step_is_working() {
    let event: LiveEvent = assert_round_trip("live_working.json");
    assert_eq!(event.doing(), Some("Reading your new messages"));
}

#[test]
fn a_turn_s_trail_of_steps_comes_with_its_step() {
    let event: LiveEvent = assert_round_trip("live_steps.json");
    let live = event.live().unwrap();
    assert_eq!(event.doing(), Some("Reading main.rs"));
    let kinds: Vec<&LiveStepKind> = live.steps.iter().map(|step| &step.kind).collect();
    assert_eq!(
        kinds,
        [
            &LiveStepKind::Thinking,
            &LiveStepKind::Subagent,
            &LiveStepKind::Tool,
            &LiveStepKind::Tool
        ]
    );
    assert_eq!(live.steps[2].status, LiveStepStatus::Failed);
    assert_eq!(live.steps[3].status, LiveStepStatus::Running);
}

#[test]
fn a_trail_from_a_newer_server_keeps_words_it_doesn_t_know() {
    let live: Live = serde_json::from_str(
        r#"{"text":"","doing":"x","steps":[{"id":"1","kind":"search","label":"x","status":"queued"}]}"#,
    )
    .unwrap();
    assert_eq!(live.steps[0].kind, LiveStepKind::Other("search".to_owned()));
    assert_eq!(live.steps[0].status.as_str(), "queued");
}

#[test]
fn a_turn_without_a_step_yet_is_working() {
    let event: LiveEvent = assert_round_trip("live_started.json");
    assert_eq!(event, LiveEvent::Working(Live::default()));
    assert_eq!(event.doing(), None);
    let written = serde_json::to_string(&event).unwrap();
    assert!(!written.contains("steps"), "no steps, no field: {written}");
}

#[test]
fn null_is_idle() {
    let event: LiveEvent = assert_round_trip("live_idle.json");
    assert_eq!(
        event,
        LiveEvent::Idle,
        "`data: null`: nothing is being written"
    );
}

#[test]
fn a_v3_turn_carries_plan_groups_subagents_and_thinking_heading() {
    let event: LiveEvent = assert_round_trip("live_v3.json");
    let live = event.live().unwrap();
    assert_eq!(
        live.thinking_heading.as_deref(),
        Some("Designing v3 contract")
    );
    assert_eq!(live.plan.len(), 2);
    assert_eq!(live.groups.len(), 2);
    assert_eq!(live.subagents.len(), 1);
    assert_eq!(live.subagents[0].role, "Researcher");
}
