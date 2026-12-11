//! Wire types of `/api/plugins/wake/*`.

use serde::{Deserialize, Serialize};
use utoipa::{IntoParams, ToSchema};

use crate::gate::WakeMode;

/// The gate's settings.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct WakeConfigView {
    /// Off, shadow (decide and keep receipts, wake as before) or active (apply verdicts).
    pub mode: WakeMode,
    /// `VoC` base cost of a wake (fitted).
    pub base_cost: f64,
    /// Quiet-hours surcharge on a wake (fitted).
    pub quiet_hours_penalty: f64,
    /// Whether the Ask outcome is on.
    pub ask_enabled: bool,
    /// `κ`: the owner's effort of one question.
    pub ask_effort: f64,
    /// `G`: gain of a right action.
    pub act_gain: f64,
    /// `C`: cost of a wasted wake.
    pub wrong_act_cost: f64,
    /// `M`: cost of a miss.
    pub miss_cost: f64,
    /// `1 − κ/(G+C)`: action rate needed to wake unasked.
    pub act_threshold: f64,
    /// `κ/(G+M)`: addressed probability needed to ask.
    pub ask_threshold: f64,
    /// Whether calibration forgets (7-day half-life) and detects source changes.
    pub forgetting: bool,
    /// Kinds that always wake in Active mode.
    pub always_wake_kinds: Vec<String>,
    /// Longest a dropped batch waits in Active mode, in seconds.
    pub digest_after_secs: i64,
}

/// `POST /config`: what to change (anything left out stays).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WakeConfigUpdate {
    /// Off, shadow or active.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mode: Option<WakeMode>,
    /// `VoC` base cost (0.1 to 50).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_cost: Option<f64>,
    /// Quiet-hours surcharge (0 to 100).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quiet_hours_penalty: Option<f64>,
    /// Ask outcome on or off.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ask_enabled: Option<bool>,
    /// `κ` (0 to 100).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ask_effort: Option<f64>,
    /// `G` (0 to 100).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub act_gain: Option<f64>,
    /// `C` (0 to 100).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wrong_act_cost: Option<f64>,
    /// `M` (0 to 100).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub miss_cost: Option<f64>,
    /// Forgetting on or off.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub forgetting: Option<bool>,
    /// Kinds that always wake in Active mode.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub always_wake_kinds: Option<Vec<String>>,
}

/// A window of days (1 to 90, 7 by default).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, IntoParams)]
#[serde(rename_all = "camelCase")]
#[into_params(parameter_in = Query)]
pub struct WakeWindowQuery {
    /// Days back from now.
    #[serde(default)]
    pub days: Option<u32>,
    /// Receipts listed at most (200 by default, 1,000 at most).
    #[serde(default)]
    pub limit: Option<u32>,
}

/// Counts of the gate's verdicts against the real outcomes.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct WakeScoreView {
    /// Receipts joined to a reply or `NO_REPLY`.
    pub joined: u64,
    /// Real turns that replied or worked quietly.
    pub replied: u64,
    /// Of those, quiet turns that used tools.
    pub worked: u64,
    /// `NO_REPLY` share of the real wakes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub real_no_reply_rate: Option<f64>,
    /// The gate's verdicts: wake.
    pub would_wake: u64,
    /// Ask.
    pub would_ask: u64,
    /// Defer.
    pub would_defer: u64,
    /// Drop.
    pub would_drop: u64,
    /// Gate woke, turn replied.
    pub true_wakes: u64,
    /// Gate woke, turn was `NO_REPLY`.
    pub wasted_wakes: u64,
    /// Gate deferred or dropped, turn replied (delayed, not lost).
    pub missed: u64,
    /// Gate deferred or dropped, turn was `NO_REPLY`.
    pub saved: u64,
    /// Share of the gate's wakes that replied.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub precision: Option<f64>,
    /// Share of replying turns the gate kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recall: Option<f64>,
    /// An equal-budget random gate's precision (the base rate).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub random_precision: Option<f64>,
}

/// One calibrated source (room and event kind).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct WakeSourceView {
    /// `room:<id>/<kind>`.
    pub source: String,
    /// Posterior action rate (classic counts).
    pub posterior: f64,
    /// Wakes that replied.
    pub acted: u64,
    /// Wakes that ended `NO_REPLY`.
    pub no_reply: u64,
    /// Calibrated threshold offset.
    pub threshold_offset: f64,
    /// Source changes detected.
    pub change_points: u64,
}

/// `GET /summary`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct WakeSummaryResponse {
    /// Settings.
    pub config: WakeConfigView,
    /// The window, in days.
    pub days: u32,
    /// Receipts in the window.
    pub receipts: u64,
    /// The scoreboard.
    pub score: WakeScoreView,
    /// Calibrated sources, busiest first (at most 50).
    pub sources: Vec<WakeSourceView>,
}

/// One event's part in a receipt.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct WakeEventView {
    /// The event.
    pub event_id: i64,
    /// Its kind.
    pub kind: String,
    /// `wake_now`, `ask`, `coalesce`, `defer_until`, `drop` or `fail_open`.
    pub decision: String,
    /// Calibrated action rate `p`.
    pub p: f64,
    /// Addressed probability `α`.
    pub alpha: f64,
    /// `p · DelayLoss`.
    pub benefit: f64,
    /// Wake cost plus the source's offset.
    pub threshold: f64,
    /// Why.
    pub reason: String,
}

/// One receipt.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct WakeReceiptView {
    /// `wake:<receipt id>` (the Lab's receipt id).
    pub id: String,
    /// The room.
    pub room_id: i64,
    /// When (epoch seconds).
    pub at: i64,
    /// Mode it was made in.
    pub mode: WakeMode,
    /// `wake`, `ask`, `defer` or `drop`.
    pub verdict: String,
    /// What the wake rule did: `wake`, `ask` or `hold`.
    pub applied: String,
    /// Why Active woke anyway, if it did.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub override_reason: Option<String>,
    /// `Σ benefit`.
    pub benefit: f64,
    /// Wake cost without base and quiet surcharge, plus the lowest offset.
    pub measured_cost: f64,
    /// Base cost in effect.
    pub base_cost: f64,
    /// Quiet hours.
    pub quiet: bool,
    /// The message the wake started as, once posted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message_id: Option<i64>,
    /// `replied`, `worked`, `no_reply` or `cut`, once known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome: Option<String>,
    /// Tool uses in that turn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_count: Option<i64>,
    /// The events.
    pub events: Vec<WakeEventView>,
}

/// `GET /receipts`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct WakeReceiptsResponse {
    /// Newest first.
    pub receipts: Vec<WakeReceiptView>,
}

/// An equal-budget random gate.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct WakeRandomView {
    /// Expected precision (the base rate).
    pub precision: f64,
    /// Expected recall (the share woken).
    pub recall: f64,
    /// Expected loss.
    pub expected_loss: f64,
}

/// A gate's verdicts on the fit's samples.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct WakeConfusionView {
    /// Woke, replied.
    pub true_wakes: u64,
    /// Woke, `NO_REPLY`.
    pub wasted_wakes: u64,
    /// Skipped, replied.
    pub missed: u64,
    /// Skipped, `NO_REPLY`.
    pub saved: u64,
    /// Share of wakes that replied.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub precision: Option<f64>,
    /// Share of replies kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub recall: Option<f64>,
}

/// `GET /fit`: the cost constants that best explain the window's outcomes.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct WakeFitResponse {
    /// The window, in days.
    pub days: u32,
    /// Joined receipts fitted on.
    pub samples: u64,
    /// Base cost in effect.
    pub current_base_cost: f64,
    /// Quiet surcharge in effect.
    pub current_quiet_hours_penalty: f64,
    /// Fitted base cost (none: too few daytime samples).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_cost: Option<f64>,
    /// Fitted quiet surcharge (none: too few quiet-hours samples).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quiet_hours_penalty: Option<f64>,
    /// With the constants in effect.
    pub current: WakeConfusionView,
    /// With the fitted constants.
    pub fitted: WakeConfusionView,
    /// Waking on everything (today without the gate).
    pub wake_all: WakeConfusionView,
    /// An equal-budget random gate.
    pub random: WakeRandomView,
    /// `λ_FP · wasted + λ_FN · missed` with the constants in effect.
    pub current_loss: f64,
    /// The same with the fitted ones.
    pub fitted_loss: f64,
}
