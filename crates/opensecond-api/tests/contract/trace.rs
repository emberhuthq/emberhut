//! `GET /api/messages/{id}/trace`: an answer's whole trace.

use opensecond_api::live::LiveStepStatus;
use opensecond_api::trace::{MessageTrace, TraceSummary};

use crate::support::{assert_round_trip, fixture, from_value, with_unknown_fields};

#[test]
fn reads_a_trace_with_its_files_diffs_and_commands() {
    let trace: MessageTrace = assert_round_trip("message_trace.json");
    assert_eq!(trace.steps.len(), 4);
    assert_eq!(trace.summary, TraceSummary::of(&trace.steps));
    let edit = trace.steps[2].detail.as_ref().unwrap();
    assert!(edit.files[0].edited);
    assert!(edit.diff.as_deref().unwrap().contains("+fn main() {"));
    let test = trace.steps[3].detail.as_ref().unwrap();
    assert_eq!(trace.steps[3].status, LiveStepStatus::Failed);
    assert_eq!(
        (test.command.as_deref(), test.exit),
        (Some("cargo test"), Some(101))
    );
    assert!(test.cut && trace.cut);
    assert_eq!(trace.session.as_deref(), Some("r-1a2b"));
}

#[test]
fn the_stream_s_step_has_no_diff_or_output() {
    let trace: MessageTrace = from_value(fixture("message_trace.json"));
    let light = trace.steps[2].light();
    let detail = light.detail.unwrap();
    assert!(detail.diff.is_none() && detail.output.is_none());
    assert_eq!(detail.files.len(), 1);
    assert!(trace.steps[3].light().detail.unwrap().output.is_none());
}

#[test]
fn tolerates_unknown_fields() {
    let mut body = fixture("message_trace.json");
    with_unknown_fields(&mut body);
    let trace: MessageTrace = from_value(body);
    assert_eq!(trace.steps.len(), 4);
}
