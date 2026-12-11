//! `/api/agent/permissions`: the tool permission mode the server's Claude CLI sessions and
//! task workers run under (`full`, `web_and_tools`, `strict`).
//!
//! Rooms and task workers default to `full` (`--permission-mode bypassPermissions`), allowing
//! built-in tools (`WebSearch`, `WebFetch`, `Bash`, file read/edit) alongside the server's `MCP`
//! tools. Operators may still override the effective mode via `--agent-permission-mode` or
//! `OPENSECOND_AGENT_PERMISSION_MODE`, in which case [`AgentPermissions::override_mode`] reports
//! the active override.

use serde::{Deserialize, Serialize};

use crate::open_enum::open_enum;
use crate::time::Timestamp;

open_enum! {
    /// A persisted permission preset for the server's Claude CLI sessions and task workers.
    pub enum AgentPermissionMode {
        /// Full access (`--permission-mode bypassPermissions`): allows built-in `WebSearch`,
        /// `WebFetch`, `Bash`, file read/edit, and the server's `MCP` tools.
        Full = "full",
        /// Web and OpenSecond tools (`--permission-mode dontAsk` with `WebSearch`, `WebFetch`, and
        /// `mcp__opensecond__*` allowed): blocks shell commands and local file edits.
        WebAndTools = "web_and_tools",
        /// Strict OpenSecond-only (`--permission-mode dontAsk` with only `mcp__opensecond__*`
        /// allowed): blocks web search/fetch, shell commands, and local file edits.
        Strict = "strict",
    }
}

#[expect(
    clippy::derivable_impls,
    reason = "open_enum! declares the variants without Default"
)]
impl Default for AgentPermissionMode {
    fn default() -> Self {
        Self::Full
    }
}

/// `GET /api/agent/permissions` and `PUT /api/agent/permissions` response: the saved mode and
/// the effective CLI flags currently applied.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct AgentPermissions {
    /// The persisted mode (`full`, `web_and_tools`, or `strict`).
    #[serde(default)]
    pub mode: AgentPermissionMode,
    /// The effective `--permission-mode` value passed to the Claude CLI (`bypassPermissions` or
    /// `dontAsk`, or the operator's raw override).
    pub cli_permission_mode: String,
    /// Extra built-in tools added to `--allowedTools` alongside `mcp__opensecond__*` (`WebSearch`,
    /// `WebFetch`).
    #[serde(default)]
    pub allowed_tools: Vec<String>,
    /// Active server CLI/env override (`--agent-permission-mode` /
    /// `OPENSECOND_AGENT_PERMISSION_MODE`) when set; omitted when none is active.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub override_mode: Option<String>,
    /// When the saved setting was last updated; `null` when never saved (using the default).
    #[serde(default)]
    pub updated_at: Option<Timestamp>,
}

impl Default for AgentPermissions {
    fn default() -> Self {
        Self {
            mode: AgentPermissionMode::Full,
            cli_permission_mode: "bypassPermissions".to_owned(),
            allowed_tools: Vec::new(),
            override_mode: None,
            updated_at: None,
        }
    }
}

/// `PUT /api/agent/permissions`: update the persisted agent permission mode.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct AgentPermissionsRequest {
    /// Target mode (`full`, `web_and_tools`, or `strict`).
    #[cfg_attr(feature = "validate", garde(skip))]
    pub mode: AgentPermissionMode,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn defaults_and_known_variants() {
        assert_eq!(AgentPermissionMode::default(), AgentPermissionMode::Full);
        assert_eq!(
            AgentPermissionMode::KNOWN,
            ["full", "web_and_tools", "strict"]
        );
        let perms = AgentPermissions::default();
        assert_eq!(perms.mode, AgentPermissionMode::Full);
        assert_eq!(perms.cli_permission_mode, "bypassPermissions");
        assert_eq!(perms.allowed_tools, Vec::<String>::new());
        assert_eq!(perms.override_mode, None);
        assert_eq!(perms.updated_at, None);
    }

    #[test]
    fn open_enum_keeps_unknown_and_round_trips() {
        let unknown: AgentPermissionMode = serde_json::from_value(json!("custom_future")).unwrap();
        assert!(!unknown.is_known());
        assert_eq!(
            serde_json::to_value(&unknown).unwrap(),
            json!("custom_future")
        );
        let req = AgentPermissionsRequest {
            mode: AgentPermissionMode::WebAndTools,
        };
        assert_eq!(
            serde_json::to_value(&req).unwrap(),
            json!({ "mode": "web_and_tools" })
        );
    }
}
