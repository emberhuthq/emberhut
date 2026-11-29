//! The ember's model: what thinks for the ember in every room (the default), and a room's own
//! choice over it. `GET /api/ember/model` gives the default, each room's choice and the models
//! that can be chosen; `POST /api/ember/model` changes the default or one room's. A change
//! applies from the room's next message, with no restart: the room's history and memory stay,
//! and the room gets an event line saying which model answers from then on. The state carries
//! the open room's model as `emberModel`, for the room's header.

use serde::{Deserialize, Serialize};

use crate::ids::RoomId;

/// Who runs a model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    /// Claude, on the server's Claude accounts.
    Claude,
    /// Gemini, on the owner's Google plan.
    Gemini,
}

impl Provider {
    /// Its name as the API writes it.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Gemini => "gemini",
        }
    }
}

/// A model to think with: its provider, the model's id, and the account or plan it runs on
/// (none: the provider's usual one).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ModelChoice {
    /// Who runs it.
    pub provider: Provider,
    /// The model's id, one of the options' (`claude-opus-5-5`, `gemini-pro-orchestrator-neon`).
    pub model: String,
    /// The account or plan, one of the option's `accounts`; none: the provider's usual one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
}

/// A model that can be chosen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ModelOption {
    /// Who runs it.
    pub provider: Provider,
    /// The model's id.
    pub model: String,
    /// Its name for people ("Claude Opus 5.5", "Gemini Neon").
    pub label: String,
    /// The accounts or plans it can run on, in the order they are tried.
    #[serde(default)]
    pub accounts: Vec<String>,
    /// Whether it can answer now.
    pub available: bool,
    /// Why not, in one plain line, when it can't ("Its plan's limit was reached").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
}

/// One room's model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct RoomModel {
    /// The room.
    pub room: RoomId,
    /// Its name.
    pub name: String,
    /// The room's own choice; none: the default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub own: Option<ModelChoice>,
    /// What answers in it now (its own choice, or the default).
    pub current: ModelChoice,
    /// That model's name for people.
    pub label: String,
}

/// `GET /api/ember/model` (and `POST`'s answer): the default, the models to choose from, and
/// every room's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct EmberModel {
    /// The model of every room without one of its own.
    pub default: ModelChoice,
    /// The default's name for people.
    pub label: String,
    /// The models that can be chosen.
    pub options: Vec<ModelOption>,
    /// Every room's, in the rooms' order.
    pub rooms: Vec<RoomModel>,
}

/// `POST /api/ember/model`: a new default (no `room`), or a room's own choice; a room with
/// `choice: null` goes back to the default. A choice that isn't one of the options is refused
/// with 400.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct EmberModelChange {
    /// The room; none: the default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub room: Option<RoomId>,
    /// The model; `null` with a room: back to the default (refused without one).
    pub choice: Option<ModelChoice>,
}

/// The open room's model, as its header shows it (the state's `emberModel`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct ModelBadge {
    /// Who runs it.
    pub provider: Provider,
    /// The model's id.
    pub model: String,
    /// Its name for people.
    pub label: String,
    /// The room chose it; `false`: the default.
    pub own: bool,
    /// Whether it can answer now.
    pub available: bool,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_change_and_a_model_read_and_write_as_the_api_says() {
        let change: EmberModelChange = serde_json::from_value(json!({
            "room": 3, "choice": { "provider": "gemini", "model": "gemini-pro-orchestrator-neon" },
        }))
        .unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(change.room, Some(RoomId::new(3)));
        assert_eq!(
            change.choice.as_ref().map(|c| c.provider),
            Some(Provider::Gemini)
        );
        let back: EmberModelChange = serde_json::from_value(json!({ "room": 3, "choice": null }))
            .unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(back.choice, None);
        let badge = ModelBadge {
            provider: Provider::Claude,
            model: "claude-opus-5-5".to_owned(),
            label: "Claude Opus 5.5".to_owned(),
            own: false,
            available: true,
        };
        assert_eq!(
            serde_json::to_value(&badge).unwrap_or_default(),
            json!({ "provider": "claude", "model": "claude-opus-5-5", "label": "Claude Opus 5.5",
                "own": false, "available": true })
        );
    }
}
