//! Typed `OpenApiRouter` HTTP endpoints mounted under `/api/plugins/parties/*`.

use axum::Json;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use emberhut_api::error::ErrorBody;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::dto::{
    PartiesActivityQuery, PartiesActivityResponse, PartiesConfigUpdateRequest, PartiesConfigView,
    PartiesSummaryResponse, PartyPresetActionRequest,
};
use crate::service::{PartiesOpError, PartiesPluginService};

type RouteResult<T> = Result<Json<T>, (StatusCode, Json<ErrorBody>)>;

pub(crate) fn router(service: PartiesPluginService) -> OpenApiRouter<()> {
    OpenApiRouter::new()
        .routes(routes!(get_summary))
        .routes(routes!(post_config))
        .routes(routes!(post_presets))
        .routes(routes!(get_activity))
        .with_state(service)
}

fn map_op_err(err: PartiesOpError) -> (StatusCode, Json<ErrorBody>) {
    match err {
        PartiesOpError::NotFound(msg) => (StatusCode::NOT_FOUND, Json(ErrorBody::new(msg))),
        PartiesOpError::BadRequest(msg) => (StatusCode::BAD_REQUEST, Json(ErrorBody::new(msg))),
        PartiesOpError::Internal(inner) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ErrorBody::new(inner.to_string())),
        ),
    }
}

fn validate_dto<T: garde::Validate<Context = ()>>(
    value: &T,
) -> Result<(), (StatusCode, Json<ErrorBody>)> {
    value.validate().map_err(|report| {
        let msg = report
            .iter()
            .map(|(path, err)| format!("{path}: {err}"))
            .collect::<Vec<_>>()
            .join("; ");
        (StatusCode::BAD_REQUEST, Json(ErrorBody::new(msg)))
    })
}

/// Workspace-wide Parties status, active party telemetry, default caps, custom persona presets,
/// and recent party lifecycle events.
#[utoipa::path(
    get,
    path = "/summary",
    tag = "parties-plugin",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Parties plugin status and summary", body = PartiesSummaryResponse),
        (status = 401, description = "Sign-in is enforced and there is no session", body = ErrorBody),
    )
)]
async fn get_summary(
    State(service): State<PartiesPluginService>,
) -> RouteResult<PartiesSummaryResponse> {
    service.summary().await.map(Json).map_err(map_op_err)
}

/// Update Parties plugin turn-context injection and default party caps/model.
#[utoipa::path(
    post,
    path = "/config",
    tag = "parties-plugin",
    security(("bearer" = [])),
    request_body = PartiesConfigUpdateRequest,
    responses(
        (status = 200, description = "Updated Parties configuration", body = PartiesConfigView),
        (status = 400, description = "Invalid configuration values", body = ErrorBody),
        (status = 401, description = "Sign-in is enforced and there is no session", body = ErrorBody),
    )
)]
async fn post_config(
    State(service): State<PartiesPluginService>,
    Json(body): Json<PartiesConfigUpdateRequest>,
) -> RouteResult<PartiesConfigView> {
    validate_dto(&body)?;
    service
        .update_config(body)
        .await
        .map(Json)
        .map_err(map_op_err)
}

/// Create, update, or delete a saved custom persona preset.
#[utoipa::path(
    post,
    path = "/presets",
    tag = "parties-plugin",
    security(("bearer" = [])),
    request_body = PartyPresetActionRequest,
    responses(
        (status = 200, description = "Updated Parties summary after preset mutation", body = PartiesSummaryResponse),
        (status = 400, description = "Invalid preset payload or action", body = ErrorBody),
        (status = 401, description = "Sign-in is enforced and there is no session", body = ErrorBody),
        (status = 404, description = "Target persona preset not found", body = ErrorBody),
    )
)]
async fn post_presets(
    State(service): State<PartiesPluginService>,
    Json(body): Json<PartyPresetActionRequest>,
) -> RouteResult<PartiesSummaryResponse> {
    validate_dto(&body)?;
    service
        .mutate_preset(body)
        .await
        .map(Json)
        .map_err(map_op_err)
}

/// Inspect persisted party lifecycle activity rows.
#[utoipa::path(
    get,
    path = "/activity",
    tag = "parties-plugin",
    security(("bearer" = [])),
    params(PartiesActivityQuery),
    responses(
        (status = 200, description = "Persisted party activity log", body = PartiesActivityResponse),
        (status = 400, description = "Invalid query parameter", body = ErrorBody),
        (status = 401, description = "Sign-in is enforced and there is no session", body = ErrorBody),
    )
)]
async fn get_activity(
    State(service): State<PartiesPluginService>,
    Query(query): Query<PartiesActivityQuery>,
) -> RouteResult<PartiesActivityResponse> {
    validate_dto(&query)?;
    service
        .list_activity(query)
        .await
        .map(Json)
        .map_err(map_op_err)
}
