//! Namespaced plugin events published onto `KernelEventBus` and bridged to `LiveHub` SSE.

use std::fmt;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::PluginError;

/// Event emitted by a plugin onto `KernelEventBus` and optionally forwarded to SSE clients.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginEvent {
    /// Owning plugin identifier (stamped by the kernel publisher).
    pub plugin_id: String,
    /// Plugin-scoped topic name (e.g., `"stack_updated"`).
    pub topic: String,
    /// Arbitrary JSON payload for subscribers and UI slots.
    pub payload: Value,
}

/// Kernel backend trait backing [`KernelEventPublisher`].
pub trait EventPublisher: Send + Sync + fmt::Debug {
    /// Publishes an event authored by the bound plugin.
    ///
    /// # Errors
    ///
    /// [`PluginError`] when publishing is rejected or fails.
    fn publish(&self, event: PluginEvent) -> Result<(), PluginError>;
}

/// Plugin-bound event publisher injected through [`crate::context::PluginContext`].
#[derive(Clone, Debug)]
pub struct KernelEventPublisher {
    plugin_id: String,
    backend: Arc<dyn EventPublisher>,
}

impl KernelEventPublisher {
    /// Creates a publisher bound to `plugin_id`.
    #[must_use]
    pub fn new(plugin_id: impl Into<String>, backend: Arc<dyn EventPublisher>) -> Self {
        Self {
            plugin_id: plugin_id.into(),
            backend,
        }
    }

    /// Owning plugin identifier.
    #[must_use]
    pub fn plugin_id(&self) -> &str {
        &self.plugin_id
    }

    /// Publishes a namespaced event stamped with this plugin's identifier.
    ///
    /// # Errors
    ///
    /// [`PluginError`] when topic is empty or publishing fails.
    pub fn publish(&self, topic: impl Into<String>, payload: Value) -> Result<(), PluginError> {
        let topic = topic.into();
        if topic.trim().is_empty() {
            return Err(PluginError::Internal(
                "plugin event topic cannot be empty".to_owned(),
            ));
        }
        self.backend.publish(PluginEvent {
            plugin_id: self.plugin_id.clone(),
            topic,
            payload,
        })
    }
}
