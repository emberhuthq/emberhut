//! `/api/providers`: every provider instance on every device, with its health.
//!
//! A provider instance is one configured agent runtime on one device: a Claude login in its
//! folder, the ACP agent, an API key. Its `id` is stable and is how sessions and the apps name
//! it; `driver` says what kind of runtime it is. Each runner keeps its instances in its own
//! providers file and reports them with their health (the program's version and whether its
//! login works); the server gathers them across devices.
//!
//! `GET /api/providers` lists the drivers this server knows and every instance.
//! `PATCH /api/providers/{device}/{id}` changes an instance's label, accent or whether it may be
//! picked; the runner that holds it writes the change. Both need a signed-in device.
//!
//! A runner serves its own part as `GET /providers` and `PUT /providers/{id}` (the same
//! [`ProviderInstance`] rows and [`ProviderPatch`] body), and says which engines it has as
//! [`EngineInfo`] rows in its info and on `GET /api/runners`.

use serde::{Deserialize, Serialize};

use crate::open_enum::open_enum;
use crate::time::Timestamp;

open_enum! {
    /// A kind of agent runtime.
    pub enum ProviderDriver {
        /// Claude Code on a subscription login.
        Claude = "claude",
        /// An agent spoken to over the Agent Client Protocol.
        Acp = "acp",
        /// Claude Code paid per token (an API key, AWS Bedrock).
        Http = "http",
    }
}

open_enum! {
    /// Whether an instance's login works.
    pub enum ProviderAuth {
        /// It is signed in.
        Authenticated = "authenticated",
        /// It is not signed in.
        Unauthenticated = "unauthenticated",
        /// Not known yet, or the driver can't say.
        Unknown = "unknown",
    }
}

open_enum! {
    /// Where an instance's record is kept.
    pub enum ProviderSource {
        /// A runner's providers file.
        Runner = "runner",
        /// The server's own agent accounts.
        Server = "server",
    }
}

/// What a device last found out about an instance's runtime.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ProviderHealth {
    /// Whether its program is installed.
    #[serde(default)]
    #[cfg_attr(feature = "openapi", schema(required = true))]
    pub installed: bool,
    /// Its program's version, as the program says it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// Its login.
    pub auth: ProviderAuth,
    /// A word on the login: its plan, or why it isn't signed in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auth_detail: Option<String>,
    /// When it was looked at; left out when not yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked_at: Option<Timestamp>,
    /// What went wrong the last time, in words.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl Default for ProviderHealth {
    fn default() -> Self {
        Self {
            installed: false,
            version: None,
            auth: ProviderAuth::Unknown,
            auth_detail: None,
            checked_at: None,
            error: None,
        }
    }
}

/// One provider instance on one device. Never a key, a folder or a token.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ProviderInstance {
    /// Its id, stable: how sessions and the apps name it.
    pub id: String,
    /// Its driver.
    pub driver: ProviderDriver,
    /// The device it runs on: a runner's name, or `server`.
    pub device: String,
    /// Its name in words.
    pub label: String,
    /// Its badge letters, from its label.
    pub initials: String,
    /// Its colour, `#rrggbb`; left out for a neutral badge.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
    /// Whether it may be picked.
    pub enabled: bool,
    /// Its place in the failover order (lower first; left out: after every numbered one).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub order: Option<i64>,
    /// The work groups it takes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub groups: Vec<String>,
    /// Whether it takes only its groups' work.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub groups_only: bool,
    /// Its health.
    pub health: ProviderHealth,
    /// Where its record is kept.
    pub source: ProviderSource,
}

/// What a driver is, for the apps to render.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ProviderDescriptor {
    /// The driver.
    pub driver: ProviderDriver,
    /// Its name in words.
    pub label: String,
    /// Whether a device may hold more than one instance of it.
    pub multi_instance: bool,
    /// Model-id prefixes its agent runs without an instance listing them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub model_prefixes: Vec<String>,
}

/// `GET /api/providers`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ProvidersPage {
    /// The drivers this server knows, in the order the apps list them.
    pub descriptors: Vec<ProviderDescriptor>,
    /// Every instance: the server's own first, then each runner's by its name, each in its
    /// failover order.
    pub instances: Vec<ProviderInstance>,
    /// Devices that didn't answer, by name; their instances are missing from the list.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unreachable: Vec<String>,
}

/// `PATCH /api/providers/{device}/{id}` (and a runner's `PUT /providers/{id}`): each field
/// given replaces the instance's. Its id, driver and login never change.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct ProviderPatch {
    /// Whether it may be picked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub enabled: Option<bool>,
    /// Its name in words, 1 to 60 characters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(inner(length(chars, min = 1, max = 60))))]
    pub label: Option<String>,
    /// Its colour, `#rrggbb`; an empty string clears it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(inner(length(max = 7))))]
    pub accent: Option<String>,
}

/// A runner's `GET /providers`: its own instances, in failover order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RunnerProviders {
    /// Its instances.
    pub instances: Vec<ProviderInstance>,
}

/// One engine a runner has, as its info and `GET /api/runners` say.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct EngineInfo {
    /// Its driver.
    pub kind: ProviderDriver,
    /// Whether sessions can run on it now.
    pub available: bool,
    /// Whether its program is installed; left out when the runner can't say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub installed: Option<bool>,
    /// Its program's version; left out when not known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// Its command, as configured (ACP).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    /// The models it said it has, or is configured to run.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub models: Vec<String>,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn an_instance_reads_and_writes_camel_case() {
        let wire = json!({
            "id": "dev4", "driver": "claude", "device": "pc", "label": "Team Max 4",
            "initials": "TM", "accent": "#c2410c", "enabled": false, "order": 1,
            "groups": ["client"], "groupsOnly": true,
            "health": { "installed": true, "version": "2.1.341", "auth": "authenticated",
                        "authDetail": "max", "checkedAt": "2026-12-10T10:00:00Z" },
            "source": "runner"
        });
        let i: ProviderInstance = serde_json::from_value(wire.clone()).unwrap();
        assert_eq!(i.driver, ProviderDriver::Claude);
        assert!(i.groups_only && !i.enabled);
        assert_eq!(serde_json::to_value(&i).unwrap(), wire);
    }

    #[test]
    fn an_unknown_driver_is_kept() {
        let e: EngineInfo =
            serde_json::from_value(json!({ "kind": "codex", "available": false })).unwrap();
        assert_eq!(e.kind.as_str(), "codex");
        assert!(!e.kind.is_known());
    }

    #[test]
    fn a_patch_leaves_out_what_it_does_not_change() {
        let p = ProviderPatch {
            enabled: Some(true),
            ..ProviderPatch::default()
        };
        assert_eq!(
            serde_json::to_value(&p).unwrap(),
            json!({ "enabled": true })
        );
    }
}
