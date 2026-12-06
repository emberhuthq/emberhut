//! Microkernel plugin discovery (`GET /api/plugins`) and live `plugin_event` SSE frames.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::open_enum::open_enum;
use crate::time::Timestamp;

/// Named SSE event emitted on `GET /api/live` when a plugin publishes an event onto
/// `KernelEventBus`.
pub const PLUGIN_EVENT: &str = "plugin_event";

open_enum! {
    /// Operational health state reported for a microkernel plugin.
    pub enum PluginHealthStatus {
        /// Plugin is healthy.
        Healthy = "healthy",
        /// Plugin had recent recoverable failures or timeouts.
        Degraded = "degraded",
        /// Repeated failures tripped the hook circuit breaker.
        CircuitOpen = "circuit_open",
        /// Plugin is disabled.
        Disabled = "disabled",
        /// Plugin failed startup or fatal checks.
        Failed = "failed",
    }
}

open_enum! {
    /// Declarative UI anchor slot supported by client shells.
    pub enum PluginSlotKind {
        /// Collapsible right rail inside the chat workspace.
        ChatRightRail = "chat.rightRail",
        /// Collapsible section inside the workspace sidebar.
        SidebarSection = "sidebar.section",
        /// Inline status/metric pill on task rows and headers.
        TaskBadge = "task.badge",
        /// Entries injected into the command palette (`SpotlightDialog`).
        CommandPalette = "command.palette",
        /// Card or settings pane in Settings -> Connections.
        SettingsPanel = "settings.panel",
    }
}

/// Health snapshot reported for a registered plugin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct PluginHealthInfo {
    /// Operational health status.
    pub status: PluginHealthStatus,
    /// Optional human-readable diagnostic summary.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// Consecutive kernel hook/runtime failures.
    #[serde(default)]
    pub consecutive_failures: u32,
    /// Cumulative failures since server start.
    #[serde(default)]
    pub total_failures: u64,
    /// Most recent error or panic summary, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    /// Timestamp when health was last updated or probed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked_at: Option<Timestamp>,
}

/// UI slot contribution exposed by a plugin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct PluginUiSlot {
    /// Host anchor where the slot mounts.
    pub slot: PluginSlotKind,
    /// Plugin-unique slot identifier.
    pub slot_id: String,
    /// Human-readable slot title.
    pub title: String,
    /// Optional subtitle or tooltip description.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Optional deep-link or plugin-relative route.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub route: Option<String>,
    /// Ordering hint (higher renders earlier).
    #[serde(default)]
    pub priority: i16,
}

/// Versioned storage migration metadata declared by a plugin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct PluginMigrationInfo {
    /// Strictly positive migration version.
    pub version: u32,
    /// Short migration name.
    pub name: String,
}

/// Discovery record for one registered microkernel plugin returned by `GET /api/plugins`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct PluginDescriptor {
    /// Unique plugin identifier (`[a-z0-9_-]+`).
    pub id: String,
    /// Display title.
    pub name: String,
    /// Semantic version string.
    pub version: String,
    /// Concise summary.
    pub description: String,
    /// Whether the plugin is currently active.
    pub enabled: bool,
    /// Whether the plugin defaults to enabled without explicit settings override.
    pub default_enabled: bool,
    /// Declared kernel capabilities (`read_tasks`, `plugin_storage`, ...).
    #[serde(default)]
    pub capabilities: Vec<String>,
    /// Declared lifecycle hooks (`before_turn_context`, ...).
    #[serde(default)]
    pub hooks: Vec<String>,
    /// Declared storage migrations.
    #[serde(default)]
    pub migrations: Vec<PluginMigrationInfo>,
    /// Declared UI slot contributions.
    #[serde(default)]
    pub ui_slots: Vec<PluginUiSlot>,
    /// Mounted HTTP route prefix (`/api/plugins/<id>`) when the plugin registered routes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub route_prefix: Option<String>,
    /// Optional JSON Schema string describing plugin settings.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settings_schema: Option<String>,
    /// Merged operational health snapshot.
    pub health: PluginHealthInfo,
}

/// Response body of `GET /api/plugins`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct PluginsPage {
    /// Registered microkernel plugins, in registration order.
    #[serde(default)]
    pub plugins: Vec<PluginDescriptor>,
}

/// Live SSE frame emitted on `GET /api/live` under `event: plugin_event`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct PluginLiveEvent {
    /// Originating plugin identifier.
    pub plugin_id: String,
    /// Namespaced topic string.
    pub topic: String,
    /// Arbitrary JSON payload emitted by the plugin.
    #[cfg_attr(feature = "openapi", schema(value_type = Value))]
    pub payload: Value,
    /// Timestamp when the event was published onto `KernelEventBus`.
    pub emitted_at: Timestamp,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plugins_page_and_event_round_trip_with_camel_case_wire_names() {
        let page = PluginsPage {
            plugins: vec![PluginDescriptor {
                id: "demo".to_owned(),
                name: "Demo".to_owned(),
                version: "0.1.0".to_owned(),
                description: "Demo plugin".to_owned(),
                enabled: true,
                default_enabled: true,
                capabilities: vec!["plugin_storage".to_owned()],
                hooks: vec!["before_turn_context".to_owned()],
                migrations: vec![PluginMigrationInfo {
                    version: 1,
                    name: "init".to_owned(),
                }],
                ui_slots: vec![PluginUiSlot {
                    slot: PluginSlotKind::ChatRightRail,
                    slot_id: "demo-rail".to_owned(),
                    title: "Demo Rail".to_owned(),
                    description: Some("Rail view".to_owned()),
                    route: Some("/api/plugins/demo/state".to_owned()),
                    priority: 50,
                }],
                route_prefix: Some("/api/plugins/demo".to_owned()),
                settings_schema: None,
                health: PluginHealthInfo {
                    status: PluginHealthStatus::Healthy,
                    message: None,
                    consecutive_failures: 0,
                    total_failures: 0,
                    last_error: None,
                    checked_at: None,
                },
            }],
        };

        let json = serde_json::to_string(&page).unwrap();
        assert!(json.contains("defaultEnabled"), "{json}");
        assert!(json.contains("uiSlots"), "{json}");
        assert!(json.contains("chat.rightRail"), "{json}");
        assert!(json.contains("routePrefix"), "{json}");
        assert!(json.contains("consecutiveFailures"), "{json}");
        assert_eq!(serde_json::from_str::<PluginsPage>(&json).unwrap(), page);

        let evt = PluginLiveEvent {
            plugin_id: "demo".to_owned(),
            topic: "stack_updated".to_owned(),
            payload: serde_json::json!({ "depth": 2 }),
            emitted_at: Timestamp::from("2026-12-06T12:00:00Z".to_owned()),
        };
        let evt_json = serde_json::to_string(&evt).unwrap();
        assert!(evt_json.contains("pluginId"), "{evt_json}");
        assert!(evt_json.contains("emittedAt"), "{evt_json}");
        assert_eq!(
            serde_json::from_str::<PluginLiveEvent>(&evt_json).unwrap(),
            evt
        );
    }
}
