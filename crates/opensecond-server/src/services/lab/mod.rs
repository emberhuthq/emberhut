//! The Lab (developer mode): the gates' receipts read side by side with the numbers behind
//! each, the owner's labels on them, a scoreboard against an equal-budget random baseline,
//! and an offline replay under candidate thresholds.
//!
//! Everything is read from what Perceive, Focus, Beliefs, Wake and Compact already keep, through
//! each plugin's own store ([`opensecond_db::LabStore`]); the only thing the Lab writes is its
//! labels. The math lives with the libraries it mirrors (`opensecond_plugin_perceive::lab`,
//! `opensecond_plugin_focus::lab`, `opensecond_plugin_beliefs::lab`, `opensecond_plugin_compact::lab`);
//! this module gathers it, scores it (`score`) and replays it (`replay`), all in memory.

mod receipts;
mod replay;
mod score;

use std::collections::BTreeMap;

use jiff::{SignedDuration, Timestamp};
use opensecond_api::lab::{
    LAB_DEFAULT_DAYS, LAB_DEFAULT_LIMIT, LAB_MAX_DAYS, LAB_MAX_LIMIT, LAB_NOTE_MAX_CHARS, LabLabel,
    LabLabelRequest, LabLabels, LabReplay, LabReplayRequest, LabScoreboard, LabSource, LabStage,
    LabThresholds, LabTrace, LabTraceQuery, LabVerdict,
};
use opensecond_db::{
    BeliefsReceiptRow, CompactTurnRow, DbError, FocusEventRow, LabStore, PerceiveDecisionRow,
    WakeCounts, WakeReceiptRow,
};
use opensecond_plugin_beliefs::lab::{BeliefStateStats, state_stats};
use opensecond_plugin_focus::lab::{RouteMath, RouterThresholds, route_math};
use opensecond_plugin_perceive::lab::{CascadeThresholds, DecisionMath, decision_math};

use crate::services::talk::QUIET_TURN_LINE;

pub(crate) use receipts::Receipt;

/// The most receipts read from one stage for one window.
const READ_CAP: u64 = 20_000;

/// Prefixes a labeled receipt's id may have: the stages that keep receipts, and the ones to
/// come.
const RECEIPT_PREFIXES: &[&str] = &["perceive:", "focus:", "beliefs:", "wake:", "compact:"];

/// The longest receipt id taken.
const MAX_RECEIPT_ID: usize = 200;

/// Why a Lab request was not done.
#[derive(Debug, thiserror::Error)]
pub enum LabError {
    /// The request is not one the Lab takes; the message says why.
    #[error("{0}")]
    Invalid(String),
    /// The database failed.
    #[error(transparent)]
    Db(#[from] DbError),
}

/// A window of days ending now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Window {
    pub(crate) days: u32,
    pub(crate) since: Timestamp,
}

impl Window {
    /// The last `days` days before `now` (7 by default, 1 to 90).
    pub(crate) fn last(days: Option<u32>, now: Timestamp) -> Self {
        let days = days.unwrap_or(LAB_DEFAULT_DAYS).clamp(1, LAB_MAX_DAYS);
        let since = now
            .checked_sub(SignedDuration::from_hours(i64::from(days) * 24))
            .unwrap_or(Timestamp::UNIX_EPOCH);
        Self { days, since }
    }

    pub(crate) fn since_secs(self) -> i64 {
        self.since.as_second()
    }
}

/// Everything kept in a window, with its math read.
#[derive(Debug, Default)]
pub(crate) struct Collected {
    pub(crate) perceive: Vec<(PerceiveDecisionRow, Option<DecisionMath>)>,
    pub(crate) focus: Vec<(FocusEventRow, Option<RouteMath>)>,
    pub(crate) beliefs: Vec<BeliefsReceiptRow>,
    pub(crate) labels: BTreeMap<String, opensecond_db::LabLabel>,
    pub(crate) state: Option<BeliefStateStats>,
    pub(crate) cascade: Option<CascadeThresholds>,
    pub(crate) router: Option<RouterThresholds>,
    pub(crate) wake: WakeCounts,
    pub(crate) wake_receipts: Vec<WakeReceiptRow>,
    pub(crate) compact_turns: Vec<CompactTurnRow>,
}

impl Collected {
    pub(crate) fn cascade(&self) -> CascadeThresholds {
        self.cascade
            .unwrap_or_else(|| CascadeThresholds::current(None))
    }

    pub(crate) fn router(&self) -> RouterThresholds {
        self.router
            .unwrap_or_else(|| RouterThresholds::current(None))
    }

    /// The owner's verdict on the receipt `id`, if labeled.
    pub(crate) fn verdict_of(&self, id: &str) -> Option<LabVerdict> {
        self.labels
            .get(id)
            .and_then(|label| LabVerdict::from_name(&label.verdict))
    }

    pub(crate) fn thresholds(&self) -> LabThresholds {
        thresholds_of(&self.cascade(), &self.router())
    }

    /// Every receipt, newest first.
    pub(crate) fn receipts(&self) -> Vec<Receipt> {
        let cascade = self.cascade();
        let router = self.router();
        let mut all: Vec<Receipt> = self
            .perceive
            .iter()
            .map(|(row, math)| receipts::perceive(row, math.as_ref(), &cascade))
            .chain(
                self.focus
                    .iter()
                    .map(|(row, math)| receipts::focus(row, math.as_ref(), &router)),
            )
            .chain(self.beliefs.iter().map(receipts::beliefs))
            .chain(self.wake_receipts.iter().map(receipts::wake))
            .chain(self.compact_turns.iter().filter_map(receipts::compact))
            .collect();
        for receipt in &mut all {
            receipt.view.label = self.labels.get(&receipt.view.id).and_then(label_view);
        }
        all.sort_by(|a, b| {
            b.view
                .at
                .cmp(&a.view.at)
                .then_with(|| a.view.id.cmp(&b.view.id))
        });
        all
    }
}

pub(crate) fn thresholds_of(
    cascade: &CascadeThresholds,
    router: &RouterThresholds,
) -> LabThresholds {
    LabThresholds {
        tau_low: cascade.tau_low,
        tau_high: cascade.tau_high,
        min_mutation_margin: cascade.min_mutation_margin,
        stickiness_kappa: router.stickiness_kappa,
        attach_threshold: router.attach_threshold,
        min_margin: router.min_margin,
        new_topic_threshold: router.new_topic_threshold,
        calibration_n: u64::try_from(cascade.calibration_n).unwrap_or(u64::MAX),
    }
}

fn label_view(label: &opensecond_db::LabLabel) -> Option<LabLabel> {
    Some(LabLabel {
        receipt_id: label.receipt_id.clone(),
        verdict: LabVerdict::from_name(&label.verdict)?,
        note: label.note.clone(),
        at: label.at.as_second(),
    })
}

/// The Lab, over the database.
#[derive(Clone, Debug)]
pub struct LabService {
    store: LabStore,
}

impl LabService {
    /// The Lab reading and labeling through `store`.
    #[must_use]
    pub const fn new(store: LabStore) -> Self {
        Self { store }
    }

    async fn collect(&self, window: Window) -> Result<Collected, DbError> {
        let since = window.since_secs();
        let perceive = self
            .store
            .perceive_decisions(since, READ_CAP)
            .await?
            .into_iter()
            .map(|row| {
                let math = decision_math(&row.decision_json);
                (row, math)
            })
            .collect();
        let focus = self
            .store
            .focus_events(since, READ_CAP)
            .await?
            .into_iter()
            .map(|row| {
                let math = route_math(&row.payload_json);
                (row, math)
            })
            .collect();
        let beliefs = self.store.beliefs_receipts(since, READ_CAP).await?;
        let labels = self.store.label_map().await?;
        let state = self
            .store
            .beliefs_state()
            .await?
            .as_deref()
            .and_then(state_stats);
        let cascade = Some(CascadeThresholds::current(
            self.store.perceive_snapshot().await?.as_deref(),
        ));
        let router = Some(RouterThresholds::current(
            self.store.focus_snapshot().await?.as_deref(),
        ));
        let wake = self
            .store
            .wake_counts(window.since, QUIET_TURN_LINE)
            .await?;
        let wake_receipts = self.store.wake_receipts(since, READ_CAP).await?;
        let compact_turns = self.store.compact_turns(since, READ_CAP).await?;
        Ok(Collected {
            perceive,
            focus,
            beliefs,
            labels,
            state,
            cascade,
            router,
            wake,
            wake_receipts,
            compact_turns,
        })
    }

    /// The window's receipts that match `query`, newest first.
    ///
    /// # Errors
    ///
    /// [`DbError`] when the database fails.
    pub async fn trace(&self, query: &LabTraceQuery, now: Timestamp) -> Result<LabTrace, DbError> {
        let window = Window::last(query.days, now);
        let collected = self.collect(window).await?;
        let all = collected.receipts();
        let count = |stage: LabStage| all.iter().filter(|r| r.view.stage == stage).count();
        let sources = [
            LabStage::Perceive,
            LabStage::Ground,
            LabStage::Revision,
            LabStage::Focus,
            LabStage::Wake,
            LabStage::Compact,
        ]
        .into_iter()
        .map(|stage| LabSource {
            stage,
            receipts: u64::try_from(count(stage)).unwrap_or(u64::MAX),
            live: !matches!(stage, LabStage::Ground),
        })
        .collect();
        let needle = query
            .q
            .as_deref()
            .map(str::trim)
            .filter(|q| !q.is_empty())
            .map(str::to_lowercase);
        let matching: Vec<Receipt> = all
            .into_iter()
            .filter(|r| query.stage.is_none_or(|stage| r.view.stage == stage))
            .filter(|r| !query.anomalies.unwrap_or(false) || r.view.anomaly)
            .filter(|r| !query.unlabeled.unwrap_or(false) || r.view.label.is_none())
            .filter(|r| !query.decisions.unwrap_or(false) || r.view.gate_decision)
            .filter(|r| query.message.is_none_or(|m| r.view.message_id == Some(m)))
            .filter(|r| needle.as_deref().is_none_or(|q| r.matches(q)))
            .collect();
        let limit = usize::try_from(
            query
                .limit
                .unwrap_or(LAB_DEFAULT_LIMIT)
                .clamp(1, LAB_MAX_LIMIT),
        )
        .unwrap_or(usize::MAX);
        Ok(LabTrace {
            days: window.days,
            since: window.since_secs(),
            total: u64::try_from(matching.len()).unwrap_or(u64::MAX),
            receipts: matching.into_iter().take(limit).map(|r| r.view).collect(),
            sources,
            thresholds: collected.thresholds(),
        })
    }

    /// Keeps the owner's verdict on a receipt, replacing any it had.
    ///
    /// # Errors
    ///
    /// [`LabError::Invalid`] for an id that names no stage or a note that is too long;
    /// [`LabError::Db`] when the database fails.
    pub async fn label(
        &self,
        request: &LabLabelRequest,
        now: Timestamp,
    ) -> Result<LabLabel, LabError> {
        let id = request.receipt_id.trim();
        if id.is_empty()
            || id.len() > MAX_RECEIPT_ID
            || !RECEIPT_PREFIXES
                .iter()
                .any(|p| id.starts_with(p) && id.len() > p.len())
        {
            return Err(LabError::Invalid(
                "receiptId must name a receipt (perceive:, focus:, beliefs:, wake: or compact:)"
                    .to_owned(),
            ));
        }
        let note = request
            .note
            .as_deref()
            .map(str::trim)
            .filter(|n| !n.is_empty());
        if note.is_some_and(|n| n.chars().count() > LAB_NOTE_MAX_CHARS) {
            return Err(LabError::Invalid(format!(
                "a note is at most {LAB_NOTE_MAX_CHARS} characters"
            )));
        }
        let kept = self
            .store
            .put_label(id, request.verdict.as_str(), note, now)
            .await?;
        label_view(&kept).ok_or_else(|| LabError::Invalid("unknown verdict".to_owned()))
    }

    /// Every label, newest first.
    ///
    /// # Errors
    ///
    /// [`DbError`] when the database fails.
    pub async fn labels(&self) -> Result<LabLabels, DbError> {
        Ok(LabLabels {
            labels: self
                .store
                .labels(opensecond_db::MAX_LAB_LABELS)
                .await?
                .iter()
                .filter_map(label_view)
                .collect(),
        })
    }

    /// The window measured.
    ///
    /// # Errors
    ///
    /// [`DbError`] when the database fails.
    pub async fn scoreboard(
        &self,
        days: Option<u32>,
        now: Timestamp,
    ) -> Result<LabScoreboard, DbError> {
        let window = Window::last(days, now);
        let collected = self.collect(window).await?;
        Ok(score::scoreboard(window, &collected))
    }

    /// The window's receipts decided again under `request`'s thresholds. Nothing live changes.
    ///
    /// # Errors
    ///
    /// [`LabError::Invalid`] for thresholds out of range; [`LabError::Db`] when the database
    /// fails.
    pub async fn replay(
        &self,
        request: &LabReplayRequest,
        now: Timestamp,
    ) -> Result<LabReplay, LabError> {
        let window = Window::last(request.days, now);
        let collected = self.collect(window).await?;
        replay::replay(window, &collected, request)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_is_clamped_to_one_to_ninety_days() {
        let now: Timestamp = "2026-12-10T12:00:00Z".parse().unwrap();
        assert_eq!(Window::last(None, now).days, 7);
        assert_eq!(Window::last(Some(0), now).days, 1);
        assert_eq!(Window::last(Some(400), now).days, 90);
        assert_eq!(
            Window::last(Some(1), now).since,
            "2026-12-09T12:00:00Z".parse::<Timestamp>().unwrap()
        );
    }
}
