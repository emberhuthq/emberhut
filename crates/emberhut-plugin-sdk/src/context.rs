//! Capability-checked `PluginContext` injected into `EmberhutPlugin::init`.

use std::sync::Arc;

use crate::error::PluginError;
use crate::events::KernelEventPublisher;
use crate::manifest::{Capability, PluginManifest};
use crate::readers::{RoomReader, TaskReader, TurnReader};
use crate::storage::PluginStoreHandle;

/// Kernel capabilities and handles injected during [`crate::plugin::EmberhutPlugin::init`].
///
/// Every accessor checks [`PluginManifest::capabilities`] and returns
/// [`PluginError::CapabilityDenied`] when accessed without declaration.
#[derive(Clone, Debug)]
pub struct PluginContext {
    manifest: PluginManifest,
    task_reader: Option<Arc<dyn TaskReader>>,
    room_reader: Option<Arc<dyn RoomReader>>,
    turn_reader: Option<Arc<dyn TurnReader>>,
    plugin_store: Option<PluginStoreHandle>,
    event_publisher: Option<KernelEventPublisher>,
}

impl PluginContext {
    /// Starts building a capability-filtered context for `manifest`.
    #[must_use]
    pub fn builder(manifest: PluginManifest) -> PluginContextBuilder {
        PluginContextBuilder::new(manifest)
    }

    /// Owning plugin identifier.
    #[must_use]
    pub fn plugin_id(&self) -> &'static str {
        self.manifest.id
    }

    /// Plugin manifest.
    #[must_use]
    pub const fn manifest(&self) -> &PluginManifest {
        &self.manifest
    }

    /// Returns the read-only task reader when [`Capability::ReadTasks`] is declared.
    ///
    /// # Errors
    ///
    /// [`PluginError::CapabilityDenied`] or [`PluginError::Internal`].
    pub fn task_reader(&self) -> Result<&dyn TaskReader, PluginError> {
        if !self.manifest.has_capability(Capability::ReadTasks) {
            return Err(PluginError::CapabilityDenied {
                plugin_id: self.manifest.id.to_owned(),
                capability: Capability::ReadTasks,
            });
        }
        self.task_reader
            .as_deref()
            .ok_or_else(|| PluginError::Internal("task reader not configured by kernel".to_owned()))
    }

    /// Returns the read-only room reader when [`Capability::ReadRooms`] is declared.
    ///
    /// # Errors
    ///
    /// [`PluginError::CapabilityDenied`] or [`PluginError::Internal`].
    pub fn room_reader(&self) -> Result<&dyn RoomReader, PluginError> {
        if !self.manifest.has_capability(Capability::ReadRooms) {
            return Err(PluginError::CapabilityDenied {
                plugin_id: self.manifest.id.to_owned(),
                capability: Capability::ReadRooms,
            });
        }
        self.room_reader
            .as_deref()
            .ok_or_else(|| PluginError::Internal("room reader not configured by kernel".to_owned()))
    }

    /// Returns the read-only turn reader when [`Capability::ReadTurns`] is declared.
    ///
    /// # Errors
    ///
    /// [`PluginError::CapabilityDenied`] or [`PluginError::Internal`].
    pub fn turn_reader(&self) -> Result<&dyn TurnReader, PluginError> {
        if !self.manifest.has_capability(Capability::ReadTurns) {
            return Err(PluginError::CapabilityDenied {
                plugin_id: self.manifest.id.to_owned(),
                capability: Capability::ReadTurns,
            });
        }
        self.turn_reader
            .as_deref()
            .ok_or_else(|| PluginError::Internal("turn reader not configured by kernel".to_owned()))
    }

    /// Returns the namespaced plugin storage handle when [`Capability::PluginStorage`] is
    /// declared.
    ///
    /// # Errors
    ///
    /// [`PluginError::CapabilityDenied`] or [`PluginError::Internal`].
    pub fn plugin_store(&self) -> Result<&PluginStoreHandle, PluginError> {
        if !self.manifest.has_capability(Capability::PluginStorage) {
            return Err(PluginError::CapabilityDenied {
                plugin_id: self.manifest.id.to_owned(),
                capability: Capability::PluginStorage,
            });
        }
        self.plugin_store.as_ref().ok_or_else(|| {
            PluginError::Internal("plugin store not configured by kernel".to_owned())
        })
    }

    /// Returns the namespaced event publisher when [`Capability::EmitEvents`] is declared.
    ///
    /// # Errors
    ///
    /// [`PluginError::CapabilityDenied`] or [`PluginError::Internal`].
    pub fn event_publisher(&self) -> Result<&KernelEventPublisher, PluginError> {
        if !self.manifest.has_capability(Capability::EmitEvents) {
            return Err(PluginError::CapabilityDenied {
                plugin_id: self.manifest.id.to_owned(),
                capability: Capability::EmitEvents,
            });
        }
        self.event_publisher.as_ref().ok_or_else(|| {
            PluginError::Internal("event publisher not configured by kernel".to_owned())
        })
    }
}

/// Kernel builder for [`PluginContext`] that automatically drops capabilities omitted from the
/// plugin's manifest.
#[derive(Debug)]
pub struct PluginContextBuilder {
    manifest: PluginManifest,
    task_reader: Option<Arc<dyn TaskReader>>,
    room_reader: Option<Arc<dyn RoomReader>>,
    turn_reader: Option<Arc<dyn TurnReader>>,
    plugin_store: Option<PluginStoreHandle>,
    event_publisher: Option<KernelEventPublisher>,
}

impl PluginContextBuilder {
    /// Creates a new builder for `manifest`.
    #[must_use]
    pub fn new(manifest: PluginManifest) -> Self {
        Self {
            manifest,
            task_reader: None,
            room_reader: None,
            turn_reader: None,
            plugin_store: None,
            event_publisher: None,
        }
    }

    /// Supplies the task reader only if [`Capability::ReadTasks`] is declared.
    #[must_use]
    pub fn with_task_reader(mut self, reader: Arc<dyn TaskReader>) -> Self {
        if self.manifest.has_capability(Capability::ReadTasks) {
            self.task_reader = Some(reader);
        }
        self
    }

    /// Supplies the room reader only if [`Capability::ReadRooms`] is declared.
    #[must_use]
    pub fn with_room_reader(mut self, reader: Arc<dyn RoomReader>) -> Self {
        if self.manifest.has_capability(Capability::ReadRooms) {
            self.room_reader = Some(reader);
        }
        self
    }

    /// Supplies the turn reader only if [`Capability::ReadTurns`] is declared.
    #[must_use]
    pub fn with_turn_reader(mut self, reader: Arc<dyn TurnReader>) -> Self {
        if self.manifest.has_capability(Capability::ReadTurns) {
            self.turn_reader = Some(reader);
        }
        self
    }

    /// Supplies the plugin store handle only if [`Capability::PluginStorage`] is declared.
    #[must_use]
    pub fn with_plugin_store(mut self, store: PluginStoreHandle) -> Self {
        if self.manifest.has_capability(Capability::PluginStorage) {
            self.plugin_store = Some(store);
        }
        self
    }

    /// Supplies the event publisher only if [`Capability::EmitEvents`] is declared.
    #[must_use]
    pub fn with_event_publisher(mut self, publisher: KernelEventPublisher) -> Self {
        if self.manifest.has_capability(Capability::EmitEvents) {
            self.event_publisher = Some(publisher);
        }
        self
    }

    /// Builds the capability-filtered [`PluginContext`].
    #[must_use]
    pub fn build(self) -> PluginContext {
        PluginContext {
            manifest: self.manifest,
            task_reader: self.task_reader,
            room_reader: self.room_reader,
            turn_reader: self.turn_reader,
            plugin_store: self.plugin_store,
            event_publisher: self.event_publisher,
        }
    }
}
