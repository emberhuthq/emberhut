//! `GET /api/ember/model` and `POST /api/ember/model`: the ember's model, the default and each
//! room's, and changing either.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use emberhut_api::ember_model::{EmberModel, EmberModelChange};
use emberhut_api::error::ErrorBody;

use crate::app::AppState;
use crate::error::ApiError;
use crate::extract::{JsonBody, Viewer};
use crate::services::ember_model::ModelError;

use super::theme::fault;

/// The ember's model: the default, the models that can be chosen (each with whether it can
/// answer now), and every room's.
#[utoipa::path(
    get,
    path = "/api/ember/model",
    tag = "ember",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "The ember's model", body = EmberModel),
        (status = 503, description = "No model is configured on this server", body = ErrorBody),
        (
            status = 401,
            description = "Sign-in is enforced and there is no session",
            body = ErrorBody
        ),
    )
)]
pub(super) async fn model(
    State(app): State<AppState>,
    _viewer: Viewer,
) -> Result<Json<EmberModel>, ModelFailure> {
    Ok(Json(app.ember_models().view().await?))
}

/// Changes the default (`{ "choice": {...} }`) or a room's own model (`{ "room": 3, "choice":
/// {...} }`; `"choice": null` puts the room back on the default). It applies from the room's
/// next message, and each room whose model changes gets an event line saying which answers now.
#[utoipa::path(
    post,
    path = "/api/ember/model",
    tag = "ember",
    security(("bearer" = [])),
    request_body = EmberModelChange,
    responses(
        (status = 200, description = "Changed: the model as it is now", body = EmberModel),
        (
            status = 400,
            description = "A model or account that can't be chosen, a room that doesn't exist, \
                or a body that isn't `{ room?, choice }` (`{ ok: false, error }`)",
            body = ErrorBody
        ),
        (status = 413, description = "The body is over the server's limit", body = ErrorBody),
        (
            status = 401,
            description = "Sign-in is enforced and there is no session",
            body = ErrorBody
        ),
    )
)]
pub(super) async fn set_model(
    State(app): State<AppState>,
    _viewer: Viewer,
    JsonBody(body): JsonBody,
) -> Result<Json<EmberModel>, ModelFailure> {
    let change: EmberModelChange = serde_json::from_value(body).map_err(|_| {
        ModelFailure::Refused(
            "The body must be { room?, choice: { provider, model, account? } | null }".to_owned(),
        )
    })?;
    Ok(Json(app.ember_models().set(&change).await?))
}

/// A model not read or changed.
#[derive(Debug)]
pub(super) enum ModelFailure {
    Refused(String),
    Nothing,
    Api(ApiError),
}

impl From<ModelError> for ModelFailure {
    fn from(error: ModelError) -> Self {
        match error {
            ModelError::Database(error) => Self::Api(fault(error)),
            ModelError::Nothing => Self::Nothing,
            refused => Self::Refused(refused.to_string()),
        }
    }
}

impl IntoResponse for ModelFailure {
    fn into_response(self) -> Response {
        match self {
            Self::Refused(error) => (
                StatusCode::BAD_REQUEST,
                Json(ErrorBody {
                    ok: Some(false),
                    ..ErrorBody::new(error)
                }),
            )
                .into_response(),
            Self::Nothing => (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(ErrorBody::new("No model is configured on this server")),
            )
                .into_response(),
            Self::Api(error) => error.into_response(),
        }
    }
}
