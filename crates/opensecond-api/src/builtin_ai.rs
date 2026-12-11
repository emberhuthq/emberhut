//! Built-in AI & Privacy: one setting for how the built-in services (Focus, Memory, guided
//! setup) run their model calls. `GET /api/settings/builtin-ai` reads it,
//! `PUT /api/settings/builtin-ai` changes it and `POST /api/settings/builtin-ai/test` tries a
//! choice on a sample message.

use serde::{Deserialize, Serialize};

/// How the built-in services run their model calls.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "snake_case")]
pub enum BuiltinAiMode {
    /// Ember Lite, included, stateless and keeping nothing (the default).
    #[default]
    EmberLite,
    /// A model on the owner's own device; nothing is sent out.
    Local,
    /// The owner's own chat completions address, model and key.
    Custom,
    /// No background model calls: Focus follows task plans and pins only.
    Off,
}

/// `GET /api/settings/builtin-ai` (and `PUT`'s answer).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
#[expect(
    clippy::struct_excessive_bools,
    reason = "a wire view: each flag is a separate fact the apps show"
)]
pub struct BuiltinAiView {
    /// The owner's choice.
    pub mode: BuiltinAiMode,
    /// What runs now (`off` while Ember Lite waits for a sign-in and nothing else can run).
    pub in_effect: BuiltinAiMode,
    /// Why the choice isn't what runs now, in plain words.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
    /// Where Ember Lite is reached.
    pub lite_url: String,
    /// Whether a fresh sign-in for Ember Lite is held (in memory only).
    pub signed_in: bool,
    /// Whether the on-device model is calibrated and reads messages.
    pub local_ready: bool,
    /// The custom address.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_url: Option<String>,
    /// The model asked for there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_model: Option<String>,
    /// Whether a key for it is saved (never sent back).
    pub custom_key_saved: bool,
    /// Whether the server was started with a model of its own (`--focus-extractor-url`).
    pub set_by_server: bool,
}

/// `PUT /api/settings/builtin-ai` (and `POST .../test`'s optional body).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
pub struct BuiltinAiUpdate {
    /// The new choice.
    pub mode: BuiltinAiMode,
    /// The custom address (`https://host/v1`; `/chat/completions` is added).
    #[serde(default)]
    pub custom_url: Option<String>,
    /// The model to ask for there.
    #[serde(default)]
    pub custom_model: Option<String>,
    /// A key for it, kept as a secret (write-only).
    #[serde(default)]
    pub custom_key: Option<String>,
    /// Forget the saved key.
    #[serde(default)]
    pub clear_custom_key: bool,
}

/// `POST /api/settings/builtin-ai/test`: whether the choice reads a sample message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
#[serde(rename_all = "camelCase")]
pub struct BuiltinAiTestResult {
    /// It worked.
    pub ok: bool,
    /// The choice tried.
    pub mode: BuiltinAiMode,
    /// What happened, in one plain sentence.
    pub message: String,
    /// How long the reading took.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub latency_ms: Option<u64>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wire_names() {
        assert_eq!(
            serde_json::to_string(&BuiltinAiMode::EmberLite).unwrap(),
            r#""ember_lite""#
        );
        let update: BuiltinAiUpdate = serde_json::from_str(r#"{"mode":"off"}"#).unwrap();
        assert_eq!(update.mode, BuiltinAiMode::Off);
        assert!(!update.clear_custom_key);
    }
}
