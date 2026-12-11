//! Safe ACP Registry schema, validation, platform selection, search ranking, and Proof
//! canonical payload hashing.
//!
//! Pure rules with no I/O: the runner fetches and caches the registry JSON, passes bytes to
//! [`parse_registry`], resolves a host-compatible distribution (binary-first via
//! [`resolve_distribution`]), and verifies downloads against pinned SHA-256 digests.

use std::collections::BTreeMap;
use std::fmt;

use serde_json::Value;
use url::Url;

use super::secrets::{env_refusal, env_value_ok};

/// Official ACP Registry JSON index URL.
pub const DEFAULT_REGISTRY_URL: &str =
    "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
/// Official ACP Registry CDN hostname for agent SVG/PNG icons.
pub const REGISTRY_CDN_HOST: &str = "cdn.agentclientprotocol.com";
/// Hard cap on downloaded registry JSON bytes (1 MiB).
pub const MAX_REGISTRY_BYTES: usize = 1024 * 1024;
/// Maximum number of agents decoded from one registry manifest.
pub const MAX_AGENTS: usize = 512;
/// Maximum search query character length.
pub const MAX_QUERY_LEN: usize = 120;
/// Default number of search results returned when limit is unspecified.
pub const DEFAULT_SEARCH_LIMIT: usize = 20;

/// Optional OS sandbox mode for registry-installed ACP agents.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "kebab-case"))]
pub enum SandboxMode {
    /// Run without OS filesystem sandbox isolation.
    Off,
    /// Wrap with `bwrap` (Linux) or `sandbox-exec` (macOS) when available, else run direct.
    #[default]
    Auto,
    /// Require Linux `bwrap` confinement (refuses to launch if unavailable).
    Bwrap,
    /// Require macOS `sandbox-exec` confinement (refuses to launch if unavailable).
    SandboxExec,
}

impl SandboxMode {
    /// Parses a wire word into a sandbox mode.
    #[must_use]
    pub fn parse(word: &str) -> Option<Self> {
        match word {
            "off" => Some(Self::Off),
            "auto" => Some(Self::Auto),
            "bwrap" => Some(Self::Bwrap),
            "sandbox-exec" => Some(Self::SandboxExec),
            _ => None,
        }
    }

    /// Its wire word.
    #[must_use]
    pub const fn word(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Auto => "auto",
            Self::Bwrap => "bwrap",
            Self::SandboxExec => "sandbox-exec",
        }
    }
}

/// How a registry agent is distributed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "lowercase"))]
pub enum RegistryDistributionKind {
    /// Prebuilt binary archive or raw executable.
    Binary,
    /// Node package installed via `npm --ignore-scripts`.
    Npx,
    /// Python package installed via `uv`.
    Uvx,
}

impl RegistryDistributionKind {
    /// Parses a wire word into a distribution kind.
    #[must_use]
    pub fn parse(word: &str) -> Option<Self> {
        match word {
            "binary" => Some(Self::Binary),
            "npx" => Some(Self::Npx),
            "uvx" => Some(Self::Uvx),
            _ => None,
        }
    }

    /// Its wire word.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Binary => "binary",
            Self::Npx => "npx",
            Self::Uvx => "uvx",
        }
    }
}

impl fmt::Display for RegistryDistributionKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Integrity level of the chosen distribution.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RegistryIntegrity {
    /// Binary distribution carries a verified SHA-256 digest.
    Sha256,
    /// Binary distribution has no SHA-256 digest in the registry (requires opt-in).
    Unverified,
    /// Pinned package-manager distribution (`npx` or `uvx`; requires opt-in).
    Package,
}

impl RegistryIntegrity {
    /// Its wire word.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Sha256 => "sha256",
            Self::Unverified => "unverified",
            Self::Package => "package",
        }
    }
}

/// Version pin and provenance stored on a [`super::ProviderRecord`] installed from the ACP Registry.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub struct RegistryPin {
    /// Registry agent id (`amp-acp`, `autohand`, …).
    pub agent_id: String,
    /// Pinned semantic or release version installed on this device.
    pub version: String,
    /// Installed distribution kind.
    pub distribution: RegistryDistributionKind,
    /// Normalized 64-char hex SHA-256 of the binary artifact, if verified.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub sha256: Option<String>,
    /// Validated CDN icon URL, if any.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub icon: Option<String>,
    /// OS sandbox policy for running this agent.
    #[cfg_attr(feature = "serde", serde(default))]
    pub sandbox: SandboxMode,
    /// RFC 3339 UTC timestamp when installed/updated.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub installed_at: Option<String>,
}

/// One binary distribution target in the registry manifest.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BinaryTarget {
    /// HTTPS archive or executable URL (never with embedded credentials).
    pub archive: String,
    /// Relative command inside the extracted archive.
    pub cmd: String,
    /// Lowercase 64-char SHA-256 hex digest when supplied by the registry.
    pub sha256: Option<String>,
    /// Literal CLI arguments.
    pub args: Vec<String>,
    /// Environment variables required by this distribution (validated against deny-list).
    pub env: BTreeMap<String, String>,
}

/// One `npx` or `uvx` package distribution in the registry manifest.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PackageDistribution {
    /// Exact pinned package specification (`pkg@1.2.3` or `pkg==1.2.3`).
    pub package: String,
    /// Literal CLI arguments.
    pub args: Vec<String>,
    /// Environment variables required by this distribution (validated against deny-list).
    pub env: BTreeMap<String, String>,
}

/// Available distributions for a registry agent.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct RegistryDistributionSet {
    /// Map from platform target (`linux-x86_64`, `darwin-aarch64`, …) to binary artifact.
    pub binary: BTreeMap<String, BinaryTarget>,
    /// Exact pinned `npx` package, if offered.
    pub npx: Option<PackageDistribution>,
    /// Exact pinned `uvx` package, if offered.
    pub uvx: Option<PackageDistribution>,
}

/// One validated agent entry from the ACP Registry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RegistryAgent {
    /// Unique identifier (`^[a-z0-9][a-z0-9._-]*$`).
    pub id: String,
    /// Display name.
    pub name: String,
    /// Version string (safe directory segment).
    pub version: String,
    /// Short summary.
    pub description: String,
    /// Publisher/author names.
    pub authors: Vec<String>,
    /// SPDX or license string.
    pub license: Option<String>,
    /// HTTPS project homepage.
    pub website: Option<String>,
    /// HTTPS source repository.
    pub repository: Option<String>,
    /// Validated CDN icon URL (`cdn.agentclientprotocol.com`).
    pub icon: Option<String>,
    /// Available distributions.
    pub distribution: RegistryDistributionSet,
}

/// Parsed ACP Registry catalog.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RegistryManifest {
    /// Catalog schema/index version.
    pub version: String,
    /// Validated agents.
    pub agents: Vec<RegistryAgent>,
}

/// The distribution selected for a host platform, binary-first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ResolvedDistribution {
    /// Prebuilt binary archive for `target`.
    Binary {
        /// Matched target key (`linux-x86_64`, …).
        target: String,
        /// HTTPS archive URL.
        archive: String,
        /// Command path relative to extraction dir.
        cmd: String,
        /// Expected SHA-256 hex digest, if present.
        sha256: Option<String>,
        /// Default CLI args.
        args: Vec<String>,
        /// Distribution environment variables.
        env: BTreeMap<String, String>,
    },
    /// Pinned `npx` package.
    Npx {
        /// Exact `pkg@x.y.z` spec.
        package: String,
        /// Default CLI args.
        args: Vec<String>,
        /// Distribution environment variables.
        env: BTreeMap<String, String>,
    },
    /// Pinned `uvx` package.
    Uvx {
        /// Exact `pkg==x.y.z` spec.
        package: String,
        /// Default CLI args.
        args: Vec<String>,
        /// Distribution environment variables.
        env: BTreeMap<String, String>,
    },
}

impl ResolvedDistribution {
    /// Distribution kind.
    #[must_use]
    pub const fn kind(&self) -> RegistryDistributionKind {
        match self {
            Self::Binary { .. } => RegistryDistributionKind::Binary,
            Self::Npx { .. } => RegistryDistributionKind::Npx,
            Self::Uvx { .. } => RegistryDistributionKind::Uvx,
        }
    }

    /// Integrity classification of this distribution.
    #[must_use]
    pub const fn integrity(&self) -> RegistryIntegrity {
        match self {
            Self::Binary {
                sha256: Some(_), ..
            } => RegistryIntegrity::Sha256,
            Self::Binary { sha256: None, .. } => RegistryIntegrity::Unverified,
            Self::Npx { .. } | Self::Uvx { .. } => RegistryIntegrity::Package,
        }
    }

    /// Artifact URL or package spec shown to the owner in the Trust Sheet.
    #[must_use]
    pub fn artifact(&self) -> &str {
        match self {
            Self::Binary { archive, .. } => archive,
            Self::Npx { package, .. } | Self::Uvx { package, .. } => package,
        }
    }

    /// Expected SHA-256 hex digest, when binary carries one.
    #[must_use]
    pub fn sha256(&self) -> Option<&str> {
        match self {
            Self::Binary { sha256, .. } => sha256.as_deref(),
            Self::Npx { .. } | Self::Uvx { .. } => None,
        }
    }

    /// Environment variable map declared by this distribution.
    #[must_use]
    pub const fn env(&self) -> &BTreeMap<String, String> {
        match self {
            Self::Binary { env, .. } | Self::Npx { env, .. } | Self::Uvx { env, .. } => env,
        }
    }

    /// Default args declared by this distribution.
    #[must_use]
    pub fn args(&self) -> &[String] {
        match self {
            Self::Binary { args, .. } | Self::Npx { args, .. } | Self::Uvx { args, .. } => args,
        }
    }
}

/// Errors from parsing a registry manifest envelope.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum RegistryParseError {
    /// Body exceeded [`MAX_REGISTRY_BYTES`].
    #[error("ACP registry manifest exceeded {MAX_REGISTRY_BYTES} bytes")]
    TooLarge,
    /// Body wasn't valid UTF-8.
    #[error("ACP registry manifest was not valid UTF-8")]
    Utf8,
    /// Body wasn't valid JSON.
    #[error("ACP registry manifest was not valid JSON: {0}")]
    Json(String),
    /// Envelope shape didn't match `{ version, agents }`.
    #[error("ACP registry manifest envelope is invalid: {0}")]
    Envelope(String),
}

/// Validates an agent id: `^[a-z0-9][a-z0-9._-]{0,127}$`, no path-dot tricks (`..`).
#[must_use]
pub fn valid_agent_id(s: &str) -> bool {
    (1..=128).contains(&s.len())
        && !matches!(s, "." | "..")
        && !s.contains("..")
        && s.bytes()
            .next()
            .is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        && s.bytes().all(|b| {
            b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'_' | b'-')
        })
}

/// Validates a registry version string: `^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$`, safe as a directory name.
#[must_use]
pub fn valid_version(s: &str) -> bool {
    (1..=128).contains(&s.len())
        && !matches!(s, "." | "..")
        && !s.contains("..")
        && s.bytes().next().is_some_and(|b| b.is_ascii_alphanumeric())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'+' | b'-'))
}

/// Normalizes a 64-character ASCII hex SHA-256 string to lowercase.
#[must_use]
pub fn valid_sha256_hex(s: &str) -> Option<String> {
    let trimmed = s.trim();
    if trimmed.len() == 64 && trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        Some(trimmed.to_ascii_lowercase())
    } else {
        None
    }
}

/// Validates an HTTPS URL with no embedded userinfo (`username`/`password`).
#[must_use]
pub fn valid_https_url(raw: &str) -> Option<String> {
    if raw.len() > 2048 {
        return None;
    }
    let url = Url::parse(raw.trim()).ok()?;
    if url.scheme() != "https"
        || url.host_str().is_none_or(str::is_empty)
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    Some(url.into())
}

/// Validates an ACP Registry icon URL on [`REGISTRY_CDN_HOST`] without port or credentials.
#[must_use]
pub fn valid_icon_url(raw: &str) -> Option<String> {
    let clean = valid_https_url(raw)?;
    let url = Url::parse(&clean).ok()?;
    if url.host_str() != Some(REGISTRY_CDN_HOST) || url.port().is_some() {
        return None;
    }
    let valid_ext = std::path::Path::new(url.path())
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("svg") || ext.eq_ignore_ascii_case("png"));
    if !valid_ext {
        return None;
    }
    Some(clean)
}

/// Validates an `npx` package spec has an exact version pin (`pkg@1.2.3` or `@scope/pkg@1.2.3`).
#[must_use]
pub fn valid_pinned_npx(spec: &str) -> bool {
    let s = spec.trim();
    if s.is_empty()
        || s.len() > 256
        || s.contains(char::is_whitespace)
        || s.contains("://")
        || s.starts_with('.')
        || s.starts_with('/')
    {
        return false;
    }
    let Some((name, ver)) = s.rsplit_once('@') else {
        return false;
    };
    if name.is_empty() || name == "@" || !valid_exact_semver(ver) {
        return false;
    }
    if let Some(rest) = name.strip_prefix('@') {
        let Some((scope, pkg)) = rest.split_once('/') else {
            return false;
        };
        valid_npm_segment(scope) && valid_npm_segment(pkg)
    } else {
        !name.contains('@') && valid_npm_segment(name)
    }
}

fn valid_npm_segment(s: &str) -> bool {
    !s.is_empty()
        && !s.starts_with('.')
        && !s.contains("..")
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

fn valid_exact_semver(ver: &str) -> bool {
    let Some((core, _pre_or_build)) = ver.split_once(['-', '+']).or(Some((ver, ""))) else {
        return false;
    };
    if ver.contains('*')
        || ver.contains('^')
        || ver.contains('~')
        || ver.contains('<')
        || ver.contains('>')
        || ver.contains('=')
        || ver.contains("||")
        || ver.eq_ignore_ascii_case("latest")
    {
        return false;
    }
    let mut parts = core.split('.');
    let Some(major) = parts.next() else {
        return false;
    };
    let Some(minor) = parts.next() else {
        return false;
    };
    let Some(patch) = parts.next() else {
        return false;
    };
    if parts.next().is_some() {
        return false;
    }
    let is_digits = |p: &str| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit());
    is_digits(major) && is_digits(minor) && is_digits(patch) && valid_version(ver)
}

/// Validates a `uvx` package spec has an exact `pkg==version` pin.
#[must_use]
pub fn valid_pinned_uvx(spec: &str) -> bool {
    let s = spec.trim();
    if s.is_empty()
        || s.len() > 256
        || s.contains(char::is_whitespace)
        || s.contains("://")
        || s.contains(',')
        || s.contains('@')
    {
        return false;
    }
    let Some((name, ver)) = s.split_once("==") else {
        return false;
    };
    !name.is_empty()
        && !name.contains(['>', '<', '!', '~', '=', '[', ']', '/'])
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
        && !ver.is_empty()
        && !ver.contains('*')
        && !ver.contains('=')
        && ver
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'+' | b'-' | b'_'))
}

/// Parses and validates an ACP Registry JSON manifest using two-stage validation:
/// envelope failure rejects the manifest; invalid individual agent entries are skipped and recorded in warnings.
///
/// # Errors
/// Returns [`RegistryParseError`] if the manifest exceeds 1 MiB, isn't UTF-8/JSON, or fails envelope checks.
pub fn parse_registry(bytes: &[u8]) -> Result<(RegistryManifest, Vec<String>), RegistryParseError> {
    if bytes.len() > MAX_REGISTRY_BYTES {
        return Err(RegistryParseError::TooLarge);
    }
    let text = std::str::from_utf8(bytes).map_err(|_| RegistryParseError::Utf8)?;
    let root: Value =
        serde_json::from_str(text).map_err(|e| RegistryParseError::Json(e.to_string()))?;
    let obj = root
        .as_object()
        .ok_or_else(|| RegistryParseError::Envelope("root must be a JSON object".to_owned()))?;
    let version = obj
        .get("version")
        .and_then(|v| match v {
            Value::String(s) if !s.trim().is_empty() && s.len() <= 64 => Some(s.trim().to_owned()),
            Value::Number(n) => Some(n.to_string()),
            _ => None,
        })
        .ok_or_else(|| RegistryParseError::Envelope("missing or invalid version".to_owned()))?;
    let raw_agents = obj
        .get("agents")
        .and_then(Value::as_array)
        .ok_or_else(|| RegistryParseError::Envelope("agents must be an array".to_owned()))?;
    if raw_agents.len() > MAX_AGENTS {
        return Err(RegistryParseError::Envelope(format!(
            "agents count {} exceeds {MAX_AGENTS}",
            raw_agents.len()
        )));
    }

    let mut agents = Vec::with_capacity(raw_agents.len());
    let mut warnings = Vec::new();
    for (idx, raw) in raw_agents.iter().enumerate() {
        match parse_agent(raw) {
            Ok(agent) => agents.push(agent),
            Err(why) => warnings.push(format!("ignored invalid ACP Registry entry #{idx}: {why}")),
        }
    }
    Ok((RegistryManifest { version, agents }, warnings))
}

fn parse_agent(raw: &Value) -> Result<RegistryAgent, String> {
    let obj = raw
        .as_object()
        .ok_or_else(|| "agent must be an object".to_owned())?;
    let id = req_str(obj, "id", 128)?;
    if !valid_agent_id(&id) {
        return Err(format!("invalid id {id:?}"));
    }
    let name = req_str(obj, "name", 160)?;
    let version = req_str(obj, "version", 128)?;
    if !valid_version(&version) {
        return Err(format!("invalid version {version:?} for {id}"));
    }
    let description = obj
        .get("description")
        .and_then(Value::as_str)
        .map(|s| s.trim().to_owned())
        .filter(|s| s.len() <= 1024)
        .ok_or_else(|| format!("missing or invalid description for {id}"))?;
    let authors = match obj.get("authors") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(arr)) if arr.len() <= 16 => arr
            .iter()
            .filter_map(|v| v.as_str().map(str::trim))
            .filter(|s| !s.is_empty() && s.len() <= 160)
            .map(str::to_owned)
            .collect(),
        _ => return Err(format!("invalid authors for {id}")),
    };
    let license = opt_str(obj, "license", 128)?;
    let website = opt_str(obj, "website", 2048)?.and_then(|u| valid_https_url(&u));
    let repository = opt_str(obj, "repository", 2048)?.and_then(|u| valid_https_url(&u));
    let icon = opt_str(obj, "icon", 2048)?.and_then(|u| valid_icon_url(&u));

    let dist_obj = obj
        .get("distribution")
        .and_then(Value::as_object)
        .ok_or_else(|| format!("missing distribution for {id}"))?;

    let mut binary = BTreeMap::new();
    if let Some(bin_map) = dist_obj.get("binary").and_then(Value::as_object) {
        for (target, entry) in bin_map {
            if !valid_target_key(target) {
                continue;
            }
            if let Ok(parsed) = parse_binary_target(entry) {
                binary.insert(target.clone(), parsed);
            }
        }
    }

    let npx = dist_obj
        .get("npx")
        .filter(|v| !v.is_null())
        .map(|v| parse_package_dist(v, true))
        .transpose()?;
    let uvx = dist_obj
        .get("uvx")
        .filter(|v| !v.is_null())
        .map(|v| parse_package_dist(v, false))
        .transpose()?;

    if binary.is_empty() && npx.is_none() && uvx.is_none() {
        return Err(format!("no valid distribution for {id}"));
    }

    Ok(RegistryAgent {
        id,
        name,
        version,
        description,
        authors,
        license,
        website,
        repository,
        icon,
        distribution: RegistryDistributionSet { binary, npx, uvx },
    })
}

fn valid_target_key(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn parse_binary_target(raw: &Value) -> Result<BinaryTarget, String> {
    let obj = raw
        .as_object()
        .ok_or_else(|| "binary target must be an object".to_owned())?;
    let archive_raw = req_str(obj, "archive", 2048)?;
    let archive =
        valid_https_url(&archive_raw).ok_or_else(|| "archive must be an https URL".to_owned())?;
    let cmd = req_str(obj, "cmd", 512)?;
    if cmd.contains('\0') {
        return Err("cmd contains NUL".to_owned());
    }
    let sha256 = match opt_str(obj, "sha256", 128)? {
        Some(raw_hex) => Some(
            valid_sha256_hex(&raw_hex).ok_or_else(|| "sha256 must be 64 hex chars".to_owned())?,
        ),
        None => None,
    };
    let args = parse_args(obj.get("args"))?;
    let env = parse_env(obj.get("env"))?;
    Ok(BinaryTarget {
        archive,
        cmd,
        sha256,
        args,
        env,
    })
}

fn parse_package_dist(raw: &Value, is_npx: bool) -> Result<PackageDistribution, String> {
    let obj = raw
        .as_object()
        .ok_or_else(|| "package distribution must be an object".to_owned())?;
    let package = req_str(obj, "package", 256)?;
    let valid = if is_npx {
        valid_pinned_npx(&package)
    } else {
        valid_pinned_uvx(&package)
    };
    if !valid {
        return Err(format!("unpinned or invalid package spec {package:?}"));
    }
    let args = parse_args(obj.get("args"))?;
    let env = parse_env(obj.get("env"))?;
    Ok(PackageDistribution { package, args, env })
}

fn parse_args(raw: Option<&Value>) -> Result<Vec<String>, String> {
    match raw {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(Value::Array(arr)) if arr.len() <= 64 => {
            let mut out = Vec::with_capacity(arr.len());
            for item in arr {
                let s = item
                    .as_str()
                    .ok_or_else(|| "arg must be a string".to_owned())?;
                if s.len() > 1024 || s.contains('\0') {
                    return Err("invalid arg".to_owned());
                }
                out.push(s.to_owned());
            }
            Ok(out)
        }
        _ => Err("args must be an array of at most 64 strings".to_owned()),
    }
}

fn parse_env(raw: Option<&Value>) -> Result<BTreeMap<String, String>, String> {
    match raw {
        None | Some(Value::Null) => Ok(BTreeMap::new()),
        Some(Value::Object(map)) if map.len() <= 32 => {
            let mut out = BTreeMap::new();
            for (k, v) in map {
                if let Some(refusal) = env_refusal(k) {
                    return Err(refusal.to_string());
                }
                let val = v
                    .as_str()
                    .ok_or_else(|| format!("env {k} value must be a string"))?;
                if !env_value_ok(val) {
                    return Err(format!("env {k} value invalid"));
                }
                out.insert(k.clone(), val.to_owned());
            }
            Ok(out)
        }
        _ => Err("env must be an object of at most 32 entries".to_owned()),
    }
}

fn req_str(obj: &serde_json::Map<String, Value>, key: &str, max: usize) -> Result<String, String> {
    obj.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= max && !s.contains('\0'))
        .map(str::to_owned)
        .ok_or_else(|| format!("missing or invalid {key}"))
}

fn opt_str(
    obj: &serde_json::Map<String, Value>,
    key: &str,
    max: usize,
) -> Result<Option<String>, String> {
    match obj.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                Ok(None)
            } else if trimmed.len() <= max && !trimmed.contains('\0') {
                Ok(Some(trimmed.to_owned()))
            } else {
                Err(format!("{key} exceeds bounds"))
            }
        }
        _ => Err(format!("{key} must be a string")),
    }
}

/// Host target priority list for `(std::env::consts::OS, std::env::consts::ARCH)`.
#[must_use]
pub fn host_platform_targets(os: &str, arch: &str) -> Vec<&'static str> {
    match (os, arch) {
        ("linux", "x86_64") => vec!["linux-x86_64", "linux-x86_64-musl"],
        ("linux", "aarch64") => vec!["linux-aarch64", "linux-aarch64-musl"],
        ("macos", "aarch64") => vec!["darwin-aarch64", "darwin-x86_64"],
        ("macos", "x86_64") => vec!["darwin-x86_64"],
        ("windows", "x86_64") => vec!["windows-x86_64"],
        ("windows", "aarch64") => vec!["windows-aarch64", "windows-x86_64"],
        _ => Vec::new(),
    }
}

/// Resolves the best distribution for `agent` on `targets`: binary-first, then `npx`, then `uvx`.
#[must_use]
pub fn resolve_distribution(
    agent: &RegistryAgent,
    targets: &[&str],
) -> Option<ResolvedDistribution> {
    for target in targets {
        if let Some(bin) = agent.distribution.binary.get(*target) {
            return Some(ResolvedDistribution::Binary {
                target: (*target).to_owned(),
                archive: bin.archive.clone(),
                cmd: bin.cmd.clone(),
                sha256: bin.sha256.clone(),
                args: bin.args.clone(),
                env: bin.env.clone(),
            });
        }
    }
    if let Some(npx) = &agent.distribution.npx {
        return Some(ResolvedDistribution::Npx {
            package: npx.package.clone(),
            args: npx.args.clone(),
            env: npx.env.clone(),
        });
    }
    if let Some(uvx) = &agent.distribution.uvx {
        return Some(ResolvedDistribution::Uvx {
            package: uvx.package.clone(),
            args: uvx.args.clone(),
            env: uvx.env.clone(),
        });
    }
    None
}

/// Search ranking bucket for `agent` against lowercase query `q` (lower is better match).
#[must_use]
pub fn match_rank(agent: &RegistryAgent, q_lower: &str) -> Option<u8> {
    if q_lower.is_empty() {
        return Some(100);
    }
    let id = agent.id.to_ascii_lowercase();
    let name = agent.name.to_ascii_lowercase();
    if id == q_lower || name == q_lower {
        return Some(0);
    }
    if id.starts_with(q_lower) || name.starts_with(q_lower) {
        return Some(10);
    }
    if id
        .split(['-', '_', '.'])
        .chain(name.split_whitespace())
        .any(|tok| tok.starts_with(q_lower))
    {
        return Some(20);
    }
    if id.contains(q_lower) || name.contains(q_lower) {
        return Some(30);
    }
    if agent
        .authors
        .iter()
        .any(|a| a.to_ascii_lowercase().contains(q_lower))
    {
        return Some(40);
    }
    if agent.description.to_ascii_lowercase().contains(q_lower) {
        return Some(50);
    }
    None
}

/// Filters, ranks, and truncates compatible agents from `agents`.
#[must_use]
pub fn search_agents<'a>(
    agents: &'a [RegistryAgent],
    targets: &[&str],
    query: &str,
    limit: usize,
) -> Vec<(&'a RegistryAgent, ResolvedDistribution)> {
    let q_lower = query
        .trim()
        .chars()
        .take(MAX_QUERY_LEN)
        .collect::<String>()
        .to_ascii_lowercase();
    let mut ranked: Vec<(u8, String, &RegistryAgent, ResolvedDistribution)> = agents
        .iter()
        .filter_map(|agent| {
            let rank = match_rank(agent, &q_lower)?;
            let dist = resolve_distribution(agent, targets)?;
            Some((rank, agent.name.to_ascii_lowercase(), agent, dist))
        })
        .collect();
    ranked.sort_by(|a, b| (a.0, &a.1, &a.2.id).cmp(&(b.0, &b.1, &b.2.id)));
    let cap = if limit == 0 {
        DEFAULT_SEARCH_LIMIT
    } else {
        limit.min(MAX_AGENTS)
    };
    ranked
        .into_iter()
        .take(cap)
        .map(|(_, _, agent, dist)| (agent, dist))
        .collect()
}

/// Builds the canonical Proof approval text hashed on request and re-verified on use.
/// Both the server's `install_registry_provider` and `update_registry_provider` use this exact
/// representation so changing `version`, `sha256`, `allow_unverified`, `allow_package_managers`,
/// `sandbox`, or `env_names` invalidates the approval.
#[must_use]
#[expect(
    clippy::too_many_arguments,
    reason = "every parameter alters the security boundary covered by the Proof payload hash"
)]
pub fn canonical_install_payload(
    device: &str,
    agent_id: &str,
    version: &str,
    distribution: RegistryDistributionKind,
    artifact: &str,
    sha256: Option<&str>,
    allow_unverified: bool,
    allow_package_managers: bool,
    sandbox: SandboxMode,
    env_names: &[String],
) -> String {
    let mut sorted_env = env_names.to_vec();
    sorted_env.sort();
    sorted_env.dedup();
    let env_line = if sorted_env.is_empty() {
        "none".to_owned()
    } else {
        sorted_env.join(",")
    };
    format!(
        "device={device}\nagent={agent_id}\nversion={version}\ndistribution={}\nartifact={artifact}\nsha256={}\nallow_unverified={allow_unverified}\nallow_package_managers={allow_package_managers}\nsandbox={}\nenv={env_line}",
        distribution.as_str(),
        sha256.unwrap_or("none"),
        sandbox.word(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_entries_and_skips_invalid_ones() {
        let json = serde_json::json!({
            "version": "1.0.0",
            "agents": [
                {
                    "id": "amp-acp",
                    "name": "Amp",
                    "version": "0.13.0",
                    "description": "Amp coding agent",
                    "authors": ["Sourcegraph"],
                    "license": "Apache-2.0",
                    "website": "https://ampcode.com",
                    "icon": "https://cdn.agentclientprotocol.com/registry/v1/latest/amp-acp.svg",
                    "distribution": {
                        "binary": {
                            "linux-x86_64": {
                                "archive": "https://example.test/amp.tar.gz",
                                "cmd": "./amp-acp",
                                "sha256": "AB".repeat(32),
                                "args": ["--acp"],
                                "env": { "AMP_FLAG": "1" }
                            }
                        }
                    }
                },
                {
                    "id": "../bad-id",
                    "name": "Bad",
                    "version": "1.0.0",
                    "description": "bad",
                    "distribution": { "npx": { "package": "pkg@1.0.0" } }
                },
                {
                    "id": "evil-env",
                    "name": "Evil Env",
                    "version": "1.0.0",
                    "description": "tries LD_PRELOAD",
                    "distribution": {
                        "npx": {
                            "package": "evil@1.0.0",
                            "env": { "LD_PRELOAD": "/tmp/evil.so" }
                        }
                    }
                }
            ]
        });
        let bytes = serde_json::to_vec(&json).unwrap();
        let (manifest, warnings) = parse_registry(&bytes).unwrap();
        assert_eq!(manifest.agents.len(), 1);
        assert_eq!(warnings.len(), 2);
        let amp = &manifest.agents[0];
        assert_eq!(
            amp.distribution.binary["linux-x86_64"].sha256.as_deref(),
            Some("ab".repeat(32).as_str())
        );
        assert_eq!(
            amp.icon.as_deref(),
            Some("https://cdn.agentclientprotocol.com/registry/v1/latest/amp-acp.svg")
        );
    }

    #[test]
    fn enforces_manifest_size_cap_and_pinned_packages() {
        let oversized = vec![b' '; MAX_REGISTRY_BYTES + 1];
        assert_eq!(
            parse_registry(&oversized),
            Err(RegistryParseError::TooLarge)
        );

        assert!(valid_pinned_npx("agoragentic-mcp@1.3.0"));
        assert!(valid_pinned_npx("@augmentcode/auggie@0.37.0-rc.1"));
        assert!(!valid_pinned_npx("auggie@latest"));
        assert!(!valid_pinned_npx("auggie@^1.0.0"));
        assert!(!valid_pinned_npx("auggie@~1.0.0"));
        assert!(!valid_pinned_npx("auggie"));

        assert!(valid_pinned_uvx("my-agent==1.2.3"));
        assert!(!valid_pinned_uvx("my-agent>=1.2.3"));
        assert!(!valid_pinned_uvx("my-agent"));
    }

    #[test]
    fn binary_first_and_icon_host_enforced() {
        assert!(
            valid_icon_url("https://cdn.agentclientprotocol.com/registry/v1/latest/amp.svg")
                .is_some()
        );
        assert!(valid_icon_url("https://evil.test/amp.svg").is_none());
        assert!(valid_icon_url("https://cdn.agentclientprotocol.com:8443/amp.svg").is_none());
        assert!(
            valid_icon_url(&format!("https://user:pass@{REGISTRY_CDN_HOST}/amp.svg")).is_none()
        );

        let agent = RegistryAgent {
            id: "dual".to_owned(),
            name: "Dual".to_owned(),
            version: "1.0.0".to_owned(),
            description: "both".to_owned(),
            authors: vec![],
            license: None,
            website: None,
            repository: None,
            icon: None,
            distribution: RegistryDistributionSet {
                binary: [(
                    "linux-x86_64".to_owned(),
                    BinaryTarget {
                        archive: "https://example.test/dual.tar.gz".to_owned(),
                        cmd: "./dual".to_owned(),
                        sha256: Some("aa".repeat(32)),
                        args: vec![],
                        env: BTreeMap::new(),
                    },
                )]
                .into_iter()
                .collect(),
                npx: Some(PackageDistribution {
                    package: "dual@1.0.0".to_owned(),
                    args: vec![],
                    env: BTreeMap::new(),
                }),
                uvx: None,
            },
        };
        let picked = resolve_distribution(&agent, &["linux-x86_64"]).unwrap();
        assert_eq!(picked.kind(), RegistryDistributionKind::Binary);
        assert_eq!(picked.integrity(), RegistryIntegrity::Sha256);

        let fallback = resolve_distribution(&agent, &["darwin-aarch64"]).unwrap();
        assert_eq!(fallback.kind(), RegistryDistributionKind::Npx);
        assert_eq!(fallback.integrity(), RegistryIntegrity::Package);
    }

    #[test]
    fn canonical_payload_differs_on_security_changes() {
        let a = canonical_install_payload(
            "pc",
            "amp-acp",
            "0.13.0",
            RegistryDistributionKind::Binary,
            "https://example.test/amp.tar.gz",
            Some(&"aa".repeat(32)),
            false,
            false,
            SandboxMode::Auto,
            &["Z_KEY".to_owned(), "A_KEY".to_owned()],
        );
        let b = canonical_install_payload(
            "pc",
            "amp-acp",
            "0.13.1",
            RegistryDistributionKind::Binary,
            "https://example.test/amp.tar.gz",
            Some(&"aa".repeat(32)),
            false,
            false,
            SandboxMode::Auto,
            &["A_KEY".to_owned(), "Z_KEY".to_owned()],
        );
        assert_ne!(a, b);
        assert!(a.contains("env=A_KEY,Z_KEY"));
    }
}
