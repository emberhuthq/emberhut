//! `/api/pools`: unified failover pools (`GET`, `POST`, `PUT`, `DELETE`) and structured failover
//! history (`GET /api/pools/failover-history`). All endpoints require a signed-in device in
//! either auth mode.

use axum::Json;
use axum::extract::rejection::{PathRejection, QueryRejection};
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use garde::Validate as _;
use opensecond_api::error::ErrorBody;
use opensecond_api::pools::{
    FailoverHistoryPage, FailoverHistoryQuery, PoolView, PoolWrite, PoolsPage,
};

use crate::app::AppState;
use crate::error::ApiError;
use crate::extract::{Invalid, SignedIn, Valid};
use crate::services::pools::PoolServiceError;

/// Lists all configured failover pools with live member availability and quota usage, plus any
/// unreachable runners.
#[utoipa::path(
    get,
    path = "/api/pools",
    tag = "pools",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "Configured failover pools", body = PoolsPage),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
    )
)]
pub(super) async fn list(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    match app.pools().list().await {
        Ok(page) => Json(page).into_response(),
        Err(error) => failure(&error),
    }
}

/// Creates a new failover pool across instances sharing a `continuationFamily`.
#[utoipa::path(
    post,
    path = "/api/pools",
    tag = "pools",
    security(("bearer" = [])),
    request_body = PoolWrite,
    responses(
        (status = 201, description = "Created failover pool", body = PoolView),
        (status = 400, description = "Invalid pool policy, incompatible continuation family, duplicate member, or device mismatch", body = ErrorBody),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "Referenced member provider instance was not found", body = ErrorBody),
        (status = 409, description = "A pool with this id already exists", body = ErrorBody),
    )
)]
pub(super) async fn create(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    body: Result<Valid<PoolWrite>, Invalid>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let write = match body {
        Ok(Valid(write)) => write,
        Err(error) => return error.into_response(),
    };
    match app.pools().create(&write).await {
        Ok(pool) => (StatusCode::CREATED, Json(pool)).into_response(),
        Err(error) => failure(&error),
    }
}

/// Fetches a single failover pool by id with live member availability and quota meters.
#[utoipa::path(
    get,
    path = "/api/pools/{id}",
    tag = "pools",
    security(("bearer" = [])),
    params(("id" = String, Path, description = "Failover pool id")),
    responses(
        (status = 200, description = "Failover pool", body = PoolView),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "No such failover pool", body = ErrorBody),
    )
)]
pub(super) async fn get(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    path: Result<Path<String>, PathRejection>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let Ok(Path(id)) = path else {
        return refusal(StatusCode::NOT_FOUND, "No such route.");
    };
    match app.pools().get(&id).await {
        Ok(pool) => Json(pool).into_response(),
        Err(error) => failure(&error),
    }
}

/// Updates an existing failover pool policy, preserving live cooldowns and synchronizing member
/// policy fields to runners.
#[utoipa::path(
    put,
    path = "/api/pools/{id}",
    tag = "pools",
    security(("bearer" = [])),
    params(("id" = String, Path, description = "Failover pool id")),
    request_body = PoolWrite,
    responses(
        (status = 200, description = "Updated failover pool", body = PoolView),
        (status = 400, description = "Invalid pool policy, incompatible continuation family, duplicate member, or device mismatch", body = ErrorBody),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "No such failover pool or missing member provider instance", body = ErrorBody),
    )
)]
pub(super) async fn update(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    path: Result<Path<String>, PathRejection>,
    body: Result<Valid<PoolWrite>, Invalid>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let Ok(Path(id)) = path else {
        return refusal(StatusCode::NOT_FOUND, "No such route.");
    };
    let write = match body {
        Ok(Valid(write)) => write,
        Err(error) => return error.into_response(),
    };
    match app.pools().update(&id, &write).await {
        Ok(pool) => Json(pool).into_response(),
        Err(error) => failure(&error),
    }
}

/// Deletes a failover pool by id.
#[utoipa::path(
    delete,
    path = "/api/pools/{id}",
    tag = "pools",
    security(("bearer" = [])),
    params(("id" = String, Path, description = "Failover pool id")),
    responses(
        (status = 204, description = "Deleted failover pool"),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "No such failover pool", body = ErrorBody),
    )
)]
pub(super) async fn delete(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    path: Result<Path<String>, PathRejection>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let Ok(Path(id)) = path else {
        return refusal(StatusCode::NOT_FOUND, "No such route.");
    };
    match app.pools().delete(&id).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(error) => failure(&error),
    }
}

/// Queries structured failover and manual reset history with optional pool, instance, device,
/// room, limit, and cursor pagination filters.
#[utoipa::path(
    get,
    path = "/api/pools/failover-history",
    tag = "pools",
    security(("bearer" = [])),
    params(FailoverHistoryQuery),
    responses(
        (status = 200, description = "Failover history events, newest first", body = FailoverHistoryPage),
        (status = 400, description = "Invalid query parameters", body = ErrorBody),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
    )
)]
pub(super) async fn failover_history(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    query: Result<Query<FailoverHistoryQuery>, QueryRejection>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let Ok(Query(query)) = query else {
        return refusal(
            StatusCode::BAD_REQUEST,
            "Invalid failover history query parameters.",
        );
    };
    if let Err(report) = query.validate() {
        return Invalid::Rules(report).into_response();
    }
    match app.pools().history(&query).await {
        Ok(page) => Json(page).into_response(),
        Err(error) => failure(&error),
    }
}

fn failure(error: &PoolServiceError) -> Response {
    let status = match error {
        PoolServiceError::Validation(_) => StatusCode::BAD_REQUEST,
        PoolServiceError::Conflict(_) => StatusCode::CONFLICT,
        PoolServiceError::NotFound(_) => StatusCode::NOT_FOUND,
        PoolServiceError::Database(err) => {
            tracing::error!(error = %err, "failover pool request failed");
            return refusal(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Something went wrong on the server.",
            );
        }
    };
    refusal(status, &error.to_string())
}

fn refusal(status: StatusCode, error: &str) -> Response {
    (
        status,
        Json(ErrorBody {
            ok: Some(false),
            ..ErrorBody::new(error)
        }),
    )
        .into_response()
}
