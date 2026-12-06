//! Scoped SQLite persistence over `PluginStoreHandle` (`plugin_parties_*` tables and
//! `plugin:parties:*` settings).

use emberhut_core::party;
use emberhut_plugin_sdk::{PluginError, PluginStoreHandle, SqlParam, SqlRow};
use serde_json::Value;

use crate::dto::{PartiesConfigView, PartyActivityView, PartyPresetView};

const KEY_TURN_CONTEXT_ENABLED: &str = "turnContextEnabled";
const KEY_DEFAULT_MAX_TURNS: &str = "defaultMaxTurns";
const KEY_DEFAULT_MAX_TOKENS: &str = "defaultMaxTokens";
const KEY_DEFAULT_MODEL: &str = "defaultModel";

const MAX_ACTIVITY_KEPT: usize = 100;

/// Persistent store adapter over `PluginStoreHandle` scoped strictly to `plugin_parties_*`.
#[derive(Clone, Debug)]
pub(crate) struct PartiesPersistence {
    store: PluginStoreHandle,
}

impl PartiesPersistence {
    pub(crate) fn new(store: PluginStoreHandle) -> Self {
        Self { store }
    }

    pub(crate) async fn set_turn_context_enabled(&self, enabled: bool) -> Result<(), PluginError> {
        self.store
            .set_setting_as(KEY_TURN_CONTEXT_ENABLED, &enabled)
            .await
    }

    pub(crate) async fn set_default_max_turns(&self, turns: u32) -> Result<(), PluginError> {
        let clamped = turns.clamp(1, 100);
        self.store
            .set_setting_as(KEY_DEFAULT_MAX_TURNS, &clamped)
            .await
    }

    pub(crate) async fn set_default_max_tokens(&self, tokens: u64) -> Result<(), PluginError> {
        let clamped = tokens.clamp(5_000, 2_000_000);
        self.store
            .set_setting_as(KEY_DEFAULT_MAX_TOKENS, &clamped)
            .await
    }

    pub(crate) async fn set_default_model(&self, model: &str) -> Result<(), PluginError> {
        let known = party::known_model(model);
        self.store
            .set_setting_as(KEY_DEFAULT_MODEL, &known.to_owned())
            .await
    }

    pub(crate) async fn load_config(&self) -> Result<PartiesConfigView, PluginError> {
        let turn_context_enabled = self
            .store
            .get_setting_as::<bool>(KEY_TURN_CONTEXT_ENABLED)
            .await?
            .unwrap_or(true);
        let default_max_turns = self
            .store
            .get_setting_as::<u32>(KEY_DEFAULT_MAX_TURNS)
            .await?
            .unwrap_or(party::DEFAULT_MAX_TURNS)
            .clamp(1, 100);
        let default_max_tokens = self
            .store
            .get_setting_as::<u64>(KEY_DEFAULT_MAX_TOKENS)
            .await?
            .unwrap_or(party::DEFAULT_MAX_TOKENS)
            .clamp(5_000, 2_000_000);
        let default_model = self
            .store
            .get_setting_as::<String>(KEY_DEFAULT_MODEL)
            .await?
            .map_or_else(
                || party::DEFAULT_MODEL.to_owned(),
                |m| party::known_model(&m).to_owned(),
            );

        Ok(PartiesConfigView {
            turn_context_enabled,
            default_max_turns,
            default_max_tokens,
            default_model,
        })
    }

    pub(crate) async fn upsert_preset(&self, preset: &PartyPresetView) -> Result<(), PluginError> {
        self.store
            .execute(
                "INSERT OR REPLACE INTO plugin_parties_presets \
                 (preset_id, name, role, model, color, created_at_secs, updated_at_secs) \
                 VALUES (?, ?, ?, ?, ?, ?, ?)",
                vec![
                    SqlParam::Text(preset.preset_id.clone()),
                    SqlParam::Text(preset.name.clone()),
                    SqlParam::Text(preset.role.clone()),
                    SqlParam::Text(preset.model.clone()),
                    SqlParam::Text(preset.color.clone()),
                    SqlParam::Integer(preset.created_at),
                    SqlParam::Integer(preset.updated_at),
                ],
            )
            .await?;
        Ok(())
    }

    pub(crate) async fn get_preset(
        &self,
        preset_id: &str,
    ) -> Result<Option<PartyPresetView>, PluginError> {
        let rows = self
            .store
            .query(
                "SELECT preset_id, name, role, model, color, created_at_secs, updated_at_secs \
                 FROM plugin_parties_presets WHERE preset_id = ? LIMIT 1",
                vec![SqlParam::Text(preset_id.to_owned())],
            )
            .await?;
        rows.into_iter()
            .next()
            .map(|r| decode_preset(&r))
            .transpose()
    }

    pub(crate) async fn delete_preset(&self, preset_id: &str) -> Result<u64, PluginError> {
        self.store
            .execute(
                "DELETE FROM plugin_parties_presets WHERE preset_id = ?",
                vec![SqlParam::Text(preset_id.to_owned())],
            )
            .await
    }

    pub(crate) async fn list_presets(
        &self,
        limit: usize,
    ) -> Result<Vec<PartyPresetView>, PluginError> {
        let capped = i64::try_from(limit.max(1)).unwrap_or(100);
        let rows = self
            .store
            .query(
                "SELECT preset_id, name, role, model, color, created_at_secs, updated_at_secs \
                 FROM plugin_parties_presets \
                 ORDER BY updated_at_secs DESC, preset_id ASC \
                 LIMIT ?",
                vec![SqlParam::Integer(capped)],
            )
            .await?;
        rows.iter().map(decode_preset).collect()
    }

    pub(crate) async fn insert_activity(
        &self,
        activity: &PartyActivityView,
    ) -> Result<(), PluginError> {
        self.store
            .execute(
                "INSERT OR REPLACE INTO plugin_parties_activity \
                 (activity_id, party_id, kind, title, detail, created_at_secs) \
                 VALUES (?, ?, ?, ?, ?, ?)",
                vec![
                    SqlParam::Text(activity.activity_id.clone()),
                    SqlParam::Integer(activity.party_id),
                    SqlParam::Text(activity.kind.clone()),
                    SqlParam::Text(activity.title.clone()),
                    SqlParam::Text(activity.detail.clone()),
                    SqlParam::Integer(activity.created_at),
                ],
            )
            .await?;
        self.prune_activity().await
    }

    async fn prune_activity(&self) -> Result<(), PluginError> {
        let offset = i64::try_from(MAX_ACTIVITY_KEPT).unwrap_or(100);
        let stale = self
            .store
            .query(
                "SELECT activity_id FROM plugin_parties_activity \
                 ORDER BY created_at_secs DESC, activity_id DESC \
                 LIMIT 50 OFFSET ?",
                vec![SqlParam::Integer(offset)],
            )
            .await?;
        for row in stale {
            if let Ok(id) = row_str(&row, "activity_id") {
                let _ = self
                    .store
                    .execute(
                        "DELETE FROM plugin_parties_activity WHERE activity_id = ?",
                        vec![SqlParam::Text(id)],
                    )
                    .await?;
            }
        }
        Ok(())
    }

    pub(crate) async fn list_activity(
        &self,
        limit: usize,
    ) -> Result<Vec<PartyActivityView>, PluginError> {
        let capped = i64::try_from(limit.max(1)).unwrap_or(100);
        let rows = self
            .store
            .query(
                "SELECT activity_id, party_id, kind, title, detail, created_at_secs \
                 FROM plugin_parties_activity \
                 ORDER BY created_at_secs DESC, activity_id DESC \
                 LIMIT ?",
                vec![SqlParam::Integer(capped)],
            )
            .await?;
        rows.iter().map(decode_activity).collect()
    }

    pub(crate) async fn count_activity(&self) -> Result<usize, PluginError> {
        let rows = self
            .store
            .query(
                "SELECT COUNT(*) AS cnt FROM plugin_parties_activity",
                Vec::new(),
            )
            .await?;
        let cnt = rows
            .first()
            .and_then(|r| r.get("cnt"))
            .and_then(Value::as_i64)
            .unwrap_or(0)
            .max(0);
        Ok(usize::try_from(cnt).unwrap_or(0))
    }
}

fn decode_preset(row: &SqlRow) -> Result<PartyPresetView, PluginError> {
    Ok(PartyPresetView {
        preset_id: row_str(row, "preset_id")?,
        name: row_str(row, "name")?,
        role: row_str(row, "role")?,
        model: row_str(row, "model")?,
        color: row_opt_str(row, "color").unwrap_or_default(),
        created_at: row_i64(row, "created_at_secs"),
        updated_at: row_i64(row, "updated_at_secs"),
    })
}

fn decode_activity(row: &SqlRow) -> Result<PartyActivityView, PluginError> {
    Ok(PartyActivityView {
        activity_id: row_str(row, "activity_id")?,
        party_id: row_i64(row, "party_id"),
        kind: row_str(row, "kind")?,
        title: row_str(row, "title")?,
        detail: row_str(row, "detail")?,
        created_at: row_i64(row, "created_at_secs"),
    })
}

fn row_str(row: &SqlRow, key: &str) -> Result<String, PluginError> {
    match row.get(key) {
        Some(Value::String(s)) => Ok(s.clone()),
        Some(other) => Err(PluginError::Storage(format!(
            "expected string column '{key}', got {other}"
        ))),
        None => Err(PluginError::Storage(format!(
            "missing column '{key}' in parties store row"
        ))),
    }
}

fn row_opt_str(row: &SqlRow, key: &str) -> Option<String> {
    match row.get(key) {
        Some(Value::String(s)) => Some(s.clone()),
        _ => None,
    }
}

fn row_i64(row: &SqlRow, key: &str) -> i64 {
    row.get(key).and_then(Value::as_i64).unwrap_or(0)
}
