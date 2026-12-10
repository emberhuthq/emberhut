//! The Lab's routes (developer mode): receipts read from what the gates kept, labels kept
//! and replaced, the scoreboard and its baseline, and a replay that changes nothing.
#![expect(
    clippy::unwrap_used,
    reason = "test helpers seed the plugins' tables: a failure there fails the test"
)]

use emberhut_api::lab::{
    LabLabel, LabLabels, LabReplay, LabScoreboard, LabStage, LabTrace, LabVerdict,
};
use emberhut_api::paths;
use emberhut_core::Clock as _;
use emberhut_db::SqlValue;
use serde_json::{Value, json};

use crate::common::{Call, TestApp};

/// Keeps what the gates would have kept: three Perceive decisions, two Focus routings (one
/// with its gate inputs) and a task sync, and two Beliefs receipts.
async fn seed(app: &TestApp) {
    let db = emberhut_db::Database::connect(&app.url).await.unwrap();
    let now = app.clock.now().as_second();
    seed_perceive(&db, now).await;
    seed_focus(&db, now).await;
    seed_beliefs(&db, now).await;
    db.log()
        .add(
            emberhut_server::services::talk::QUIET_TURN_LINE,
            app.clock.now(),
        )
        .await
        .unwrap();
}

async fn seed_perceive(db: &emberhut_db::Database, now: i64) {
    let perceive = db.plugin_store("perceive").unwrap();
    for (id, action, confidence, ago) in [
        ("d-accept", "accept_local", 0.93, 60),
        ("d-escalate", "escalate", 0.61, 120),
        ("d-abstain", "abstain", 0.2, 180),
    ] {
        perceive
            .execute(
                "INSERT INTO plugin_perceive_decisions (decision_id, scope, room_id, envelope_id, \
                 message_id, social_tone, summary_notes, dialogue_act, modality, cascade_action, \
                 calibrated_confidence, mutated_claims, quarantined_claims, requires_escalation, \
                 saturated, decision_json, created_at_secs) \
                 VALUES (?, 'room:1', 1, ?, ?, 'neutral', '', 'inform', 'fact', ?, ?, 0, 0, ?, 0, '{}', ?)",
                vec![
                    SqlValue::Text(id.to_owned()),
                    SqlValue::Text(format!("e-{id}")),
                    if id == "d-accept" {
                        SqlValue::Integer(42)
                    } else {
                        SqlValue::Null
                    },
                    SqlValue::Text(action.to_owned()),
                    SqlValue::Real(confidence),
                    SqlValue::Integer(i64::from(action == "escalate")),
                    SqlValue::Integer(now - ago),
                ],
            )
            .await
            .unwrap();
    }
    // An old decision, outside a one-day window.
    perceive
        .execute(
            "INSERT INTO plugin_perceive_decisions (decision_id, scope, room_id, envelope_id, \
             message_id, social_tone, summary_notes, dialogue_act, modality, cascade_action, \
             calibrated_confidence, mutated_claims, quarantined_claims, requires_escalation, \
             saturated, decision_json, created_at_secs) \
             VALUES ('d-old', 'room:1', 1, 'e-old', NULL, 'neutral', '', NULL, NULL, \
             'accept_local', 0.9, 0, 0, 0, 0, '{}', ?)",
            vec![SqlValue::Integer(now - 3 * 86_400)],
        )
        .await
        .unwrap();
}

async fn seed_focus(db: &emberhut_db::Database, now: i64) {
    let focus = db.plugin_store("focus").unwrap();
    let gate = json!({
        "decision": "attach",
        "frameId": "f-b",
        "posterior": 0.61,
        "switchedFocus": true,
        "stackDepth": 2,
        "gate": {
            "frames": [
                {"frameId": "f-a", "posterior": 0.2, "affinity": 0.3},
                {"frameId": "f-b", "posterior": 0.61, "affinity": 0.45}
            ],
            "posteriorNew": 0.19,
            "topBefore": "f-a",
            "topMass": 1.0,
            "kappa": 2.5,
            "canSpawn": true
        }
    });
    for (kind, summary, payload, ago) in [
        ("stack_updated", "Routed turn msg-42 -> attach", gate, 30),
        (
            "candidate_created",
            "Routed turn msg-5 -> create_candidate",
            json!({"decision": "create_candidate", "posteriorNew": 0.7, "candidateId": "c-1"}),
            40,
        ),
        ("task_synced", "Synced task T-1", json!({"roomId": 1}), 50),
    ] {
        focus
            .execute(
                "INSERT INTO plugin_focus_events (scope_id, kind, summary, payload_json, created_at_secs) \
                 VALUES ('room:1', ?, ?, ?, ?)",
                vec![
                    SqlValue::Text(kind.to_owned()),
                    SqlValue::Text(summary.to_owned()),
                    SqlValue::Text(payload.to_string()),
                    SqlValue::Integer(now - ago),
                ],
            )
            .await
            .unwrap();
    }
}

async fn seed_beliefs(db: &emberhut_db::Database, now: i64) {
    let beliefs = db.plugin_store("beliefs").unwrap();
    for (id, outcome, ago) in [("b-1", "withdrawn", 10), ("b-2", "may_be_stale", 20)] {
        beliefs
            .execute(
                "INSERT INTO plugin_beliefs_receipts (event_id, task_id, outcome, label, note, at_secs) \
                 VALUES (?, 7, ?, 'Merge the release?', 'T-7 closed', ?)",
                vec![
                    SqlValue::Text(id.to_owned()),
                    SqlValue::Text(outcome.to_owned()),
                    SqlValue::Integer(now - ago),
                ],
            )
            .await
            .unwrap();
    }
}

#[tokio::test]
#[expect(
    clippy::too_many_lines,
    reason = "one walk through every Lab route over the same seeded receipts"
)]
pub(crate) async fn the_lab_reads_receipts_labels_scores_and_replays() {
    let app = TestApp::new().await;
    seed(&app).await;
    let session = app.sign_in().await;

    let trace = app.call(Call::get(paths::LAB_TRACE).token(&session)).await;
    assert_eq!(trace.status, 200);
    let trace: LabTrace = trace.read_as();
    assert_eq!(trace.days, 7);
    assert_eq!(trace.total, 9);
    assert_eq!(trace.receipts[0].id, "beliefs:b-1");
    let perceive = trace
        .sources
        .iter()
        .find(|s| s.stage == LabStage::Perceive)
        .unwrap();
    assert_eq!(perceive.receipts, 4);
    assert!((trace.thresholds.tau_high - 0.85).abs() < 1e-9);
    let escalation = trace
        .receipts
        .iter()
        .find(|r| r.id == "perceive:d-escalate")
        .unwrap();
    assert!(escalation.anomaly);
    assert_eq!(escalation.numbers[0].key, "calibrated_confidence");
    assert_eq!(
        escalation.numbers[0].threshold,
        Some(trace.thresholds.tau_high)
    );

    let decisions: LabTrace = app
        .call(
            Call::get(paths::LAB_TRACE)
                .query("decisions=true")
                .token(&session),
        )
        .await
        .read_as();
    assert_eq!(decisions.total, 8);
    assert!(decisions.receipts.iter().all(|r| r.gate_decision));
    let day: LabTrace = app
        .call(
            Call::get(paths::LAB_TRACE)
                .query("days=1&stage=perceive")
                .token(&session),
        )
        .await
        .read_as();
    assert_eq!(day.total, 3);
    let about: LabTrace = app
        .call(
            Call::get(paths::LAB_TRACE)
                .query("message=42")
                .token(&session),
        )
        .await
        .read_as();
    assert_eq!(
        about
            .receipts
            .iter()
            .map(|r| r.id.as_str())
            .collect::<Vec<_>>(),
        ["focus:1", "perceive:d-accept"]
    );
    let anomalies: LabTrace = app
        .call(
            Call::get(paths::LAB_TRACE)
                .query("anomalies=true&q=Merge")
                .token(&session),
        )
        .await
        .read_as();
    assert_eq!(
        anomalies
            .receipts
            .iter()
            .map(|r| r.id.as_str())
            .collect::<Vec<_>>(),
        ["beliefs:b-2"]
    );

    // A label is kept, and labeling again replaces it.
    for verdict in ["right", "wrong_stay_quiet"] {
        let kept = app
            .call(Call::post(paths::LAB_LABELS).token(&session).json(
                &json!({"receiptId": "perceive:d-accept", "verdict": verdict, "note": " checked "}),
            ))
            .await;
        assert_eq!(kept.status, 200);
        let kept: LabLabel = kept.read_as();
        assert_eq!(kept.verdict.as_str(), verdict);
        assert_eq!(kept.note.as_deref(), Some("checked"));
    }
    let labels = app.call(Call::get(paths::LAB_LABELS).token(&session)).await;
    assert_eq!(labels.status, 200);
    let labels: LabLabels = labels.read_as();
    assert_eq!(labels.labels.len(), 1);
    assert_eq!(labels.labels[0].verdict, LabVerdict::WrongStayQuiet);
    let unlabeled: LabTrace = app
        .call(
            Call::get(paths::LAB_TRACE)
                .query("unlabeled=true")
                .token(&session),
        )
        .await
        .read_as();
    assert_eq!(unlabeled.total, 8);

    let board = app
        .call(Call::get(paths::LAB_SCOREBOARD).token(&session))
        .await;
    assert_eq!(board.status, 200);
    let board: LabScoreboard = board.read_as();
    assert_eq!(board.receipts, 9);
    assert_eq!(
        (
            board.perceive.accept,
            board.perceive.escalate,
            board.perceive.abstain
        ),
        (2, 1, 1)
    );
    assert_eq!(
        (board.focus.routed, board.focus.attach, board.focus.switches),
        (2, 1, 1)
    );
    assert_eq!(board.focus.candidates, 1);
    assert_eq!(
        (board.beliefs.withdrawn, board.beliefs.may_be_stale),
        (1, 1)
    );
    assert_eq!(board.wake.quiet_turns, 1);
    assert_eq!(board.labels.labeled, 1);
    assert_eq!(board.labels.precision, Some(0.0));
    // Gate decisions: 4 Perceive, 2 Focus routings, 2 Beliefs; acted on 2 + 2 + 1.
    assert_eq!((board.baseline.candidates, board.baseline.budget), (8, 5));
    let again: LabScoreboard = app
        .call(Call::get(paths::LAB_SCOREBOARD).token(&session))
        .await
        .read_as();
    assert_eq!(again.baseline, board.baseline);

    // The same thresholds change nothing; a lower accept cutoff accepts the escalation, and
    // a stricter attach cutoff turns the switch into an abstain.
    let same: LabReplay = app
        .call(
            Call::post(paths::LAB_REPLAY)
                .token(&session)
                .json(&json!({})),
        )
        .await
        .read_as();
    assert_eq!(same.changed, 0);
    assert_eq!(same.replayed, 6);
    let body = json!({"tauHigh": 0.55, "attachThreshold": 0.7});
    let replay = app
        .call(Call::post(paths::LAB_REPLAY).token(&session).json(&body))
        .await;
    assert_eq!(replay.status, 200);
    let replay: LabReplay = replay.read_as();
    assert_eq!((replay.before.accept, replay.after.accept), (2, 3));
    assert_eq!((replay.before.switches, replay.after.switches), (1, 0));
    assert_eq!(replay.changed, 2);
    assert_eq!(replay.exact, 1);
    assert!((replay.candidate.tau_high - 0.55).abs() < 1e-9);
    assert_eq!(replay.labeled, 1);
    let twice: LabReplay = app
        .call(Call::post(paths::LAB_REPLAY).token(&session).json(&body))
        .await
        .read_as();
    assert_eq!((twice.after, twice.flips), (replay.after, replay.flips));
    // Nothing live changed: the trace reads as before.
    let after: LabTrace = app
        .call(Call::get(paths::LAB_TRACE).token(&session))
        .await
        .read_as();
    assert_eq!(after.total, 9);
}

#[tokio::test]
pub(crate) async fn the_lab_refuses_bad_requests_and_needs_a_session() {
    let app = TestApp::new().await;
    for call in [
        Call::get(paths::LAB_TRACE),
        Call::get(paths::LAB_LABELS),
        Call::post(paths::LAB_LABELS).json(&json!({"receiptId": "perceive:x", "verdict": "right"})),
        Call::get(paths::LAB_SCOREBOARD),
        Call::post(paths::LAB_REPLAY).json(&json!({})),
    ] {
        assert_eq!(app.call(call).await.status, 401);
    }

    let session = app.sign_in().await;
    let long_note = "x".repeat(281);
    let bad_labels: [Value; 4] = [
        json!({"receiptId": "nothing:1", "verdict": "right"}),
        json!({"receiptId": "perceive:", "verdict": "right"}),
        json!({"receiptId": "perceive:x", "verdict": "sometimes"}),
        json!({"receiptId": "perceive:x", "verdict": "right", "note": long_note}),
    ];
    for body in &bad_labels {
        let refused = app
            .call(Call::post(paths::LAB_LABELS).token(&session).json(body))
            .await;
        assert_eq!(refused.status, 400, "{body}");
    }
    let bad_replays: [Value; 3] = [
        json!({"tauLow": 0.9, "tauHigh": 0.5}),
        json!({"minMargin": 2}),
        json!({"kappa": 1}),
    ];
    for body in &bad_replays {
        let refused = app
            .call(Call::post(paths::LAB_REPLAY).token(&session).json(body))
            .await;
        assert_eq!(refused.status, 400, "{body}");
    }
}
