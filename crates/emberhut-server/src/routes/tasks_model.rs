//! `GET /api/tasks-model` and `POST /api/tasks-model`: the model the runners' coding sessions
//! run on when neither the session nor its task names one, and changing it.

use axum::Json;
use axum::extract::State;
use emberhut_api::error::ErrorBody;
use emberhut_api::tasks_model::{TasksModel, TasksModelChange};

use crate::app::AppState;
use crate::extract::{JsonBody, Viewer};

use super::ember_model::ModelFailure;

/// The tasks' model: the default (none: each runner's own) and the models that can be chosen.
#[utoipa::path(
    get,
    path = "/api/tasks-model",
    tag = "tasks",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "The tasks' model", body = TasksModel),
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
) -> Result<Json<TasksModel>, ModelFailure> {
    Ok(Json(app.tasks_models().view().await?))
}

/// Changes the tasks' model (`{ "choice": {...} }`; `"choice": null` goes back to each runner's
/// own default). It applies to the next session opened.
#[utoipa::path(
    post,
    path = "/api/tasks-model",
    tag = "tasks",
    security(("bearer" = [])),
    request_body = TasksModelChange,
    responses(
        (status = 200, description = "Changed: the model as it is now", body = TasksModel),
        (
            status = 400,
            description = "A model that can't be chosen, or a body that isn't `{ choice }` \
                (`{ ok: false, error }`)",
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
) -> Result<Json<TasksModel>, ModelFailure> {
    let change: TasksModelChange = serde_json::from_value(body).map_err(|_| {
        ModelFailure::Refused("The body must be { choice: { provider, model } | null }".to_owned())
    })?;
    Ok(Json(app.tasks_models().set(&change).await?))
}
