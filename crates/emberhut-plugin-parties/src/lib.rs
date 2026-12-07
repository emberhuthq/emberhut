//! Built-in Parties microkernel plugin (`ADR 0042` Phase 2c) owning multi-persona party
//! orchestration helpers, saved persona presets, party lifecycle telemetry, turn-context notice
//! of active running parties, dynamic MCP tools, and `/api/plugins/parties/*` endpoints.

pub mod dto;
mod hooks;
pub mod orchestration;
mod routes;
mod service;
mod store;
mod tools;

use std::any::Any;
use std::borrow::Cow;
use std::sync::Arc;

use emberhut_api::party::PartyDefaults;
use emberhut_core::PartyId;
use emberhut_core::party::Party;
use emberhut_plugin_sdk::{
    AfterTurnHook, BeforeTurnContextHook, Capability, EmberhutPlugin, HookKind, HookRegistrar,
    MigrationMeta, PluginContext, PluginError, PluginHealth, PluginManifest, PluginMigration,
    PluginRouter, PluginSlotKind, PluginToolRegistrar, UiSlotDecl,
};
use futures_util::future::BoxFuture;

use crate::hooks::PartiesHooks;
use crate::service::PartiesPluginService;

/// Canonical plugin identifier for Parties (`plugin_parties_*` tables, `/api/plugins/parties/*` routes).
pub const PARTIES_PLUGIN_ID: &str = "parties";

const PARTIES_CAPABILITIES: &[Capability] = &[
    Capability::ReadParties,
    Capability::InjectTurnContext,
    Capability::ObserveTurns,
    Capability::RegisterTools,
    Capability::RegisterRoutes,
    Capability::EmitEvents,
    Capability::PluginStorage,
];

const PARTIES_HOOKS: &[HookKind] = &[HookKind::BeforeTurnContext, HookKind::AfterTurn];

const PARTIES_MIGRATIONS: &[MigrationMeta] = &[MigrationMeta {
    version: 1,
    name: Cow::Borrowed("parties_tables"),
}];

const PARTIES_UI_SLOTS: &[UiSlotDecl] = &[
    UiSlotDecl {
        slot: PluginSlotKind::SettingsPanel,
        slot_id: Cow::Borrowed("parties-settings"),
        title: Cow::Borrowed("Parties"),
        description: Some(Cow::Borrowed(
            "Multi-persona turn defaults, active party telemetry, and saved persona presets.",
        )),
        route: Some(Cow::Borrowed("/api/plugins/parties/summary")),
        priority: 60,
    },
    UiSlotDecl {
        slot: PluginSlotKind::SidebarSection,
        slot_id: Cow::Borrowed("parties-sidebar"),
        title: Cow::Borrowed("Parties"),
        description: Some(Cow::Borrowed(
            "Running multi-persona debates and quick launch.",
        )),
        route: Some(Cow::Borrowed("/api/plugins/parties/summary")),
        priority: 45,
    },
];

const PARTIES_SETTINGS_SCHEMA: &str = r#"{"type":"object","properties":{"turnContextEnabled":{"type":"boolean","default":true},"defaultMaxTurns":{"type":"integer","minimum":1,"maximum":100,"default":12},"defaultMaxTokens":{"type":"integer","minimum":5000,"maximum":2000000,"default":150000},"defaultModel":{"type":"string","default":"claude-opus-5-5"}}}"#;

/// Static microkernel manifest declared by [`PartiesPlugin`].
pub const PARTIES_MANIFEST: PluginManifest = PluginManifest {
    id: Cow::Borrowed(PARTIES_PLUGIN_ID),
    name: Cow::Borrowed("Parties"),
    version: Cow::Borrowed(env!("CARGO_PKG_VERSION")),
    description: Cow::Borrowed(
        "Multi-persona collaborative AI rooms with live turn controls, custom persona \
                  presets, and active-party awareness.",
    ),
    capabilities: Cow::Borrowed(PARTIES_CAPABILITIES),
    hooks: Cow::Borrowed(PARTIES_HOOKS),
    migrations: Cow::Borrowed(PARTIES_MIGRATIONS),
    ui_slots: Cow::Borrowed(PARTIES_UI_SLOTS),
    settings_schema: Some(Cow::Borrowed(PARTIES_SETTINGS_SCHEMA)),
    default_enabled: true,
};

const MIGRATION_0001: &str = include_str!("../migrations/0001_parties_tables.sql");

/// Built-in Emberhut microkernel plugin owning Parties orchestration, presets, and telemetry.
#[derive(Clone, Debug, Default)]
pub struct PartiesPlugin {
    service: PartiesPluginService,
}

impl PartiesPlugin {
    /// Creates a new uninitialized [`PartiesPlugin`] ready for [`EmberhutPlugin`] boot.
    #[must_use]
    pub fn new() -> Self {
        Self {
            service: PartiesPluginService::new(),
        }
    }

    /// Returns `true` after [`EmberhutPlugin::init`] has succeeded.
    #[must_use]
    pub fn is_initialized(&self) -> bool {
        self.service.is_initialized()
    }

    /// Returns configured default party caps and persona model for `GET /api/parties`.
    #[must_use]
    pub fn defaults_override(&self) -> PartyDefaults {
        self.service.defaults_override()
    }

    /// Updates the in-memory `before_turn_context` active-party cache after a state change.
    pub fn notify_party_snapshot(&self, party: &Party) {
        self.service.notify_party_snapshot(party);
    }

    /// Removes `id` from the in-memory active-party cache when deleted.
    pub fn notify_party_deleted(&self, id: PartyId) {
        self.service.notify_party_deleted(id);
    }

    /// Persists a lifecycle event in `plugin_parties_activity` and emits a live plugin event.
    pub async fn record_lifecycle_event(
        &self,
        party_id: i64,
        kind: &str,
        title: &str,
        detail: &str,
    ) {
        self.service
            .record_lifecycle_event(party_id, kind, title, detail)
            .await;
    }
}

impl EmberhutPlugin for PartiesPlugin {
    fn manifest(&self) -> &PluginManifest {
        &PARTIES_MANIFEST
    }

    fn migrations(&self) -> Vec<PluginMigration> {
        vec![PluginMigration::named(1, "parties_tables", MIGRATION_0001)]
    }

    fn init<'a>(&'a self, ctx: &'a PluginContext) -> BoxFuture<'a, Result<(), PluginError>> {
        Box::pin(async move { self.service.init(ctx).await })
    }

    fn register_tools(&self, registry: &mut PluginToolRegistrar<'_>) -> Result<(), PluginError> {
        tools::register(registry, &self.service)
    }

    fn register_routes(&self, router: PluginRouter) -> PluginRouter {
        router.merge(routes::router(self.service.clone()))
    }

    fn register_hooks(&self, hooks: &mut HookRegistrar<'_>) -> Result<(), PluginError> {
        let handler = Arc::new(PartiesHooks::new(self.service.clone()));
        hooks.on_before_turn_context(Arc::clone(&handler) as Arc<dyn BeforeTurnContextHook>)?;
        hooks.on_after_turn(handler as Arc<dyn AfterTurnHook>)?;
        Ok(())
    }

    fn health(&self) -> BoxFuture<'_, PluginHealth> {
        Box::pin(async move { self.service.health() })
    }

    fn as_any(&self) -> Option<&dyn Any> {
        Some(self)
    }
}

#[cfg(test)]
mod tests {
    use emberhut_core::party::PartyStatus;
    use emberhut_core::{ManualClock, MessageId, RoomId};
    use emberhut_plugin_sdk::{PluginHealthStatus, TurnContextInput, is_valid_plugin_id};
    use jiff::Timestamp;

    use super::*;

    #[test]
    fn manifest_declares_expected_id_capabilities_hooks_and_slots() {
        let plugin = PartiesPlugin::new();
        let manifest = plugin.manifest();
        assert!(is_valid_plugin_id(&manifest.id));
        assert_eq!(manifest.id, "parties");
        assert!(manifest.default_enabled);
        assert!(manifest.has_capability(Capability::ReadParties));
        assert!(manifest.has_capability(Capability::InjectTurnContext));
        assert!(manifest.has_capability(Capability::ObserveTurns));
        assert!(manifest.has_capability(Capability::PluginStorage));
        assert!(manifest.has_hook(HookKind::BeforeTurnContext));
        assert!(manifest.has_hook(HookKind::AfterTurn));
        assert_eq!(manifest.ui_slots.len(), 2);
        assert_eq!(plugin.migrations().len(), 1);
    }

    #[tokio::test]
    async fn uninitialized_health_and_hot_cache_turn_context_work() {
        let plugin = PartiesPlugin::new();
        assert_eq!(plugin.health().await.status, PluginHealthStatus::Degraded);

        let now = ManualClock::new(Timestamp::from_second(1_796_000_000).unwrap());
        let ts = emberhut_core::Clock::now(&now);
        let running = Party {
            id: PartyId::new(7),
            title: "Ban cars".to_owned(),
            topic: "Should cities ban cars?".to_owned(),
            status: PartyStatus::Running,
            why: None,
            personas: Vec::new(),
            turns: 2,
            max_turns: 12,
            tokens: 400,
            max_tokens: 150_000,
            cost: 0.01,
            created: ts,
            updated: ts,
        };
        plugin.notify_party_snapshot(&running);

        let input = TurnContextInput {
            room: RoomId::MAIN,
            message_id: MessageId::new(1),
            prompt_preview: "hello".to_owned(),
            active_task_id: None,
            remaining_token_budget: 256,
        };
        let frames = plugin.service.before_turn_context_sync(&input);
        assert_eq!(frames.len(), 1);
        assert!(frames[0].content.contains("Ban cars"));

        plugin.notify_party_deleted(PartyId::new(7));
        assert_eq!(
            plugin.service.before_turn_context_sync(&input),
            Vec::<emberhut_plugin_sdk::ContextFrame>::new()
        );
    }
}
