//! Answer traces (ADR 0038): bounding step count and turn JSON size, keeping traces beside
//! assistant answers, filling collapsed summaries on chat lines, and loading full traces on
//! demand (`GET /api/messages/{id}/trace`).

use emberhut_api::chat::ChatMessage;
use emberhut_api::live::{LiveStep, LiveStepKind};
use emberhut_api::trace::{MAX_DIFF, MAX_STEPS, MAX_TURN, MessageTrace, OUTPUT_TAIL, TraceSummary};
use emberhut_core::trace::{truncate_head_bytes, truncate_tail_bytes};
use emberhut_core::{MessageId, RoomId};
use emberhut_db::{DbError, MessageStore, MessageTraceStore, StoredTrace};

use crate::convert::{message_from_api, message_to_api};
use crate::services::live_steps::RecordedTrace;

/// Enforces [`MAX_STEPS`], per-step [`MAX_DIFF`] / [`OUTPUT_TAIL`], and the turn-wide
/// [`MAX_TURN`] serialized JSON budget, marking `cut` if anything had to be trimmed.
#[must_use]
pub(crate) fn bound(mut steps: Vec<LiveStep>, mut cut: bool) -> (Vec<LiveStep>, bool) {
    if steps.len() > MAX_STEPS {
        steps.truncate(MAX_STEPS);
        cut = true;
    }
    for step in &mut steps {
        if let Some(detail) = step.detail.as_mut() {
            if let Some(diff) = detail.diff.take() {
                let (head, trimmed) = truncate_head_bytes(&diff, MAX_DIFF);
                detail.cut |= trimmed;
                detail.diff = (!head.is_empty()).then_some(head);
            }
            if let Some(out) = detail.output.take() {
                let (tail, trimmed) = truncate_tail_bytes(&out, OUTPUT_TAIL);
                detail.cut |= trimmed;
                detail.output = (!tail.is_empty()).then_some(tail);
            }
        }
    }
    while serde_json::to_vec(&steps).map_or(usize::MAX, |bytes| bytes.len()) > MAX_TURN {
        cut = true;
        if steps.len() > 1 {
            steps.pop();
        } else {
            if let Some(detail) = steps[0].detail.as_mut() {
                detail.diff = None;
                detail.output = None;
                detail.cut = true;
            }
            break;
        }
    }
    (steps, cut)
}

/// Persists `trace` for assistant message `message` if the turn executed any tool or subagent
/// step; thinking-only turns do not produce a collapsed trace row.
///
/// # Errors
///
/// [`DbError`] when persisting the trace fails.
pub(crate) async fn keep(
    store: &MessageTraceStore,
    message: MessageId,
    trace: RecordedTrace,
) -> Result<(), DbError> {
    let used_tools = trace
        .steps
        .iter()
        .any(|step| matches!(step.kind, LiveStepKind::Tool | LiveStepKind::Subagent));
    if !used_tools {
        return Ok(());
    }
    let (steps, cut) = bound(trace.steps, trace.cut);
    let summary = TraceSummary::of(&steps);
    let (Ok(summary_json), Ok(steps_json)) = (
        serde_json::to_string(&summary),
        serde_json::to_string(&steps),
    ) else {
        tracing::warn!(%message, "an answer's trace could not be serialized");
        return Ok(());
    };
    store
        .set(StoredTrace {
            message,
            summary: summary_json,
            steps: steps_json,
            cut,
            session: trace.session,
        })
        .await
}

/// Populates [`ChatMessage::trace`] summaries on assistant answers in `lines`.
///
/// # Errors
///
/// [`DbError`] when querying trace summaries fails.
pub async fn fill(store: &MessageTraceStore, lines: &mut [ChatMessage]) -> Result<(), DbError> {
    let ids: Vec<MessageId> = lines
        .iter()
        .filter(|line| !line.mine && !line.event)
        .map(|line| message_from_api(line.id))
        .collect();
    if ids.is_empty() {
        return Ok(());
    }
    let summaries = store.summaries_of(&ids).await?;
    if summaries.is_empty() {
        return Ok(());
    }
    for line in lines {
        if line.mine || line.event {
            continue;
        }
        if let Some(json) = summaries.get(&message_from_api(line.id)) {
            match serde_json::from_str::<TraceSummary>(json) {
                Ok(summary) => line.trace = Some(summary),
                Err(error) => tracing::warn!(%error, "an answer's trace summary could not be read"),
            }
        }
    }
    Ok(())
}

/// Reads the full [`MessageTrace`] for `message` together with its [`RoomId`], if both the
/// message and a stored trace exist.
///
/// # Errors
///
/// [`DbError`] when querying the database fails.
pub async fn get(
    store: &MessageTraceStore,
    messages: &MessageStore,
    message: MessageId,
) -> Result<Option<(RoomId, MessageTrace)>, DbError> {
    let Some(row) = messages.get(message).await? else {
        return Ok(None);
    };
    let Some(stored) = store.get(message).await? else {
        return Ok(None);
    };
    let Ok(summary) = serde_json::from_str::<TraceSummary>(&stored.summary) else {
        tracing::warn!(%message, "stored trace summary could not be parsed");
        return Ok(None);
    };
    let Ok(steps) = serde_json::from_str::<Vec<LiveStep>>(&stored.steps) else {
        tracing::warn!(%message, "stored trace steps could not be parsed");
        return Ok(None);
    };
    Ok(Some((
        row.room,
        MessageTrace {
            message: message_to_api(message),
            summary,
            steps,
            cut: stored.cut,
            session: stored.session,
        },
    )))
}

#[cfg(test)]
mod tests {
    use emberhut_api::live::{LiveStepStatus, StepDetail, TouchedFile};

    use super::*;

    fn tool_step(id: &str, diff_bytes: usize) -> LiveStep {
        LiveStep {
            id: id.to_owned(),
            kind: LiveStepKind::Tool,
            label: format!("Editing {id}"),
            status: LiveStepStatus::Done,
            detail: Some(StepDetail {
                files: vec![TouchedFile {
                    path: format!("{id}.rs"),
                    edited: true,
                    added: 1,
                    removed: 0,
                }],
                diff: (diff_bytes > 0).then(|| "a".repeat(diff_bytes)),
                ..StepDetail::default()
            }),
        }
    }

    #[test]
    fn bound_enforces_max_steps_and_max_turn_bytes() {
        let many: Vec<LiveStep> = (0..MAX_STEPS + 15)
            .map(|i| tool_step(&format!("s-{i}"), 0))
            .collect();
        let (steps, cut) = bound(many, false);
        assert!(cut);
        assert_eq!(steps.len(), MAX_STEPS);

        // 25 * 16 KiB > 256 KiB MAX_TURN
        let heavy: Vec<LiveStep> = (0..25)
            .map(|i| tool_step(&format!("big-{i}"), MAX_DIFF))
            .collect();
        let (trimmed, byte_cut) = bound(heavy, false);
        assert!(byte_cut);
        assert!(trimmed.len() < 25);
        assert!(serde_json::to_vec(&trimmed).unwrap().len() <= MAX_TURN);
    }

    #[tokio::test]
    async fn keeps_fills_and_gets_tool_traces_while_skipping_thinking_only_turns() {
        let dir = tempfile::tempdir().unwrap();
        let url = emberhut_db::DatabaseUrl::from_path(&dir.path().join("emberhut.db")).unwrap();
        let db = emberhut_db::Database::connect(&url).await.unwrap();
        let messages = db.messages();
        let traces = db.message_traces();
        let now = jiff::Timestamp::from_second(1_770_000_000).unwrap();

        let think_only = messages
            .append(
                emberhut_core::message::NewMessage {
                    room: RoomId::MAIN,
                    author: emberhut_core::message::Author::Assistant,
                    text: "Hello!".to_owned(),
                    reply_to: None,
                },
                now,
            )
            .await
            .unwrap();
        keep(
            &traces,
            think_only.id,
            RecordedTrace {
                steps: vec![LiveStep {
                    id: "t-1".to_owned(),
                    kind: LiveStepKind::Thinking,
                    label: "Thinking…".to_owned(),
                    status: LiveStepStatus::Done,
                    detail: None,
                }],
                cut: false,
                session: None,
            },
        )
        .await
        .unwrap();
        assert!(
            get(&traces, &messages, think_only.id)
                .await
                .unwrap()
                .is_none()
        );

        let with_tool = messages
            .append(
                emberhut_core::message::NewMessage {
                    room: RoomId::MAIN,
                    author: emberhut_core::message::Author::Assistant,
                    text: "Updated".to_owned(),
                    reply_to: None,
                },
                now,
            )
            .await
            .unwrap();
        keep(
            &traces,
            with_tool.id,
            RecordedTrace {
                steps: vec![tool_step("e-1", 10)],
                cut: false,
                session: Some("room-sess-1".to_owned()),
            },
        )
        .await
        .unwrap();

        let (room, full) = get(&traces, &messages, with_tool.id)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(room, RoomId::MAIN);
        assert_eq!(full.summary.steps, 1);
        assert_eq!(full.summary.files, 1);
        assert_eq!(full.session.as_deref(), Some("room-sess-1"));

        let mut lines = vec![ChatMessage {
            id: message_to_api(with_tool.id),
            mine: false,
            event: false,
            text: "Updated".to_owned(),
            time: "now".to_owned(),
            at: crate::convert::timestamp_to_api(now),
            files: Vec::new(),
            reply: None,
            refs: Vec::new(),
            trace: None,
        }];
        fill(&traces, &mut lines).await.unwrap();
        assert_eq!(lines[0].trace, Some(full.summary));
    }
}
