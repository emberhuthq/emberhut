//! The Lab's reads and labels (developer mode).
//!
//! The Lab only ever reads what the gates already keep: Perceive's decisions, Focus's routing
//! events, and Beliefs', Wake's and Compact's receipts, each through its own plugin's namespaced
//! store (so the same `plugin_<id>_*` checks hold), and the event turns the assistant was woken
//! for. What it writes is its own: `lab_labels`, the owner's verdict on a receipt. A plugin that
//! is off (its tables never made) reads as empty, never as an error.

use std::collections::BTreeMap;

use jiff::Timestamp;
use sea_orm::sea_query::OnConflict;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, DatabaseConnection, EntityTrait, PaginatorTrait, QueryFilter,
    QueryOrder, QuerySelect,
};
use serde_json::Value;

use crate::DbError;
use crate::entity::{lab_label, log_line, message};
use crate::plugins::{PluginStore, PluginStoreError, SqlValue};
use crate::time::{instant, millis};

/// The most labels read back at once.
pub const MAX_LAB_LABELS: u64 = 5_000;

/// One label: the owner's verdict on a receipt.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LabLabel {
    /// The receipt labeled.
    pub receipt_id: String,
    /// The verdict, as its wire name.
    pub verdict: String,
    /// A short note, if any.
    pub note: Option<String>,
    /// When it was labeled.
    pub at: Timestamp,
}

/// One kept Perceive decision.
#[derive(Clone, Debug, PartialEq)]
pub struct PerceiveDecisionRow {
    /// Its id.
    pub decision_id: String,
    /// The room it was read in, if a room's.
    pub room_id: Option<i64>,
    /// The message it read, if one.
    pub message_id: Option<i64>,
    /// The tone read.
    pub social_tone: String,
    /// The dialogue act read, if the reading parsed.
    pub dialogue_act: Option<String>,
    /// The modality read, if the reading parsed.
    pub modality: Option<String>,
    /// `accept_local`, `escalate` or `abstain`.
    pub cascade_action: String,
    /// The calibrated confidence.
    pub calibrated_confidence: f64,
    /// Claims let through.
    pub mutated_claims: i64,
    /// Claims held back.
    pub quarantined_claims: i64,
    /// Whether it was sent up to a stronger model.
    pub requires_escalation: bool,
    /// Whether forced syntax hid a low decision confidence.
    pub saturated: bool,
    /// The whole decision, as Perceive kept it.
    pub decision_json: String,
    /// When it was made (epoch seconds).
    pub created_at_secs: i64,
}

/// One kept Focus event.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FocusEventRow {
    /// Its id.
    pub id: i64,
    /// The scope (`room:<id>`).
    pub scope_id: String,
    /// `stack_updated`, `candidate_created`, `abstained`, `task_synced`, `swept`, ...
    pub kind: String,
    /// One line on what happened.
    pub summary: String,
    /// What happened, as Focus kept it.
    pub payload_json: String,
    /// When (epoch seconds).
    pub created_at_secs: i64,
}

/// One kept Beliefs receipt.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BeliefsReceiptRow {
    /// Its id.
    pub event_id: String,
    /// The task whose ask it is about.
    pub task_id: i64,
    /// `withdrawn`, `already_closed` or `may_be_stale`.
    pub outcome: String,
    /// The ask's label.
    pub label: String,
    /// What settled it.
    pub note: String,
    /// When (epoch seconds).
    pub at_secs: i64,
}

/// One kept Wake receipt: the gate's verdict on a room's batch, and how the turn ended.
#[derive(Clone, Debug, PartialEq)]
pub struct WakeReceiptRow {
    /// Its id.
    pub receipt_id: String,
    /// The room.
    pub room_id: i64,
    /// When it was decided (epoch seconds).
    pub created_at_secs: i64,
    /// `off`, `shadow` or `active`.
    pub mode: String,
    /// `wake`, `ask`, `defer` or `drop`.
    pub verdict: String,
    /// What the wake rule did: `wake`, `ask` or `hold`.
    pub applied: String,
    /// Events in the batch.
    pub event_count: i64,
    /// Their kinds, comma-separated.
    pub kinds: String,
    /// `Σ benefit`.
    pub benefit: f64,
    /// The wake cost without the fitted constants, plus the lowest source offset.
    pub measured_cost: f64,
    /// The base cost in effect.
    pub base_cost: f64,
    /// Quiet hours.
    pub quiet: bool,
    /// The message the wake started as, once posted.
    pub message_id: Option<i64>,
    /// `replied`, `worked`, `no_reply` or `cut`, once known.
    pub outcome: Option<String>,
    /// Tool uses in that turn.
    pub tool_count: Option<i64>,
    /// The whole receipt, as Wake kept it.
    pub detail_json: String,
}

/// The event turns the assistant was woken for, and how many it let pass quietly.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct WakeCounts {
    /// Event lines put in the chats.
    pub event_turns: u64,
    /// Turns answered with nothing for the owner (`NO_REPLY`).
    pub quiet_turns: u64,
}

/// One turn recorded by the Compact plugin.
#[derive(Clone, Debug, PartialEq)]
pub struct CompactTurnRow {
    /// Row id inside `plugin_compact_turns`.
    pub id: i64,
    /// The room.
    pub room_id: i64,
    /// Provider/Claude session id, if known.
    pub session_id: Option<String>,
    /// Turn index in the room/session.
    pub turn_index: i64,
    /// Posted message id for the turn, if any.
    pub message_id: Option<i64>,
    /// Turn completion timestamp (epoch seconds).
    pub at_secs: i64,
    /// Configured plugin mode when the turn ran (`off`, `shadow`, or `active`).
    pub mode: String,
    /// Model name, if reported.
    pub model: Option<String>,
    /// Uncached input tokens billed at full price.
    pub input_tokens: i64,
    /// Tokens served from prompt cache reads.
    pub cache_read_tokens: i64,
    /// Ephemeral 5-minute cache write tokens.
    pub cache_write_tokens: i64,
    /// Extended 1-hour cache write tokens.
    pub cache_write_1h_tokens: i64,
    /// Output tokens generated.
    pub output_tokens: i64,
    /// API calls inside the turn.
    pub api_calls: i64,
    /// Context size after the turn.
    pub context_tokens: i64,
    /// Whether the underlying harness reported auto-compaction.
    pub compacted: bool,
    /// Whether the turn started a fresh session.
    pub fresh_session: bool,
    /// Trigger verdict (`fire` or `hold`), when scored.
    pub decision: Option<String>,
    /// Trigger action wire name (`resume_warm`, `mask_in_place`, `cold_reset_checkpoint`).
    pub action: Option<String>,
    /// Predicted net saving in USD, when scored.
    pub net_saving_usd: Option<f64>,
    /// Predicted context tokens saved per turn, when scored.
    pub tokens_saved_per_turn: Option<i64>,
    /// Serialized `CompactReceipt` JSON, when scored.
    pub receipt_json: Option<String>,
}

/// Reads the gates' receipts and keeps the Lab's labels.
#[derive(Clone, Debug)]
pub struct LabStore {
    conn: DatabaseConnection,
}

impl LabStore {
    pub(crate) const fn new(conn: DatabaseConnection) -> Self {
        Self { conn }
    }

    /// Keeps `verdict` (and `note`) for `receipt_id`, replacing any label it had.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn put_label(
        &self,
        receipt_id: &str,
        verdict: &str,
        note: Option<&str>,
        now: Timestamp,
    ) -> Result<LabLabel, DbError> {
        lab_label::Entity::insert(lab_label::ActiveModel {
            receipt_id: Set(receipt_id.to_owned()),
            verdict: Set(verdict.to_owned()),
            note: Set(note.map(str::to_owned)),
            labeled_at: Set(millis(now)),
        })
        .on_conflict(
            OnConflict::column(lab_label::Column::ReceiptId)
                .update_columns([
                    lab_label::Column::Verdict,
                    lab_label::Column::Note,
                    lab_label::Column::LabeledAt,
                ])
                .to_owned(),
        )
        .exec_without_returning(&self.conn)
        .await?;
        Ok(LabLabel {
            receipt_id: receipt_id.to_owned(),
            verdict: verdict.to_owned(),
            note: note.map(str::to_owned),
            at: instant(millis(now))?,
        })
    }

    /// The labels, newest first, at most `limit` (capped at [`MAX_LAB_LABELS`]).
    ///
    /// # Errors
    ///
    /// [`DbError::Query`], or [`DbError::InstantOutOfRange`] for a corrupt row.
    pub async fn labels(&self, limit: u64) -> Result<Vec<LabLabel>, DbError> {
        lab_label::Entity::find()
            .order_by_desc(lab_label::Column::LabeledAt)
            .order_by_asc(lab_label::Column::ReceiptId)
            .limit(limit.min(MAX_LAB_LABELS))
            .all(&self.conn)
            .await?
            .into_iter()
            .map(|row| {
                Ok(LabLabel {
                    receipt_id: row.receipt_id,
                    verdict: row.verdict,
                    note: row.note,
                    at: instant(row.labeled_at)?,
                })
            })
            .collect()
    }

    /// Every label, by receipt (at most [`MAX_LAB_LABELS`], the newest).
    ///
    /// # Errors
    ///
    /// As [`Self::labels`].
    pub async fn label_map(&self) -> Result<BTreeMap<String, LabLabel>, DbError> {
        Ok(self
            .labels(MAX_LAB_LABELS)
            .await?
            .into_iter()
            .map(|label| (label.receipt_id.clone(), label))
            .collect())
    }

    /// Perceive's decisions made at or after `since_secs`, newest first, at most `limit`.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`] on a database failure (a Perceive that never ran reads as none).
    pub async fn perceive_decisions(
        &self,
        since_secs: i64,
        limit: u64,
    ) -> Result<Vec<PerceiveDecisionRow>, DbError> {
        let rows = read(
            &self.plugin("perceive")?,
            "SELECT decision_id, room_id, message_id, social_tone, dialogue_act, modality, \
             cascade_action, calibrated_confidence, mutated_claims, quarantined_claims, \
             requires_escalation, saturated, decision_json, created_at_secs \
             FROM plugin_perceive_decisions WHERE created_at_secs >= ? \
             ORDER BY created_at_secs DESC, decision_id ASC LIMIT ?",
            vec![SqlValue::Integer(since_secs), limit_param(limit)],
        )
        .await?;
        Ok(rows
            .iter()
            .map(|row| PerceiveDecisionRow {
                decision_id: text(row, "decision_id"),
                room_id: int(row, "room_id"),
                message_id: int(row, "message_id"),
                social_tone: text(row, "social_tone"),
                dialogue_act: opt_text(row, "dialogue_act"),
                modality: opt_text(row, "modality"),
                cascade_action: text(row, "cascade_action"),
                calibrated_confidence: real(row, "calibrated_confidence"),
                mutated_claims: int(row, "mutated_claims").unwrap_or_default(),
                quarantined_claims: int(row, "quarantined_claims").unwrap_or_default(),
                requires_escalation: int(row, "requires_escalation").unwrap_or_default() != 0,
                saturated: int(row, "saturated").unwrap_or_default() != 0,
                decision_json: text(row, "decision_json"),
                created_at_secs: int(row, "created_at_secs").unwrap_or_default(),
            })
            .collect())
    }

    /// The latest Perceive engine snapshot kept for any scope, if any.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn perceive_snapshot(&self) -> Result<Option<String>, DbError> {
        let rows = read(
            &self.plugin("perceive")?,
            "SELECT snapshot_json FROM plugin_perceive_snapshots \
             ORDER BY updated_at_secs DESC LIMIT 1",
            Vec::new(),
        )
        .await?;
        Ok(rows.first().map(|row| text(row, "snapshot_json")))
    }

    /// Focus's events at or after `since_secs`, newest first, at most `limit`.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn focus_events(
        &self,
        since_secs: i64,
        limit: u64,
    ) -> Result<Vec<FocusEventRow>, DbError> {
        let rows = read(
            &self.plugin("focus")?,
            "SELECT id, scope_id, kind, summary, payload_json, created_at_secs \
             FROM plugin_focus_events WHERE created_at_secs >= ? \
             ORDER BY created_at_secs DESC, id DESC LIMIT ?",
            vec![SqlValue::Integer(since_secs), limit_param(limit)],
        )
        .await?;
        Ok(rows
            .iter()
            .map(|row| FocusEventRow {
                id: int(row, "id").unwrap_or_default(),
                scope_id: text(row, "scope_id"),
                kind: text(row, "kind"),
                summary: text(row, "summary"),
                payload_json: text(row, "payload_json"),
                created_at_secs: int(row, "created_at_secs").unwrap_or_default(),
            })
            .collect())
    }

    /// The latest Focus engine snapshot kept for any scope, if any.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn focus_snapshot(&self) -> Result<Option<String>, DbError> {
        let rows = read(
            &self.plugin("focus")?,
            "SELECT snapshot_json FROM plugin_focus_snapshots \
             ORDER BY updated_at_secs DESC LIMIT 1",
            Vec::new(),
        )
        .await?;
        Ok(rows.first().map(|row| text(row, "snapshot_json")))
    }

    /// Beliefs' receipts at or after `since_secs`, newest first, at most `limit`.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn beliefs_receipts(
        &self,
        since_secs: i64,
        limit: u64,
    ) -> Result<Vec<BeliefsReceiptRow>, DbError> {
        let rows = read(
            &self.plugin("beliefs")?,
            "SELECT event_id, task_id, outcome, label, note, at_secs \
             FROM plugin_beliefs_receipts WHERE at_secs >= ? \
             ORDER BY at_secs DESC, event_id ASC LIMIT ?",
            vec![SqlValue::Integer(since_secs), limit_param(limit)],
        )
        .await?;
        Ok(rows
            .iter()
            .map(|row| BeliefsReceiptRow {
                event_id: text(row, "event_id"),
                task_id: int(row, "task_id").unwrap_or_default(),
                outcome: text(row, "outcome"),
                label: text(row, "label"),
                note: text(row, "note"),
                at_secs: int(row, "at_secs").unwrap_or_default(),
            })
            .collect())
    }

    /// Beliefs' kept state, if any.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn beliefs_state(&self) -> Result<Option<String>, DbError> {
        let rows = read(
            &self.plugin("beliefs")?,
            "SELECT state_json FROM plugin_beliefs_state WHERE id = 1",
            Vec::new(),
        )
        .await?;
        Ok(rows.first().map(|row| text(row, "state_json")))
    }

    /// Wake's receipts at or after `since_secs`, newest first, at most `limit`.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn wake_receipts(
        &self,
        since_secs: i64,
        limit: u64,
    ) -> Result<Vec<WakeReceiptRow>, DbError> {
        let rows = read(
            &self.plugin("wake")?,
            "SELECT receipt_id, room_id, created_at_secs, mode, verdict, applied, event_count, \
             kinds, benefit, measured_cost, base_cost, quiet, message_id, outcome, tool_count, \
             detail_json FROM plugin_wake_receipts WHERE created_at_secs >= ? \
             ORDER BY created_at_secs DESC, receipt_id ASC LIMIT ?",
            vec![SqlValue::Integer(since_secs), limit_param(limit)],
        )
        .await?;
        Ok(rows
            .iter()
            .map(|row| WakeReceiptRow {
                receipt_id: text(row, "receipt_id"),
                room_id: int(row, "room_id").unwrap_or_default(),
                created_at_secs: int(row, "created_at_secs").unwrap_or_default(),
                mode: text(row, "mode"),
                verdict: text(row, "verdict"),
                applied: text(row, "applied"),
                event_count: int(row, "event_count").unwrap_or_default(),
                kinds: text(row, "kinds"),
                benefit: real(row, "benefit"),
                measured_cost: real(row, "measured_cost"),
                base_cost: real(row, "base_cost"),
                quiet: int(row, "quiet").unwrap_or_default() != 0,
                message_id: int(row, "message_id"),
                outcome: opt_text(row, "outcome"),
                tool_count: int(row, "tool_count"),
                detail_json: text(row, "detail_json"),
            })
            .collect())
    }

    /// The event turns put in the chats since `since`, and how many activity lines say a turn
    /// was answered with `quiet_line` (the assistant's `NO_REPLY`).
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn wake_counts(
        &self,
        since: Timestamp,
        quiet_line: &str,
    ) -> Result<WakeCounts, DbError> {
        let event_turns = message::Entity::find()
            .filter(message::Column::Author.eq(message::Author::Event))
            .filter(message::Column::CreatedAt.gte(millis(since)))
            .count(&self.conn)
            .await?;
        let quiet_turns = log_line::Entity::find()
            .filter(log_line::Column::Text.eq(quiet_line))
            .filter(log_line::Column::At.gte(millis(since)))
            .count(&self.conn)
            .await?;
        Ok(WakeCounts {
            event_turns,
            quiet_turns,
        })
    }

    /// Compact's recorded turns at or after `since_secs`, newest first, at most `limit`.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`] on a database failure (a Compact plugin that never ran reads as none).
    pub async fn compact_turns(
        &self,
        since_secs: i64,
        limit: u64,
    ) -> Result<Vec<CompactTurnRow>, DbError> {
        let rows = read(
            &self.plugin("compact")?,
            "SELECT id, room_id, session_id, turn_index, message_id, at_secs, mode, model, \
             input_tokens, cache_read_tokens, cache_write_tokens, cache_write_1h_tokens, \
             output_tokens, api_calls, context_tokens, compacted, fresh_session, decision, \
             action, net_saving_usd, tokens_saved_per_turn, receipt_json \
             FROM plugin_compact_turns WHERE at_secs >= ? \
             ORDER BY at_secs DESC, id DESC LIMIT ?",
            vec![SqlValue::Integer(since_secs), limit_param(limit)],
        )
        .await?;
        Ok(rows
            .iter()
            .map(|row| CompactTurnRow {
                id: int(row, "id").unwrap_or_default(),
                room_id: int(row, "room_id").unwrap_or_default(),
                session_id: opt_text(row, "session_id"),
                turn_index: int(row, "turn_index").unwrap_or_default(),
                message_id: int(row, "message_id"),
                at_secs: int(row, "at_secs").unwrap_or_default(),
                mode: text(row, "mode"),
                model: opt_text(row, "model"),
                input_tokens: int(row, "input_tokens").unwrap_or_default(),
                cache_read_tokens: int(row, "cache_read_tokens").unwrap_or_default(),
                cache_write_tokens: int(row, "cache_write_tokens").unwrap_or_default(),
                cache_write_1h_tokens: int(row, "cache_write_1h_tokens").unwrap_or_default(),
                output_tokens: int(row, "output_tokens").unwrap_or_default(),
                api_calls: int(row, "api_calls").unwrap_or_default(),
                context_tokens: int(row, "context_tokens").unwrap_or_default(),
                compacted: int(row, "compacted").unwrap_or_default() != 0,
                fresh_session: int(row, "fresh_session").unwrap_or_default() != 0,
                decision: opt_text(row, "decision"),
                action: opt_text(row, "action"),
                net_saving_usd: opt_real(row, "net_saving_usd"),
                tokens_saved_per_turn: int(row, "tokens_saved_per_turn"),
                receipt_json: opt_text(row, "receipt_json"),
            })
            .collect())
    }

    fn plugin(&self, id: &str) -> Result<PluginStore, DbError> {
        PluginStore::new(self.conn.clone(), id).map_err(|err| store_error(&err))
    }
}

fn store_error(err: &PluginStoreError) -> DbError {
    DbError::Query(sea_orm::DbErr::Custom(err.to_string()))
}

/// Runs a read through a plugin's own store; a table the plugin never made reads as no rows.
async fn read(
    store: &PluginStore,
    sql: &str,
    params: Vec<SqlValue>,
) -> Result<Vec<BTreeMap<String, Value>>, DbError> {
    match store.query(sql, params).await {
        Ok(rows) => Ok(rows),
        Err(err) if missing_table(&err) => Ok(Vec::new()),
        Err(err) => Err(store_error(&err)),
    }
}

/// Whether `err` (or what caused it) is SQLite saying the table does not exist.
fn missing_table(err: &(dyn std::error::Error + 'static)) -> bool {
    let mut cause = Some(err);
    while let Some(err) = cause {
        if err.to_string().contains("no such table") {
            return true;
        }
        cause = err.source();
    }
    false
}

fn limit_param(limit: u64) -> SqlValue {
    SqlValue::Integer(i64::try_from(limit).unwrap_or(i64::MAX))
}

fn text(row: &BTreeMap<String, Value>, key: &str) -> String {
    row.get(key)
        .and_then(Value::as_str)
        .map_or_else(String::new, str::to_owned)
}

fn opt_text(row: &BTreeMap<String, Value>, key: &str) -> Option<String> {
    row.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

fn int(row: &BTreeMap<String, Value>, key: &str) -> Option<i64> {
    row.get(key).and_then(Value::as_i64)
}

fn real(row: &BTreeMap<String, Value>, key: &str) -> f64 {
    row.get(key).and_then(Value::as_f64).unwrap_or_default()
}

fn opt_real(row: &BTreeMap<String, Value>, key: &str) -> Option<f64> {
    row.get(key).and_then(Value::as_f64)
}
