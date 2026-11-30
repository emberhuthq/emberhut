//! A room's account and usage or provider status (`GET /api/rooms/{id}/account`,
//! `POST /api/rooms/{id}/account`, and `State.roomAccount`).
//!
//! Claude rooms run on either the workspace default (`Auto` with most headroom, or a pinned
//! global account) or a per-room account override (`own: true`), exposing live 5-hour and 7-day
//! quota windows and rate-limit reset times. Non-Claude engines (such as Gemini ACP) and
//! single-key providers report clean provider/plan/session status without usage bars.

use serde::{Deserialize, Serialize};

use crate::ids::{MachineId, RoomId};
use crate::open_enum::open_enum;
use crate::time::Timestamp;

open_enum! {
    /// How a room picks its account within a provider.
    pub enum AccountMode {
        /// Automatic selection picking the account with the most headroom.
        Auto = "auto",
        /// Pinned to a specific configured account id.
        Pinned = "pinned",
        /// Managed directly by the provider (single CLI session, API key, or cloud role).
        ProviderManaged = "providerManaged",
    }
}

open_enum! {
    /// Live health/auth status of a provider account.
    pub enum ProviderStatus {
        /// Signed in and able to answer turns.
        Connected = "connected",
        /// Rate-limited or quota exhausted for now.
        Limited = "limited",
        /// Sign-in expired or key refused.
        Expired = "expired",
        /// Not configured on the server or target hut.
        Unconfigured = "unconfigured",
    }
}

/// Extensible provider/account status summary for Claude, Gemini ACP, and API-key providers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ProviderAccountInfo {
    /// Provider identifier (`claude`, `gemini`, `anthropic`, `openai`, `openrouter`, `deepseek`, `ollama`, `bedrock`, `api`, ...).
    pub kind: String,
    /// Human-readable plan or account label (`Claude Max`, `Google AI Ultra`, `OpenRouter API key`).
    pub label: String,
    /// Plan tier when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<String>,
    /// Authentication mechanism (`Subscription`, `CLI session`, `API key`, `AWS Bedrock`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auth_mode: Option<String>,
    /// Current connection/availability status.
    pub status: ProviderStatus,
    /// Plain explanation when expired/limited or why usage bars are not exposed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// Whether this provider exposes 5h/7d quota meters (`true` for Claude subscriptions; `false` for Gemini ACP and API keys).
    #[serde(default)]
    pub supports_usage: bool,
}

/// The open room's account and usage summary, as carried in `State.roomAccount`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RoomAccountBadge {
    /// Provider identifier (`claude`, `gemini`, ...).
    pub provider: String,
    /// Resolution mode (`auto`, `pinned`, or `providerManaged`).
    pub mode: AccountMode,
    /// Whether this room explicitly overrides the workspace default account.
    #[serde(default)]
    pub own: bool,
    /// Selected or active account id when applicable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_id: Option<String>,
    /// Human-readable label (`Max 2`, `Auto · Max 1`, `Google AI Ultra`).
    pub label: String,
    /// Target runner machine id when the room runs on a pinned hut.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_machine: Option<MachineId>,
    /// Use of the 5-hour window (0 to 100) when `supportsUsage` is true; `None` for non-usage providers.
    #[serde(default, rename = "used5h", skip_serializing_if = "Option::is_none")]
    pub used_5h: Option<f64>,
    /// When the 5-hour window resets.
    #[serde(default, rename = "resets5h", skip_serializing_if = "Option::is_none")]
    pub resets_5h: Option<Timestamp>,
    /// Use of the 7-day window (0 to 100) when `supportsUsage` is true; `None` for non-usage providers.
    #[serde(default, rename = "used7d", skip_serializing_if = "Option::is_none")]
    pub used_7d: Option<f64>,
    /// When the 7-day window resets.
    #[serde(default, rename = "resets7d", skip_serializing_if = "Option::is_none")]
    pub resets_7d: Option<Timestamp>,
    /// Account is rate-limited until this timestamp.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limited_until: Option<Timestamp>,
    /// Reason the account is limited or unavailable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limited_why: Option<String>,
    /// Whether this account or provider can take turns right now.
    #[serde(default = "default_true")]
    pub available: bool,
    /// Fallback account label when the pinned account is currently rate-limited.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fallback_label: Option<String>,
    /// When usage figures were last refreshed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked: Option<Timestamp>,
    /// Structured provider details (present especially for non-Claude or single-session providers).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider_info: Option<ProviderAccountInfo>,
}

/// One selectable (or disabled) account option in `RoomAccountPage`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RoomAccountOption {
    /// Account identifier.
    pub id: String,
    /// Short display name (`Max 1`).
    pub name: String,
    /// Provider kind (`claude`, `api`, `bedrock`, ...).
    pub provider: String,
    /// Scope (`any` for general assistant/room work, or a reserved scope name).
    #[serde(default)]
    pub scope: String,
    /// Whether this account is currently logged in.
    #[serde(default = "default_true")]
    pub logged_in: bool,
    /// 5-hour usage percentage (0 to 100).
    #[serde(default, rename = "used5h", skip_serializing_if = "Option::is_none")]
    pub used_5h: Option<f64>,
    /// 5-hour window reset timestamp.
    #[serde(default, rename = "resets5h", skip_serializing_if = "Option::is_none")]
    pub resets_5h: Option<Timestamp>,
    /// 7-day usage percentage (0 to 100).
    #[serde(default, rename = "used7d", skip_serializing_if = "Option::is_none")]
    pub used_7d: Option<f64>,
    /// 7-day window reset timestamp.
    #[serde(default, rename = "resets7d", skip_serializing_if = "Option::is_none")]
    pub resets_7d: Option<Timestamp>,
    /// Rate-limited until timestamp.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limited_until: Option<Timestamp>,
    /// Rate-limit reason.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limited_why: Option<String>,
    /// True if this account currently has the most headroom.
    #[serde(default)]
    pub best: bool,
    /// Whether this account can be picked for the room's current execution target.
    #[serde(default = "default_true")]
    pub available_on_target: bool,
    /// Reason when `availableOnTarget` is false or account cannot be selected.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unavailable_why: Option<String>,
    /// Machines/places where this account is configured.
    #[serde(default)]
    pub places: Vec<String>,
    /// When this account's usage was last checked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked: Option<Timestamp>,
}

/// `GET /api/rooms/{id}/account` and `POST /api/rooms/{id}/account` reply.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RoomAccountPage {
    /// The room id.
    pub room: RoomId,
    /// Active provider in this room (`claude`, `gemini`, ...).
    pub provider: String,
    /// Room's own account override id, or `None` when following the default.
    #[serde(default)]
    pub own: Option<String>,
    /// Workspace global default mode (`auto`, `pinned`, or `providerManaged`).
    pub default_mode: AccountMode,
    /// Workspace global pinned account id when `defaultMode` is `pinned`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_pin: Option<String>,
    /// Human-readable description of the default (`Auto (Max 1)` or `Max 2`).
    pub default_label: String,
    /// Current resolved account/provider badge for this room.
    pub current: RoomAccountBadge,
    /// Whether per-account selection is supported for this room's provider (`false` for Gemini ACP).
    #[serde(default)]
    pub selectable: bool,
    /// Provider status summary (shown when `!selectable` or for extra provider context).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider_info: Option<ProviderAccountInfo>,
    /// Available accounts with live usage meters (empty for non-selectable providers).
    #[serde(default)]
    pub accounts: Vec<RoomAccountOption>,
    /// Oldest or latest usage check timestamp across accounts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked: Option<Timestamp>,
}

/// `POST /api/rooms/{id}/account`: pin a room to an account id, or `null` to follow the default.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RoomAccountChange {
    /// Account id to pin for this room, or `None` to revert to the workspace default.
    pub account: Option<String>,
}

const fn default_true() -> bool {
    true
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn claude_badge_and_change_round_trip() {
        let badge = RoomAccountBadge {
            provider: "claude".to_owned(),
            mode: AccountMode::Pinned,
            own: true,
            account_id: Some("max-2".to_owned()),
            label: "Max 2".to_owned(),
            target_machine: None,
            used_5h: Some(58.0),
            resets_5h: Some("2026-11-30T20:15:00Z".into()),
            used_7d: Some(41.0),
            resets_7d: Some("2026-12-01T09:00:00Z".into()),
            limited_until: None,
            limited_why: None,
            available: true,
            fallback_label: None,
            checked: Some("2026-11-30T19:58:00Z".into()),
            provider_info: Some(ProviderAccountInfo {
                kind: "claude".to_owned(),
                label: "Max 2".to_owned(),
                plan: Some("max".to_owned()),
                auth_mode: Some("Subscription".to_owned()),
                status: ProviderStatus::Connected,
                note: None,
                supports_usage: true,
            }),
        };
        let value = serde_json::to_value(&badge).unwrap();
        assert_eq!(value["used5h"], json!(58.0));
        assert_eq!(value["used7d"], json!(41.0));
        assert_eq!(value["mode"], json!("pinned"));
        let decoded: RoomAccountBadge = serde_json::from_value(value).unwrap();
        assert_eq!(decoded, badge);

        let clear = RoomAccountChange { account: None };
        assert_eq!(
            serde_json::to_value(&clear).unwrap(),
            json!({ "account": null })
        );
    }

    #[test]
    fn gemini_badge_omits_usage_fields() {
        let badge = RoomAccountBadge {
            provider: "gemini".to_owned(),
            mode: AccountMode::ProviderManaged,
            own: false,
            account_id: None,
            label: "Google AI Ultra".to_owned(),
            target_machine: None,
            used_5h: None,
            resets_5h: None,
            used_7d: None,
            resets_7d: None,
            limited_until: None,
            limited_why: None,
            available: true,
            fallback_label: None,
            checked: None,
            provider_info: Some(ProviderAccountInfo {
                kind: "gemini".to_owned(),
                label: "Google AI Ultra".to_owned(),
                plan: Some("Google AI Ultra".to_owned()),
                auth_mode: Some("CLI session".to_owned()),
                status: ProviderStatus::Connected,
                note: Some("Quota is managed by Google.".to_owned()),
                supports_usage: false,
            }),
        };
        let value = serde_json::to_value(&badge).unwrap();
        assert!(value.get("used5h").is_none());
        assert!(value.get("used7d").is_none());
        assert_eq!(value["mode"], json!("providerManaged"));
    }
}
