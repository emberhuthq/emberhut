//! Persistence store for installed out-of-process external plugins and explicit capability
//! approvals (`external_plugins` table).

use jiff::Timestamp;
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, DatabaseConnection, DbErr, EntityTrait, IntoActiveModel,
    QueryOrder,
};

use crate::entity::external_plugin;
use crate::time::{instant, millis};
use crate::{DbError, begin_write};

/// Stored external plugin metadata, approval state, and configuration.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StoredExternalPlugin {
    /// Plugin identifier (`[a-z0-9][a-z0-9_-]*`).
    pub id: String,
    /// Display name from the probed manifest.
    pub name: String,
    /// Semantic version string.
    pub version: String,
    /// Concise summary from the probed manifest.
    pub description: String,
    /// Validated loopback HTTP base URL.
    pub endpoint_url: String,
    /// Optional validated loopback MCP endpoint URL.
    pub mcp_endpoint_url: Option<String>,
    /// Transport identifier (e.g., `"loopback_http"`).
    pub transport: String,
    /// Serialized manifest JSON snapshot.
    pub manifest_json: String,
    /// JSON array of capabilities declared by the manifest.
    pub declared_capabilities_json: String,
    /// JSON array of capabilities explicitly approved by the owner.
    pub approved_capabilities_json: String,
    /// Whether the owner explicitly approved capabilities.
    pub capabilities_approved: bool,
    /// Whether the plugin is currently enabled.
    pub enabled: bool,
    /// Serialized JSON object storing user configuration.
    pub config_json: String,
    /// When the plugin was installed.
    pub installed_at: Timestamp,
    /// When capabilities were last approved, if ever.
    pub approved_at: Option<Timestamp>,
    /// When the record was last updated.
    pub updated_at: Timestamp,
    /// When the endpoint was last probed, if recorded.
    pub last_probed_at: Option<Timestamp>,
}

/// Parameters for installing a new external plugin (always starts disabled and unapproved).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NewExternalPlugin {
    /// Plugin identifier (`[a-z0-9][a-z0-9_-]*`).
    pub id: String,
    /// Display name from the probed manifest.
    pub name: String,
    /// Semantic version string.
    pub version: String,
    /// Description from the probed manifest.
    pub description: String,
    /// Validated loopback base URL.
    pub endpoint_url: String,
    /// Optional validated loopback MCP endpoint URL.
    pub mcp_endpoint_url: Option<String>,
    /// Transport identifier (`"loopback_http"`).
    pub transport: String,
    /// Serialized manifest JSON snapshot.
    pub manifest_json: String,
    /// JSON array of declared capabilities.
    pub declared_capabilities_json: String,
}

/// Refreshed manifest fields recorded after a live probe of an installed external plugin.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ExternalPluginProbeUpdate {
    /// Updated display name.
    pub name: String,
    /// Updated version string.
    pub version: String,
    /// Updated description.
    pub description: String,
    /// Updated optional MCP endpoint URL.
    pub mcp_endpoint_url: Option<String>,
    /// Updated manifest JSON snapshot.
    pub manifest_json: String,
    /// Updated JSON array of declared capabilities.
    pub declared_capabilities_json: String,
    /// When `true`, revokes capability approval and disables the plugin (fail-closed on drift).
    pub revoke_approval: bool,
}

/// Errors returned by [`ExternalPluginStore`].
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum ExternalPluginStoreError {
    /// An external plugin with this identifier is already installed.
    #[error("external plugin '{0}' is already installed")]
    AlreadyExists(String),
    /// No external plugin with this identifier is installed.
    #[error("external plugin '{0}' is not installed")]
    NotFound(String),
    /// Enabling an external plugin requires explicit capability approval first.
    #[error("external plugin '{0}' cannot be enabled before capabilities are approved")]
    NotApproved(String),
    /// Database query or timestamp decoding failed.
    #[error(transparent)]
    Db(#[from] DbError),
}

impl From<DbErr> for ExternalPluginStoreError {
    fn from(error: DbErr) -> Self {
        Self::Db(DbError::Query(error))
    }
}

/// Reads and writes installed external plugin records (`external_plugins`).
#[derive(Clone, Debug)]
pub struct ExternalPluginStore {
    conn: DatabaseConnection,
}

impl ExternalPluginStore {
    pub(crate) fn new(conn: DatabaseConnection) -> Self {
        Self { conn }
    }

    /// Lists all installed external plugins ordered by install time, then identifier.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`] or [`DbError::InstantOutOfRange`].
    pub async fn list(&self) -> Result<Vec<StoredExternalPlugin>, DbError> {
        external_plugin::Entity::find()
            .order_by_asc(external_plugin::Column::InstalledAt)
            .order_by_asc(external_plugin::Column::Id)
            .all(&self.conn)
            .await?
            .into_iter()
            .map(from_row)
            .collect()
    }

    /// Returns the installed external plugin matching `id`, if any.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`] or [`DbError::InstantOutOfRange`].
    pub async fn get(&self, id: &str) -> Result<Option<StoredExternalPlugin>, DbError> {
        external_plugin::Entity::find_by_id(id)
            .one(&self.conn)
            .await?
            .map(from_row)
            .transpose()
    }

    /// Inserts a newly installed external plugin in fail-closed state (`capabilities_approved =
    /// false`, `enabled = false`).
    ///
    /// # Errors
    ///
    /// [`ExternalPluginStoreError::AlreadyExists`] or [`ExternalPluginStoreError::Db`].
    pub async fn insert(
        &self,
        new: NewExternalPlugin,
        now: Timestamp,
    ) -> Result<StoredExternalPlugin, ExternalPluginStoreError> {
        let tx = begin_write(&self.conn).await?;
        if external_plugin::Entity::find_by_id(new.id.as_str())
            .one(&tx)
            .await?
            .is_some()
        {
            return Err(ExternalPluginStoreError::AlreadyExists(new.id));
        }
        let ts = millis(now);
        let inserted = external_plugin::ActiveModel {
            id: Set(new.id),
            name: Set(new.name),
            version: Set(new.version),
            description: Set(new.description),
            endpoint_url: Set(new.endpoint_url),
            mcp_endpoint_url: Set(new.mcp_endpoint_url),
            transport: Set(new.transport),
            manifest_json: Set(new.manifest_json),
            declared_capabilities_json: Set(new.declared_capabilities_json),
            approved_capabilities_json: Set("[]".to_owned()),
            capabilities_approved: Set(false),
            enabled: Set(false),
            config_json: Set("{}".to_owned()),
            installed_at: Set(ts),
            approved_at: Set(None),
            updated_at: Set(ts),
            last_probed_at: Set(Some(ts)),
        }
        .insert(&tx)
        .await?;
        tx.commit().await?;
        Ok(from_row(inserted)?)
    }

    /// Records explicit capability approval for `id`, optionally toggling `enabled`.
    ///
    /// # Errors
    ///
    /// [`ExternalPluginStoreError::NotFound`] or [`ExternalPluginStoreError::Db`].
    pub async fn approve(
        &self,
        id: &str,
        approved_capabilities_json: String,
        enable: Option<bool>,
        now: Timestamp,
    ) -> Result<StoredExternalPlugin, ExternalPluginStoreError> {
        let tx = begin_write(&self.conn).await?;
        let existing = external_plugin::Entity::find_by_id(id)
            .one(&tx)
            .await?
            .ok_or_else(|| ExternalPluginStoreError::NotFound(id.to_owned()))?;
        let ts = millis(now);
        let mut model = existing.into_active_model();
        model.approved_capabilities_json = Set(approved_capabilities_json);
        model.capabilities_approved = Set(true);
        model.approved_at = Set(Some(ts));
        if let Some(enabled) = enable {
            model.enabled = Set(enabled);
        }
        model.updated_at = Set(ts);
        let updated = model.update(&tx).await?;
        tx.commit().await?;
        Ok(from_row(updated)?)
    }

    /// Updates `enabled` and/or `config_json` for `id`, refusing to enable an unapproved plugin.
    ///
    /// # Errors
    ///
    /// [`ExternalPluginStoreError::NotFound`], [`ExternalPluginStoreError::NotApproved`], or
    /// [`ExternalPluginStoreError::Db`].
    pub async fn update(
        &self,
        id: &str,
        enabled: Option<bool>,
        config_json: Option<String>,
        now: Timestamp,
    ) -> Result<StoredExternalPlugin, ExternalPluginStoreError> {
        let tx = begin_write(&self.conn).await?;
        let existing = external_plugin::Entity::find_by_id(id)
            .one(&tx)
            .await?
            .ok_or_else(|| ExternalPluginStoreError::NotFound(id.to_owned()))?;
        if enabled == Some(true) && !existing.capabilities_approved {
            return Err(ExternalPluginStoreError::NotApproved(id.to_owned()));
        }
        let ts = millis(now);
        let mut model = existing.into_active_model();
        if let Some(enabled) = enabled {
            model.enabled = Set(enabled);
        }
        if let Some(config_json) = config_json {
            model.config_json = Set(config_json);
        }
        model.updated_at = Set(ts);
        let updated = model.update(&tx).await?;
        tx.commit().await?;
        Ok(from_row(updated)?)
    }

    /// Updates probed manifest metadata for `id` and revokes approval fail-closed when requested.
    ///
    /// # Errors
    ///
    /// [`ExternalPluginStoreError::NotFound`] or [`ExternalPluginStoreError::Db`].
    pub async fn update_probe(
        &self,
        id: &str,
        probe: ExternalPluginProbeUpdate,
        now: Timestamp,
    ) -> Result<StoredExternalPlugin, ExternalPluginStoreError> {
        let tx = begin_write(&self.conn).await?;
        let existing = external_plugin::Entity::find_by_id(id)
            .one(&tx)
            .await?
            .ok_or_else(|| ExternalPluginStoreError::NotFound(id.to_owned()))?;
        let ts = millis(now);
        let mut model = existing.into_active_model();
        model.name = Set(probe.name);
        model.version = Set(probe.version);
        model.description = Set(probe.description);
        model.mcp_endpoint_url = Set(probe.mcp_endpoint_url);
        model.manifest_json = Set(probe.manifest_json);
        model.declared_capabilities_json = Set(probe.declared_capabilities_json);
        model.last_probed_at = Set(Some(ts));
        model.updated_at = Set(ts);
        if probe.revoke_approval {
            model.capabilities_approved = Set(false);
            model.enabled = Set(false);
            model.approved_capabilities_json = Set("[]".to_owned());
            model.approved_at = Set(None);
        }
        let updated = model.update(&tx).await?;
        tx.commit().await?;
        Ok(from_row(updated)?)
    }

    /// Deletes the external plugin matching `id`, returning `true` when a row was removed.
    ///
    /// # Errors
    ///
    /// [`DbError::Query`].
    pub async fn delete(&self, id: &str) -> Result<bool, DbError> {
        let res = external_plugin::Entity::delete_by_id(id)
            .exec(&self.conn)
            .await?;
        Ok(res.rows_affected > 0)
    }
}

fn from_row(row: external_plugin::Model) -> Result<StoredExternalPlugin, DbError> {
    Ok(StoredExternalPlugin {
        id: row.id,
        name: row.name,
        version: row.version,
        description: row.description,
        endpoint_url: row.endpoint_url,
        mcp_endpoint_url: row.mcp_endpoint_url,
        transport: row.transport,
        manifest_json: row.manifest_json,
        declared_capabilities_json: row.declared_capabilities_json,
        approved_capabilities_json: row.approved_capabilities_json,
        capabilities_approved: row.capabilities_approved,
        enabled: row.enabled,
        config_json: row.config_json,
        installed_at: instant(row.installed_at)?,
        approved_at: row.approved_at.map(instant).transpose()?,
        updated_at: instant(row.updated_at)?,
        last_probed_at: row.last_probed_at.map(instant).transpose()?,
    })
}

#[cfg(test)]
mod tests {
    use jiff::SignedDuration;

    use super::*;
    use crate::{Database, DatabaseUrl};

    async fn test_db() -> (tempfile::TempDir, Database) {
        let dir = tempfile::tempdir().unwrap();
        let url = DatabaseUrl::from_path(&dir.path().join("opensecond.db")).unwrap();
        let db = Database::connect(&url).await.unwrap();
        (dir, db)
    }

    fn sample_new(id: &str) -> NewExternalPlugin {
        NewExternalPlugin {
            id: id.to_owned(),
            name: "Sample External".to_owned(),
            version: "0.1.0".to_owned(),
            description: "Sample loopback plugin".to_owned(),
            endpoint_url: "http://127.0.0.1:43120".to_owned(),
            mcp_endpoint_url: Some("http://127.0.0.1:43120/mcp".to_owned()),
            transport: "loopback_http".to_owned(),
            manifest_json: r#"{"id":"sample-ext"}"#.to_owned(),
            declared_capabilities_json: r#"["inject_turn_context","register_routes"]"#.to_owned(),
        }
    }

    #[tokio::test]
    async fn insert_is_fail_closed_and_requires_approval_before_enable() {
        let (_dir, db) = test_db().await;
        let store = db.external_plugins();
        let t0 = Timestamp::from_second(1_765_000_000).unwrap();

        let inserted = store.insert(sample_new("sample-ext"), t0).await.unwrap();
        assert!(!inserted.capabilities_approved);
        assert!(!inserted.enabled);
        assert_eq!(inserted.approved_capabilities_json, "[]");
        assert!(inserted.approved_at.is_none());

        let dup = store.insert(sample_new("sample-ext"), t0).await;
        assert!(matches!(
            dup,
            Err(ExternalPluginStoreError::AlreadyExists(_))
        ));

        let unapproved = store.update("sample-ext", Some(true), None, t0).await;
        assert!(matches!(
            unapproved,
            Err(ExternalPluginStoreError::NotApproved(_))
        ));

        let t1 = t0 + SignedDuration::from_secs(5);
        let approved = store
            .approve(
                "sample-ext",
                r#"["inject_turn_context","register_routes"]"#.to_owned(),
                None,
                t1,
            )
            .await
            .unwrap();
        assert!(approved.capabilities_approved);
        assert!(!approved.enabled);
        assert_eq!(approved.approved_at, Some(t1));

        let t2 = t1 + SignedDuration::from_secs(5);
        let enabled = store
            .update(
                "sample-ext",
                Some(true),
                Some(r#"{"limit":10}"#.to_owned()),
                t2,
            )
            .await
            .unwrap();
        assert!(enabled.enabled);
        assert_eq!(enabled.config_json, r#"{"limit":10}"#);
        assert_eq!(store.list().await.unwrap().len(), 1);

        let drifted = store
            .update_probe(
                "sample-ext",
                ExternalPluginProbeUpdate {
                    name: "Sample External".to_owned(),
                    version: "0.2.0".to_owned(),
                    description: "Added new capability".to_owned(),
                    mcp_endpoint_url: Some("http://127.0.0.1:43120/mcp".to_owned()),
                    manifest_json: r#"{"id":"sample-ext","version":"0.2.0"}"#.to_owned(),
                    declared_capabilities_json:
                        r#"["inject_turn_context","register_routes","register_tools"]"#.to_owned(),
                    revoke_approval: true,
                },
                t2 + SignedDuration::from_secs(5),
            )
            .await
            .unwrap();
        assert!(!drifted.capabilities_approved);
        assert!(!drifted.enabled);
        assert_eq!(drifted.approved_capabilities_json, "[]");
        assert!(drifted.approved_at.is_none());

        assert!(store.delete("sample-ext").await.unwrap());
        assert!(!store.delete("sample-ext").await.unwrap());
        assert!(store.get("sample-ext").await.unwrap().is_none());
    }
}
