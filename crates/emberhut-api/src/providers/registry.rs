//! Safe ACP Registry search, Trust Sheet provenance, Proof-gated install/update wire types, and
//! pinned metadata on installed [`super::ProviderInstance`]s.

use serde::{Deserialize, Serialize};

use crate::approvals::Approval;
use crate::ids::ApprovalId;
use crate::open_enum::open_enum;
use crate::time::Timestamp;

use super::ProviderInstance;

open_enum! {
    /// How a registry agent is packaged and installed on the runner.
    pub enum RegistryDistribution {
        /// Prebuilt binary archive or raw executable.
        Binary = "binary",
        /// Pinned npm package installed via `npm install --global --ignore-scripts`.
        Npx = "npx",
        /// Pinned Python package installed via `uv tool install`.
        Uvx = "uvx",
    }
}

open_enum! {
    /// Integrity guarantee of a registry agent distribution.
    pub enum RegistryIntegrity {
        /// Binary archive provides a SHA-256 checksum verified before extraction.
        Sha256 = "sha256",
        /// Binary archive has no SHA-256 checksum (requires explicit opt-in).
        Unverified = "unverified",
        /// Package-manager distribution (`npx`/`uvx`; requires explicit opt-in).
        Package = "package",
    }
}

open_enum! {
    /// OS filesystem/process sandbox wrapper used when launching a registry-installed agent.
    pub enum SandboxMode {
        /// Do not wrap the process in an OS sandbox.
        Off = "off",
        /// Wrap with `bwrap` (Linux) or `sandbox-exec` (macOS) when available.
        Auto = "auto",
        /// Require Linux bubblewrap (`bwrap`).
        Bwrap = "bwrap",
        /// Require macOS Seatbelt (`sandbox-exec`).
        SandboxExec = "sandbox-exec",
    }
}

#[expect(
    clippy::derivable_impls,
    reason = "SandboxMode is defined via open_enum! without derive(Default)"
)]
impl Default for SandboxMode {
    fn default() -> Self {
        Self::Auto
    }
}

open_enum! {
    /// Outcome of `POST /api/providers/{device}/registry` or `/update`.
    pub enum RegistryInstallStatus {
        /// A Proof `install_agent` approval request was created and awaits the owner's decision.
        ApprovalRequired = "approval_required",
        /// Approved and installed/updated on the runner.
        Installed = "installed",
    }
}

/// Query parameters for `GET /api/acp-registry`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::IntoParams))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct AcpRegistryQuery {
    /// Optional search query (id, name, authors or description).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(inner(length(max = 120))))]
    pub q: Option<String>,
    /// Target runner name; left out uses the first reachable runner.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(inner(length(min = 1, max = 128))))]
    pub device: Option<String>,
    /// Maximum agents to return (default 20, up to 512).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(range(min = 1, max = 512)))]
    pub limit: Option<u32>,
    /// Bypass the 5-minute TTL and revalidate with `If-None-Match` against the upstream CDN.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub refresh: bool,
}

/// One validated ACP Registry agent returned by `GET /api/acp-registry`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct AcpRegistryAgent {
    /// Registry id (`amp-acp`, `autohand`, …).
    pub id: String,
    /// Display name.
    pub name: String,
    /// Latest catalog version.
    pub version: String,
    /// Short summary.
    pub description: String,
    /// Publisher/author names.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub authors: Vec<String>,
    /// License identifier or name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub license: Option<String>,
    /// HTTPS homepage.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub website: Option<String>,
    /// HTTPS repository URL.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repository: Option<String>,
    /// Verified CDN icon URL (`cdn.agentclientprotocol.com`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// Selected host-compatible distribution (`binary` preferred).
    pub distribution: RegistryDistribution,
    /// Integrity classification (`sha256`, `unverified`, or `package`).
    pub integrity: RegistryIntegrity,
    /// Expected SHA-256 hex digest when `distribution == "binary"` carries one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    /// Archive URL or pinned package specifier shown in the Trust Sheet.
    pub artifact: String,
    /// Environment variable names declared by the distribution.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub env_names: Vec<String>,
}

/// Response of `GET /api/acp-registry`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct AcpRegistryPage {
    /// Ranked host-compatible agents matching the query.
    pub agents: Vec<AcpRegistryAgent>,
    /// Total compatible agents before applying `limit`.
    pub total: usize,
    /// When the catalog was last fetched or revalidated.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cached_at: Option<Timestamp>,
    /// True when the runner fell back to its cached copy after a network failure.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub stale: bool,
    /// OS sandbox available on the target runner (`bwrap` or `sandbox-exec`), if detected.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sandbox_available: Option<SandboxMode>,
}

/// Pinned registry provenance and update availability carried on [`ProviderInstance`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ProviderRegistryInfo {
    /// Registry agent id.
    pub agent_id: String,
    /// Pinned version installed on the device.
    pub installed_version: String,
    /// Latest version seen in the cached registry, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub latest_version: Option<String>,
    /// Whether `latest_version` differs from `installed_version`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub update_available: bool,
    /// Installed distribution kind.
    pub distribution: RegistryDistribution,
    /// Pinned SHA-256 digest, if verified.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    /// Verified CDN icon URL, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// Sandbox mode applied when spawning this instance.
    #[serde(default)]
    pub sandbox: SandboxMode,
}

/// `POST /api/providers/{device}/registry`: request a Proof `install_agent` approval, or
/// install once `approval_id` has been approved by the owner.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct RegistryInstallRequest {
    /// Registry agent id to install.
    #[cfg_attr(feature = "validate", garde(length(min = 1, max = 128)))]
    pub agent_id: String,
    /// Exact pinned version being approved and installed.
    #[cfg_attr(feature = "validate", garde(length(min = 1, max = 128)))]
    pub version: String,
    /// Display label for the new provider instance (defaults to agent name).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(inner(length(chars, min = 1, max = 60))))]
    pub label: Option<String>,
    /// Explicit provider instance id; derived from label when omitted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(inner(length(min = 1, max = 64))))]
    pub id: Option<String>,
    /// Accent colour `#rrggbb`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(inner(length(max = 7))))]
    pub accent: Option<String>,
    /// OS sandbox mode (`auto`, `bwrap`, `sandbox-exec`, or `off`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub sandbox: Option<SandboxMode>,
    /// Explicit owner opt-in to install a binary that lacks a SHA-256 digest.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub allow_unverified: bool,
    /// Explicit owner opt-in to install an `npx` (`--ignore-scripts`) or `uvx` package.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub allow_package_managers: bool,
    /// Approved Proof `install_agent` request id; omit to create the approval request.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub approval_id: Option<ApprovalId>,
}

/// `POST /api/providers/{device}/{id}/update`: Proof-gated explicit version bump for an
/// installed registry agent.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct RegistryUpdateRequest {
    /// Target version to pin; when omitted uses the latest version from the registry.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(inner(length(min = 1, max = 128))))]
    pub version: Option<String>,
    /// Explicit opt-in if the new binary has no SHA-256 digest.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub allow_unverified: bool,
    /// Explicit opt-in for `npx`/`uvx` distributions.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub allow_package_managers: bool,
    /// Updated OS sandbox mode, if changed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub sandbox: Option<SandboxMode>,
    /// Approved Proof `install_agent` request id; omit to create the approval request.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub approval_id: Option<ApprovalId>,
}

/// Response for `POST /api/providers/{device}/registry` and `POST /api/providers/{device}/{id}/update`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RegistryInstallReply {
    /// `approval_required` (202) or `installed` (201/200).
    pub status: RegistryInstallStatus,
    /// Pending owner-only Proof approval when `status == "approval_required"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approval: Option<Approval>,
    /// Newly created or updated provider instance when `status == "installed"`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instance: Option<ProviderInstance>,
}

/// Server → Runner body for `POST /providers/registry/install`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RunnerRegistryInstall {
    /// Registry agent id.
    pub agent_id: String,
    /// Exact pinned version.
    pub version: String,
    /// Chosen provider instance id.
    pub id: String,
    /// Display label.
    pub label: String,
    /// Optional accent `#rrggbb`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
    /// Sandbox mode.
    #[serde(default)]
    pub sandbox: SandboxMode,
    /// Allow binary lacking SHA-256.
    #[serde(default)]
    pub allow_unverified: bool,
    /// Allow `npx`/`uvx`.
    #[serde(default)]
    pub allow_package_managers: bool,
}

/// Server → Runner body for `POST /providers/{id}/update`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RunnerRegistryUpdate {
    /// Exact pinned target version.
    pub version: String,
    /// Optional sandbox override.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sandbox: Option<SandboxMode>,
    /// Allow binary lacking SHA-256.
    #[serde(default)]
    pub allow_unverified: bool,
    /// Allow `npx`/`uvx`.
    #[serde(default)]
    pub allow_package_managers: bool,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn registry_agent_and_reply_round_trip() {
        let agent: AcpRegistryAgent = serde_json::from_value(json!({
            "id": "amp-acp",
            "name": "Amp",
            "version": "0.13.0",
            "description": "Amp coding agent",
            "authors": ["Sourcegraph"],
            "license": "Apache-2.0",
            "website": "https://ampcode.com",
            "icon": "https://cdn.agentclientprotocol.com/registry/v1/latest/amp-acp.svg",
            "distribution": "binary",
            "integrity": "sha256",
            "sha256": "aa".repeat(32),
            "artifact": "https://example.test/amp.tar.gz",
            "envNames": ["AMP_KEY"]
        }))
        .unwrap();
        assert_eq!(agent.distribution, RegistryDistribution::Binary);
        assert_eq!(agent.integrity, RegistryIntegrity::Sha256);

        let reply = RegistryInstallReply {
            status: RegistryInstallStatus::ApprovalRequired,
            approval: None,
            instance: None,
        };
        assert_eq!(
            serde_json::to_value(&reply).unwrap(),
            json!({ "status": "approval_required" })
        );
    }
}
