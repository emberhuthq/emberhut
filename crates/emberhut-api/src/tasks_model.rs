//! The tasks' model: what the runners' coding sessions run on when neither the session nor its
//! task names a model, separate from the ember's ([`crate::ember_model`]). `GET
//! /api/tasks-model` gives it and the models that can be chosen; `POST /api/tasks-model`
//! changes it (`choice: null`: back to each runner's own default). A Gemini model runs on the
//! runner's ACP agent (`agy acp`), with no Claude account; a Claude model on Claude Code.

use serde::{Deserialize, Serialize};

use crate::ember_model::{ModelChoice, ModelOption};

/// `GET /api/tasks-model` (and `POST`'s answer).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct TasksModel {
    /// The model of every session that names none; none: each runner's own default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default: Option<ModelChoice>,
    /// The default's name for people ("Each runner's default" when there is none).
    pub label: String,
    /// The models that can be chosen.
    pub options: Vec<ModelOption>,
}

/// `POST /api/tasks-model`: a new default; `choice: null` goes back to each runner's own. A
/// choice that isn't one of the options is refused with 400.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "openapi", derive(utoipa::ToSchema))]
pub struct TasksModelChange {
    /// The model; `null`: each runner's own default.
    pub choice: Option<ModelChoice>,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::ember_model::Provider;

    #[test]
    fn a_change_and_the_model_read_and_write_as_the_api_says() {
        let change: TasksModelChange = serde_json::from_value(json!({
            "choice": { "provider": "gemini", "model": "gemini-pro-orchestrator-neon" },
        }))
        .unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(change.choice.map(|c| c.provider), Some(Provider::Gemini));
        let back: TasksModelChange = serde_json::from_value(json!({ "choice": null }))
            .unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(back.choice, None);
        let unset = TasksModel {
            default: None,
            label: "Each runner's default".to_owned(),
            options: Vec::new(),
        };
        assert_eq!(
            serde_json::to_value(&unset).unwrap_or_default(),
            json!({ "label": "Each runner's default", "options": [] })
        );
    }
}
