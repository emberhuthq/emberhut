//! Typed `OpenApiRouter` HTTP endpoints mounted under `/api/plugins/focus/*`.

use axum::Json;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use emberhut_api::error::ErrorBody;
use emberhut_core::RoomId;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::dto::{
    FocusEdgeCreateRequest, FocusFrameActionRequest, FocusRoomStateResponse, FocusStateQuery,
    FocusStepMutationRequest, FocusSummaryResponse,
};
use crate::service::{FocusOpError, FocusService};

type RouteResult<T> = Result<Json<T>, (StatusCode, Json<ErrorBody>)>;

pub(crate) fn router(service: FocusService) -> OpenApiRouter<()> {
    OpenApiRouter::new()
        .routes(routes!(get_state))
        .routes(routes!(get_summary))
        .routes(routes!(post_frames))
        .routes(routes!(post_steps))
        .routes(routes!(post_edges))
        .with_state(service)
}

fn map_op_err(err: FocusOpError) -> (StatusCode, Json<ErrorBody>) {
    match err {
        FocusOpError::NotFound(msg) => (StatusCode::NOT_FOUND, Json(ErrorBody::new(msg))),
        FocusOpError::BadRequest(msg) => (StatusCode::BAD_REQUEST, Json(ErrorBody::new(msg))),
        FocusOpError::Internal(inner) => (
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

/// Active Focus Stack, return stack, dual DAG steps/edges, provisional candidates, and recent
/// scored signals for a room.
#[utoipa::path(
    get,
    path = "/state",
    tag = "focus",
    security(("bearer" = [])),
    params(FocusStateQuery),
    responses(
        (status = 200, description = "Room Focus stack and DAG state", body = FocusRoomStateResponse),
        (status = 400, description = "Invalid room parameter", body = ErrorBody),
        (status = 401, description = "Sign-in is enforced and there is no session", body = ErrorBody),
    )
)]
async fn get_state(
    State(service): State<FocusService>,
    Query(query): Query<FocusStateQuery>,
) -> RouteResult<FocusRoomStateResponse> {
    validate_dto(&query)?;
    let room = RoomId::new(query.room.unwrap_or(1));
    service.room_state(room).await.map(Json).map_err(map_op_err)
}

/// Workspace-wide Focus scopes, task frontiers, and plugin runtime metrics.
#[utoipa::path(
    get,
    path = "/summary",
    tag = "focus",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Cross-room Focus summary and task frontiers", body = FocusSummaryResponse),
        (status = 401, description = "Sign-in is enforced and there is no session", body = ErrorBody),
    )
)]
async fn get_summary(State(service): State<FocusService>) -> RouteResult<FocusSummaryResponse> {
    service.summary().await.map(Json).map_err(map_op_err)
}

/// Create, activate/push, suspend, complete, archive, pop, or promote/dismiss candidates on a
/// room's Focus stack.
#[utoipa::path(
    post,
    path = "/frames",
    tag = "focus",
    security(("bearer" = [])),
    request_body = FocusFrameActionRequest,
    responses(
        (status = 200, description = "Updated Focus stack and DAG state", body = FocusRoomStateResponse),
        (status = 400, description = "Invalid frame action or transition", body = ErrorBody),
        (status = 401, description = "Sign-in is enforced and there is no session", body = ErrorBody),
        (status = 404, description = "Target frame or candidate was not found", body = ErrorBody),
    )
)]
async fn post_frames(
    State(service): State<FocusService>,
    Json(body): Json<FocusFrameActionRequest>,
) -> RouteResult<FocusRoomStateResponse> {
    validate_dto(&body)?;
    service
        .apply_frame_action(body)
        .await
        .map(Json)
        .map_err(map_op_err)
}

/// Add or update a `FocusStep` inside a room's Focus DAG.
#[utoipa::path(
    post,
    path = "/steps",
    tag = "focus",
    security(("bearer" = [])),
    request_body = FocusStepMutationRequest,
    responses(
        (status = 200, description = "Updated Focus stack and DAG state", body = FocusRoomStateResponse),
        (status = 400, description = "Invalid step mutation", body = ErrorBody),
        (status = 401, description = "Sign-in is enforced and there is no session", body = ErrorBody),
        (status = 404, description = "Owning frame or target step was not found", body = ErrorBody),
    )
)]
async fn post_steps(
    State(service): State<FocusService>,
    Json(body): Json<FocusStepMutationRequest>,
) -> RouteResult<FocusRoomStateResponse> {
    validate_dto(&body)?;
    service
        .apply_step_mutation(body)
        .await
        .map(Json)
        .map_err(map_op_err)
}

/// Link two Focus frames or steps via a `Precedence` or `Dominance` DAG edge, rejecting cycles
/// deterministically.
#[utoipa::path(
    post,
    path = "/edges",
    tag = "focus",
    security(("bearer" = [])),
    request_body = FocusEdgeCreateRequest,
    responses(
        (status = 200, description = "Updated Focus stack and DAG state", body = FocusRoomStateResponse),
        (status = 400, description = "Invalid edge or DAG cycle detected", body = ErrorBody),
        (status = 401, description = "Sign-in is enforced and there is no session", body = ErrorBody),
        (status = 404, description = "Referenced frame or step node was not found", body = ErrorBody),
    )
)]
async fn post_edges(
    State(service): State<FocusService>,
    Json(body): Json<FocusEdgeCreateRequest>,
) -> RouteResult<FocusRoomStateResponse> {
    validate_dto(&body)?;
    service.add_edge(body).await.map(Json).map_err(map_op_err)
}
