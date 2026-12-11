//! The composer's model picker, as data: `GET /api/rooms/{id}/picker` and
//! `PUT /api/rooms/{id}/picker`.
//!
//! Three columns and a footer, all rendered from this page: a rail of the provider instances the
//! room can run on (with Favorites first), the chosen instance's models, the chosen model's
//! options (Claude's effort, an ACP agent's thinking level) and the access modes. No app keeps a
//! model or effort list of its own.
//!
//! A selection ([`ModelSelection`]) names an instance, a model, option values and an access
//! mode. The server checks every selection it is sent: an option value the model doesn't take
//! falls back to its default, and the mode is clamped to what the instance offers and the
//! owner's ceiling, so an app can never raise a room past it.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::{AccessMode, Choice, ProviderAuth, ProviderDriver};
use crate::open_enum::open_enum;
use crate::serde_util::is_false;

open_enum! {
    /// How a model option is picked.
    pub enum OptionKind {
        /// One of `choices`.
        Select = "select",
        /// On or off (`"true"`, `"false"`).
        Boolean = "boolean",
    }
}

open_enum! {
    /// What a model option is for.
    pub enum OptionRole {
        /// How hard the model thinks: its pane heading and the chip's suffix.
        Reasoning = "reasoning",
    }
}

/// An option a model takes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ModelOptionSpec {
    /// How it is picked.
    pub kind: OptionKind,
    /// Its id, as a selection names it.
    pub id: String,
    /// Its name, as the right pane's heading (`Effort`, `Thinking level`).
    pub label: String,
    /// What it is for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<OptionRole>,
    /// A select's values, least first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub choices: Vec<Choice>,
    /// Its value when none is picked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<String>,
}

/// A model an instance offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct PickerModel {
    /// Its id.
    pub id: String,
    /// Its name in words (`Claude Opus 5.5`).
    pub name: String,
    /// Its name without its family (`Opus 5.5`), for the chip.
    pub short_name: String,
    /// Whether the instance runs it when none is picked.
    #[serde(default)]
    #[cfg_attr(feature = "openapi", schema(required = true))]
    pub is_default: bool,
    /// The options it takes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<ModelOptionSpec>,
}

/// An access mode in the footer, and whether it can be picked for an instance.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ModeChoice {
    /// The mode.
    pub mode: AccessMode,
    /// Its name in words.
    pub label: String,
    /// Whether it can be picked.
    pub allowed: bool,
    /// Why not, when it can't.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

/// A provider instance in the rail.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct PickerInstance {
    /// Its id.
    pub id: String,
    /// Its driver.
    pub driver: ProviderDriver,
    /// The device it runs on.
    pub device: String,
    /// Its name in words.
    pub label: String,
    /// Its badge letters.
    pub initials: String,
    /// Its colour, `#rrggbb`; left out for a neutral badge.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub accent: Option<String>,
    /// Its login, as last looked at.
    pub auth: ProviderAuth,
    /// Whether the room can run on it now.
    pub available: bool,
    /// Why not, when it can't.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
    /// Its models, the default first.
    pub models: Vec<PickerModel>,
    /// The access modes, each with whether it can be picked on this instance.
    pub modes: Vec<ModeChoice>,
}

/// An instance's model, as a favourite names it.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct ModelKey {
    /// The instance's id.
    #[cfg_attr(feature = "validate", garde(length(min = 1, max = 64)))]
    pub instance_id: String,
    /// The model's id.
    #[cfg_attr(feature = "validate", garde(length(min = 1, max = 200)))]
    pub model: String,
}

/// An option's value in a selection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct OptionValue {
    /// The option's id.
    #[cfg_attr(feature = "validate", garde(length(min = 1, max = 64)))]
    pub id: String,
    /// Its value.
    #[cfg_attr(feature = "validate", garde(length(min = 1, max = 64)))]
    pub value: String,
}

/// What runs: an instance, one of its models, option values and an access mode.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct ModelSelection {
    /// The instance's id.
    #[cfg_attr(feature = "validate", garde(length(min = 1, max = 64)))]
    pub instance_id: String,
    /// The model's id.
    #[cfg_attr(feature = "validate", garde(length(min = 1, max = 200)))]
    pub model: String,
    /// Option values; one left out takes its default.
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(length(max = 16), dive))]
    pub options: Vec<OptionValue>,
    /// The access mode; left out: the most the instance and the ceiling allow.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub mode: Option<AccessMode>,
}

/// A failover pool entry exposed in the composer picker.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct PickerPool {
    /// Pool id.
    pub id: String,
    /// Pool label.
    pub label: String,
    /// Driver kind.
    pub driver: ProviderDriver,
    /// Continuation family shared by members.
    pub continuation_family: String,
    /// Optional device pin.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
    /// Ordered member instance ids.
    #[serde(default)]
    pub member_ids: Vec<String>,
    /// Currently active/selected eligible member id, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_instance_id: Option<String>,
}

/// Server-synced owner preferences shared across Desktop and Mobile (`GET/PUT /api/providers/preferences`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct ProviderPreferences {
    /// Owner's pinned favourite models, in display order (max 32).
    #[serde(default)]
    #[cfg_attr(feature = "validate", garde(length(max = 32), dive))]
    pub favorites: Vec<ModelKey>,
    /// Custom per-instance model order (`instanceId -> ordered model ids`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub model_order: BTreeMap<String, Vec<String>>,
    /// Models hidden from the picker across devices (max 128).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "validate", garde(length(max = 128), dive))]
    pub hidden_models: Vec<ModelKey>,
    /// Default chat model selection.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(dive))]
    pub default_chat: Option<ModelSelection>,
    /// Default background/task worker model selection.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(dive))]
    pub default_tasks: Option<ModelSelection>,
}

/// `GET /api/rooms/{id}/picker`: everything the composer's picker shows for a room.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct PickerPage {
    /// The instances the room can run on, enabled ones only: the server's, then each
    /// runner's, each in failover order.
    pub instances: Vec<PickerInstance>,
    /// Configured failover pools available in this room.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pools: Vec<PickerPool>,
    /// The owner's favourite models, shared by every device, in the order they were starred/arranged.
    #[serde(default)]
    pub favorites: Vec<ModelKey>,
    /// Custom per-instance model order (`instanceId -> ordered model ids`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub model_order: BTreeMap<String, Vec<String>>,
    /// Models hidden from the picker across devices.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub hidden_models: Vec<ModelKey>,
    /// What the room runs on now, already clamped; left out when nothing can run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selection: Option<ModelSelection>,
    /// The owner's ceiling for rooms: no mode above it can be picked.
    pub ceiling: AccessMode,
}

/// `PUT /api/rooms/{id}/picker`: each part given replaces the room's. Answered with the page.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[cfg_attr(feature = "validate", derive(garde::Validate))]
pub struct PickerChange {
    /// What the room runs on from its next message.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(dive))]
    pub selection: Option<ModelSelection>,
    /// The favourites, replacing the owner's (at most 32; the server refuses more).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(dive, custom(max_opt_favorites)))]
    pub favorites: Option<Vec<ModelKey>>,
    /// Custom per-instance model order (`instanceId -> ordered model ids`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub model_order: Option<BTreeMap<String, Vec<String>>>,
    /// Models hidden from the picker across devices (at most 128).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "validate", garde(dive, custom(max_opt_hidden)))]
    pub hidden_models: Option<Vec<ModelKey>>,
    /// When `true`, clears kept session/transcript continuity so the next turn starts afresh.
    #[serde(default, skip_serializing_if = "is_false")]
    #[cfg_attr(feature = "validate", garde(skip))]
    pub start_afresh: bool,
}

#[cfg(feature = "validate")]
#[expect(
    clippy::ref_option,
    clippy::trivially_copy_pass_by_ref,
    reason = "garde custom validator signature"
)]
fn max_opt_favorites(value: &Option<Vec<ModelKey>>, (): &()) -> garde::Result {
    if let Some(items) = value
        && items.len() > 32
    {
        return Err(garde::Error::new("at most 32 favorites"));
    }
    Ok(())
}

#[cfg(feature = "validate")]
#[expect(
    clippy::ref_option,
    clippy::trivially_copy_pass_by_ref,
    reason = "garde custom validator signature"
)]
fn max_opt_hidden(value: &Option<Vec<ModelKey>>, (): &()) -> garde::Result {
    if let Some(items) = value
        && items.len() > 128
    {
        return Err(garde::Error::new("at most 128 hidden models"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_selection_reads_and_writes_camel_case() {
        let wire = json!({
            "instanceId": "acp", "model": "gemini-4-neon",
            "options": [{ "id": "effort", "value": "medium" }], "mode": "auto-edits"
        });
        let s: ModelSelection = serde_json::from_value(wire.clone()).unwrap();
        assert_eq!(s.mode, Some(AccessMode::AutoEdits));
        assert_eq!(serde_json::to_value(&s).unwrap(), wire);
        let bare: ModelSelection =
            serde_json::from_value(json!({ "instanceId": "personal", "model": "claude-opus-5-5" }))
                .unwrap();
        assert!(bare.options.is_empty() && bare.mode.is_none());
    }

    #[test]
    fn a_model_option_reads_as_the_picker_renders_it() {
        let o: ModelOptionSpec = serde_json::from_value(json!({
            "kind": "select", "id": "effort", "label": "Thinking level", "role": "reasoning",
            "choices": [{ "value": "low", "label": "Low" }, { "value": "high", "label": "High" }],
            "default": "high"
        }))
        .unwrap();
        assert_eq!(o.role, Some(OptionRole::Reasoning));
        assert_eq!(o.choices.len(), 2);
    }
}
