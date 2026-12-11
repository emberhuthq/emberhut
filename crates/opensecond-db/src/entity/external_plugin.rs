//! `external_plugins`: installed out-of-process plugins, capability approvals, and config.
#![expect(
    clippy::unused_async_trait_impl,
    reason = "SeaORM's model macro writes loaders that await nothing for a table without relations"
)]

use sea_orm::entity::prelude::*;

/// An installed external plugin row.
#[sea_orm::model]
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "external_plugins")]
pub(crate) struct Model {
    /// Plugin identifier (`[a-z0-9][a-z0-9_-]*`).
    #[sea_orm(primary_key, auto_increment = false)]
    pub(crate) id: String,
    /// Display name from the probed manifest.
    pub(crate) name: String,
    /// Semantic version string.
    pub(crate) version: String,
    /// Description from the probed manifest.
    pub(crate) description: String,
    /// Validated loopback base URL.
    pub(crate) endpoint_url: String,
    /// Optional validated loopback MCP endpoint URL.
    pub(crate) mcp_endpoint_url: Option<String>,
    /// Transport identifier (e.g., `"loopback_http"`).
    pub(crate) transport: String,
    /// Serialized manifest snapshot JSON.
    pub(crate) manifest_json: String,
    /// JSON array of capabilities declared by the manifest.
    pub(crate) declared_capabilities_json: String,
    /// JSON array of capabilities explicitly approved by the owner.
    pub(crate) approved_capabilities_json: String,
    /// Whether the owner has explicitly approved the capabilities.
    pub(crate) capabilities_approved: bool,
    /// Whether the external plugin is active.
    pub(crate) enabled: bool,
    /// JSON object storing plugin configuration.
    pub(crate) config_json: String,
    /// Epoch milliseconds when the plugin was installed.
    pub(crate) installed_at: i64,
    /// Epoch milliseconds when capabilities were approved.
    pub(crate) approved_at: Option<i64>,
    /// Epoch milliseconds when the record was last modified.
    pub(crate) updated_at: i64,
    /// Epoch milliseconds when the endpoint was last probed.
    pub(crate) last_probed_at: Option<i64>,
}

impl ActiveModelBehavior for ActiveModel {}
