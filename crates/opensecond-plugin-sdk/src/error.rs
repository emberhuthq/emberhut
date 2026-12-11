//! Errors returned by plugin registration, capability checks, storage operations, and lifecycle hooks.

use crate::manifest::{Capability, HookKind};

/// Errors produced across the OpenSecond microkernel plugin boundary.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum PluginError {
    /// Plugin identifier does not satisfy `[a-z0-9][a-z0-9_-]*` rules.
    #[error("invalid plugin id '{0}'")]
    InvalidId(String),
    /// Two plugins registered the same id or normalized table prefix.
    #[error("duplicate plugin id '{0}'")]
    DuplicatePlugin(String),
    /// Plugin attempted to access a capability or API not declared in its manifest.
    #[error("plugin '{plugin_id}' lacks declared capability '{}'", capability.as_str())]
    CapabilityDenied {
        /// Plugin identifier.
        plugin_id: String,
        /// Undeclared capability that was requested.
        capability: Capability,
    },
    /// Plugin registered a hook handler without declaring the hook in `PluginManifest::hooks`.
    #[error("plugin '{plugin_id}' did not declare hook '{}'", hook.as_str())]
    HookNotDeclared {
        /// Plugin identifier.
        plugin_id: String,
        /// Undeclared hook kind.
        hook: HookKind,
    },
    /// A tool name collided with an existing core or plugin tool.
    #[error("duplicate tool name '{0}'")]
    DuplicateTool(String),
    /// Plugin storage query, parameter binding, or namespace isolation failed.
    #[error("plugin storage error: {0}")]
    Storage(String),
    /// Plugin SQL migration failed validation or execution.
    #[error("plugin migration error: {0}")]
    Migration(String),
    /// Plugin initialization failed.
    #[error("plugin initialization failed: {0}")]
    Init(String),
    /// Lifecycle hook execution failed.
    #[error("plugin hook failed: {0}")]
    HookFailed(String),
    /// Tool arguments failed deserialization or `garde` validation.
    #[error("invalid tool arguments: {0}")]
    ToolInvalid(String),
    /// Tool intentionally refused the invocation with a caller-facing reason.
    #[error("{0}")]
    ToolRefused(String),
    /// Tool execution encountered an unexpected internal error.
    #[error("plugin tool failed: {0}")]
    ToolFailed(String),
    /// Internal kernel error while driving a plugin.
    #[error("plugin kernel error: {0}")]
    Internal(String),
}
