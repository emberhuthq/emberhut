//! Unified failover pools across any driver sharing a `continuation_family`.
//!
//! A [`PoolPolicy`] binds an ordered set of compatible provider instances (same
//! [`super::continuation_family`]), optional work-group affinity, opt-in members, cooldown
//! duration, and transcript relinking policy. Server `--agent-accounts` are represented as the
//! same policy object via [`PoolPolicy::from_agent_accounts`].

use std::collections::BTreeSet;
use std::fmt;

use super::{DriverKind, InstanceId, ProviderRecord, continuation_family};

/// Default cooldown duration (in seconds) when a driver does not report a reset timestamp.
pub const DEFAULT_COOLDOWN_SECS: u64 = 3600;
/// Shortest allowed default cooldown (in seconds).
pub const MIN_COOLDOWN_SECS: u64 = 60;
/// Longest allowed default cooldown (in seconds).
pub const MAX_COOLDOWN_SECS: u64 = 86_400;

/// A pool's id: a letter or digit, then up to 63 letters, digits, `-` and `_`.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(try_from = "String", into = "String"))]
pub struct PoolId(String);

/// Text that isn't a valid pool id.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("a pool id is a letter or digit, then up to 63 letters, digits, - and _")]
pub struct InvalidPoolId;

impl PoolId {
    /// The id, if `id` is valid.
    ///
    /// # Errors
    /// It is empty, longer than 64 characters, starts with `-` or `_`, or holds characters other
    /// than ASCII letters, digits, `-` and `_`.
    pub fn new(id: impl Into<String>) -> Result<Self, InvalidPoolId> {
        let id = id.into();
        let ok = (1..=64).contains(&id.len())
            && id.starts_with(|c: char| c.is_ascii_alphanumeric())
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
        if ok { Ok(Self(id)) } else { Err(InvalidPoolId) }
    }

    /// The id as text.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for PoolId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl TryFrom<String> for PoolId {
    type Error = InvalidPoolId;

    fn try_from(id: String) -> Result<Self, Self::Error> {
        Self::new(id)
    }
}

impl From<PoolId> for String {
    fn from(id: PoolId) -> Self {
        id.0
    }
}

/// One ordered provider instance inside a [`PoolPolicy`].
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub struct PoolMember {
    /// The provider instance's id.
    pub instance_id: InstanceId,
    /// The device hosting the instance (`"server"` or a runner's name).
    pub device: String,
    /// Priority order (lower tried first).
    pub order: i64,
    /// Work groups this member serves inside the pool.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Vec::is_empty")
    )]
    pub groups: Vec<String>,
    /// Whether this member exclusively serves its listed groups.
    #[cfg_attr(feature = "serde", serde(default))]
    pub groups_only: bool,
    /// Whether this member is only picked when asked or when regular members are out.
    #[cfg_attr(feature = "serde", serde(default))]
    pub opt_in: bool,
    /// Whether this member is enabled inside the pool.
    #[cfg_attr(feature = "serde", serde(default = "yes"))]
    pub enabled: bool,
}

#[cfg(feature = "serde")]
const fn yes() -> bool {
    true
}

/// Unified failover policy object shared by server accounts (`--agent-accounts`) and runner
/// provider pools across any driver sharing a `continuation_family`.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub struct PoolPolicy {
    /// Stable pool identifier.
    pub id: PoolId,
    /// Human-readable pool name.
    pub label: String,
    /// Required continuation family for every member in this pool.
    pub continuation_family: String,
    /// Primary driver kind (`claude`, `codex`, `opencode`, ...).
    pub driver: DriverKind,
    /// Optional device pin (`"server"` or a runner name); `None` spans devices.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Option::is_none")
    )]
    pub device: Option<String>,
    /// Pool-level work groups.
    #[cfg_attr(
        feature = "serde",
        serde(default, skip_serializing_if = "Vec::is_empty")
    )]
    pub groups: Vec<String>,
    /// Whether this pool only serves work in its listed groups.
    #[cfg_attr(feature = "serde", serde(default))]
    pub groups_only: bool,
    /// Whether automatic failover for this pool is active.
    #[cfg_attr(feature = "serde", serde(default = "yes"))]
    pub enabled: bool,
    /// Fallback cooldown (in seconds) when a limit response gives no reset timestamp.
    pub default_cooldown_secs: u64,
    /// Whether failover attempts transcript relinking / shared continuation before starting afresh.
    #[cfg_attr(feature = "serde", serde(default = "yes"))]
    pub relink_on_failover: bool,
    /// Ordered pool members.
    pub members: Vec<PoolMember>,
}

/// Why a [`PoolPolicy`] was refused.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum PoolError {
    /// The label is empty or longer than 60 characters.
    #[error("a pool label is 1 to 60 characters")]
    Label,
    /// The cooldown falls outside `60..=86400` seconds.
    #[error("default cooldown must be between {MIN_COOLDOWN_SECS} and {MAX_COOLDOWN_SECS} seconds")]
    CooldownRange,
    /// The continuation family string is empty.
    #[error("continuation family cannot be empty")]
    EmptyFamily,
    /// A `(device, instanceId)` pair appears twice in `members`.
    #[error("member `{instance_id}` on device `{device}` is listed twice")]
    DuplicateMember {
        /// The duplicated device.
        device: String,
        /// The duplicated instance id.
        instance_id: InstanceId,
    },
    /// A member belongs to another device than the pool's pinned `device`.
    #[error("member `{instance_id}` is on `{actual}`, not pool device `{expected}`")]
    DeviceMismatch {
        /// The mismatched instance id.
        instance_id: InstanceId,
        /// Pool's pinned device.
        expected: String,
        /// Member's device.
        actual: String,
    },
    /// A member's `continuation_family` differs from the pool's.
    #[error("member `{instance_id}` has continuation family `{actual}`, expected `{expected}`")]
    IncompatibleFamily {
        /// The incompatible instance id.
        instance_id: InstanceId,
        /// Pool's continuation family.
        expected: String,
        /// Member's continuation family.
        actual: String,
    },
}

impl PoolPolicy {
    /// Validates labels, bounds, member uniqueness, device matching, and continuation-family
    /// compatibility against all known `(device, record)` pairs.
    ///
    /// # Errors
    /// Returns [`PoolError`] describing the first violated rule.
    pub fn validate(&self, records: &[(String, &ProviderRecord)]) -> Result<(), PoolError> {
        let trimmed = self.label.trim();
        if trimmed.is_empty() || trimmed.chars().count() > 60 {
            return Err(PoolError::Label);
        }
        if self.continuation_family.trim().is_empty() {
            return Err(PoolError::EmptyFamily);
        }
        if !(MIN_COOLDOWN_SECS..=MAX_COOLDOWN_SECS).contains(&self.default_cooldown_secs) {
            return Err(PoolError::CooldownRange);
        }
        let mut seen = BTreeSet::new();
        for member in &self.members {
            if !seen.insert((member.device.as_str(), member.instance_id.as_str())) {
                return Err(PoolError::DuplicateMember {
                    device: member.device.clone(),
                    instance_id: member.instance_id.clone(),
                });
            }
            if let Some(expected_dev) = &self.device
                && member.device != *expected_dev
            {
                return Err(PoolError::DeviceMismatch {
                    instance_id: member.instance_id.clone(),
                    expected: expected_dev.clone(),
                    actual: member.device.clone(),
                });
            }
            if let Some((_, record)) = records
                .iter()
                .find(|(dev, r)| *dev == member.device && r.id == member.instance_id)
            {
                let actual = continuation_family(record);
                if actual != self.continuation_family {
                    return Err(PoolError::IncompatibleFamily {
                        instance_id: member.instance_id.clone(),
                        expected: self.continuation_family.clone(),
                        actual,
                    });
                }
            }
        }
        Ok(())
    }

    /// Returns members sorted in failover priority order (`order`, then `instance_id`, then
    /// `device`).
    #[must_use]
    pub fn sorted_members(&self) -> Vec<&PoolMember> {
        let mut sorted: Vec<&PoolMember> = self.members.iter().collect();
        sorted.sort_by(|a, b| {
            a.order
                .cmp(&b.order)
                .then_with(|| a.instance_id.cmp(&b.instance_id))
                .then_with(|| a.device.cmp(&b.device))
        });
        sorted
    }

    /// Converts legacy server `--agent-accounts` (`ID` or `ID=CONFIG_DIR`) entries plus removed
    /// ids into the unified `"server-claude"` [`PoolPolicy`]. Returns `None` when no valid accounts
    /// remain.
    #[must_use]
    pub fn from_agent_accounts(accounts: &[String], removed: &[String]) -> Option<Self> {
        let mut members = Vec::new();
        let mut seen = BTreeSet::new();
        for (idx, raw) in accounts.iter().enumerate() {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                continue;
            }
            let id_str = trimmed.split_once('=').map_or(trimmed, |(id, _)| id.trim());
            if id_str.is_empty() || removed.iter().any(|r| r == id_str) {
                continue;
            }
            let Ok(instance_id) = InstanceId::new(id_str) else {
                continue;
            };
            if !seen.insert(instance_id.as_str().to_owned()) {
                continue;
            }
            members.push(PoolMember {
                instance_id,
                device: "server".to_owned(),
                order: i64::try_from(idx).unwrap_or(i64::MAX),
                groups: Vec::new(),
                groups_only: false,
                opt_in: false,
                enabled: true,
            });
        }
        if members.is_empty() {
            return None;
        }
        let Ok(id) = PoolId::new("server-claude") else {
            return None;
        };
        Some(Self {
            id,
            label: "Server Claude".to_owned(),
            continuation_family: "claude".to_owned(),
            driver: DriverKind::Claude,
            device: Some("server".to_owned()),
            groups: Vec::new(),
            groups_only: false,
            enabled: true,
            default_cooldown_secs: DEFAULT_COOLDOWN_SECS,
            relink_on_failover: true,
            members,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn id(s: &str) -> InstanceId {
        InstanceId::new(s).unwrap()
    }

    #[test]
    fn from_agent_accounts_maps_to_unified_policy_and_skips_removed() {
        let raw = vec![
            "primary=~/.claude-1".to_owned(),
            "backup=~/.claude-2".to_owned(),
            "dropped".to_owned(),
            "primary".to_owned(),
        ];
        let policy = PoolPolicy::from_agent_accounts(&raw, &["dropped".to_owned()]).unwrap();
        assert_eq!(policy.id.as_str(), "server-claude");
        assert_eq!(policy.continuation_family, "claude");
        assert_eq!(policy.device.as_deref(), Some("server"));
        assert!(policy.relink_on_failover);
        let ids: Vec<&str> = policy
            .sorted_members()
            .into_iter()
            .map(|m| m.instance_id.as_str())
            .collect();
        assert_eq!(ids, ["primary", "backup"]);
    }

    #[test]
    fn validate_rejects_incompatible_continuation_family() {
        let mut codex_a = ProviderRecord::new(id("codex-a"), DriverKind::Codex, "Codex A");
        codex_a.codex_home = Some("~/.codex".to_owned());
        codex_a.shadow_home = Some("~/.codex-a".to_owned());
        let mut codex_b = ProviderRecord::new(id("codex-b"), DriverKind::Codex, "Codex B");
        codex_b.codex_home = Some("/other/codex".to_owned());
        let records = [
            ("runner".to_owned(), &codex_a),
            ("runner".to_owned(), &codex_b),
        ];

        let policy = PoolPolicy {
            id: PoolId::new("codex-pool").unwrap(),
            label: "Codex Pool".to_owned(),
            continuation_family: "codex:~/.codex".to_owned(),
            driver: DriverKind::Codex,
            device: Some("runner".to_owned()),
            groups: Vec::new(),
            groups_only: false,
            enabled: true,
            default_cooldown_secs: DEFAULT_COOLDOWN_SECS,
            relink_on_failover: true,
            members: vec![
                PoolMember {
                    instance_id: id("codex-a"),
                    device: "runner".to_owned(),
                    order: 0,
                    groups: Vec::new(),
                    groups_only: false,
                    opt_in: false,
                    enabled: true,
                },
                PoolMember {
                    instance_id: id("codex-b"),
                    device: "runner".to_owned(),
                    order: 1,
                    groups: Vec::new(),
                    groups_only: false,
                    opt_in: false,
                    enabled: true,
                },
            ],
        };

        assert_eq!(
            policy.validate(&records),
            Err(PoolError::IncompatibleFamily {
                instance_id: id("codex-b"),
                expected: "codex:~/.codex".to_owned(),
                actual: "codex:/other/codex".to_owned(),
            })
        );
    }

    #[test]
    fn validate_allows_different_shadow_homes_sharing_codex_home() {
        let mut a = ProviderRecord::new(id("codex-a"), DriverKind::Codex, "Codex A");
        a.shadow_home = Some("~/.codex-a".to_owned());
        let mut b = ProviderRecord::new(id("codex-b"), DriverKind::Codex, "Codex B");
        b.shadow_home = Some("~/.codex-b".to_owned());
        let records = [("runner".to_owned(), &a), ("runner".to_owned(), &b)];

        let policy = PoolPolicy {
            id: PoolId::new("codex-pool").unwrap(),
            label: "Codex Pool".to_owned(),
            continuation_family: continuation_family(&a),
            driver: DriverKind::Codex,
            device: Some("runner".to_owned()),
            groups: Vec::new(),
            groups_only: false,
            enabled: true,
            default_cooldown_secs: DEFAULT_COOLDOWN_SECS,
            relink_on_failover: true,
            members: vec![
                PoolMember {
                    instance_id: id("codex-a"),
                    device: "runner".to_owned(),
                    order: 0,
                    groups: Vec::new(),
                    groups_only: false,
                    opt_in: false,
                    enabled: true,
                },
                PoolMember {
                    instance_id: id("codex-b"),
                    device: "runner".to_owned(),
                    order: 1,
                    groups: Vec::new(),
                    groups_only: false,
                    opt_in: false,
                    enabled: true,
                },
            ],
        };
        assert_eq!(policy.validate(&records), Ok(()));
    }
}
