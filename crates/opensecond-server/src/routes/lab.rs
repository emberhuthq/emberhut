//! The Lab (developer mode): `GET /api/lab/trace`, `GET`/`POST /api/lab/labels`,
//! `GET /api/lab/scoreboard` and `POST /api/lab/replay`. Reads are the gates' own receipts;
//! the only write is a label.

use axum::Json;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use opensecond_api::error::ErrorBody;
use opensecond_api::lab::{
    LabLabel, LabLabelRequest, LabLabels, LabReplay, LabReplayRequest, LabScoreboard, LabTrace,
    LabTraceQuery, LabWindowQuery,
};

use crate::app::AppState;
use crate::error::ApiError;
use crate::extract::{JsonBody, SignedIn, Viewer};
use crate::services::lab::LabError;

fn failed(error: &LabError) -> Response {
    match error {
        LabError::Invalid(why) => {
            (StatusCode::BAD_REQUEST, Json(ErrorBody::new(why.clone()))).into_response()
        }
        LabError::Db(cause) => {
            tracing::error!(error = %cause, "the lab could not read the receipts");
            ApiError::Internal.into_response()
        }
    }
}

/// The gates' receipts in the window (Perceive's decisions, Focus's routings, Beliefs'
/// withdrawals), newest first, each with the numbers behind it and its label.
#[utoipa::path(
    get,
    path = "/api/lab/trace",
    tag = "lab",
    security(("bearer" = [])),
    params(LabTraceQuery),
    responses(
        (status = 200, description = "The receipts and the thresholds in effect", body = LabTrace),
        (status = 401, description = "Sign-in is enforced and there is no session", body = ErrorBody),
    )
)]
pub(super) async fn trace(
    State(app): State<AppState>,
    _viewer: Viewer,
    Query(query): Query<LabTraceQuery>,
) -> Response {
    match app.lab().trace(&query, app.clock().now()).await {
        Ok(trace) => Json::<LabTrace>(trace).into_response(),
        Err(error) => failed(&LabError::Db(error)),
    }
}

/// Every label the owner gave, newest first.
#[utoipa::path(
    get,
    path = "/api/lab/labels",
    tag = "lab",
    security(("bearer" = [])),
    responses(
        (status = 200, description = "The labels", body = LabLabels),
        (status = 401, description = "Sign-in is enforced and there is no session", body = ErrorBody),
    )
)]
pub(super) async fn labels(State(app): State<AppState>, _viewer: Viewer) -> Response {
    match app.lab().labels().await {
        Ok(labels) => Json::<LabLabels>(labels).into_response(),
        Err(error) => failed(&LabError::Db(error)),
    }
}

/// Keeps the owner's verdict on a receipt; labeling it again replaces the verdict.
#[utoipa::path(
    post,
    path = "/api/lab/labels",
    tag = "lab",
    security(("bearer" = [])),
    request_body = LabLabelRequest,
    responses(
        (status = 200, description = "The label, kept", body = LabLabel),
        (status = 400, description = "Not a receipt id, a verdict, or a short enough note", body = ErrorBody),
        (status = 401, description = "No signed-in device", body = ErrorBody),
    )
)]
pub(super) async fn label(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    body: Result<JsonBody, crate::extract::Invalid>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let JsonBody(value) = match body {
        Ok(body) => body,
        Err(error) => return ApiError::Invalid(error).into_response(),
    };
    let Ok(request) = serde_json::from_value::<LabLabelRequest>(value) else {
        return failed(&LabError::Invalid(
            "The body must be { receiptId, verdict, note? }".to_owned(),
        ));
    };
    match app.lab().label(&request, app.clock().now()).await {
        Ok(label) => Json::<LabLabel>(label).into_response(),
        Err(error) => failed(&error),
    }
}

/// The window measured: each gate's counts, the owner's labels, and the gates against an
/// equal-budget random pick from the same candidates.
#[utoipa::path(
    get,
    path = "/api/lab/scoreboard",
    tag = "lab",
    security(("bearer" = [])),
    params(LabWindowQuery),
    responses(
        (status = 200, description = "The scoreboard", body = LabScoreboard),
        (status = 401, description = "Sign-in is enforced and there is no session", body = ErrorBody),
    )
)]
pub(super) async fn scoreboard(
    State(app): State<AppState>,
    _viewer: Viewer,
    Query(query): Query<LabWindowQuery>,
) -> Response {
    match app.lab().scoreboard(query.days, app.clock().now()).await {
        Ok(board) => Json::<LabScoreboard>(board).into_response(),
        Err(error) => failed(&LabError::Db(error)),
    }
}

/// The window's Perceive decisions and Focus routings decided again under candidate
/// thresholds, side by side with what was decided. Nothing live changes.
#[utoipa::path(
    post,
    path = "/api/lab/replay",
    tag = "lab",
    security(("bearer" = [])),
    request_body = LabReplayRequest,
    responses(
        (status = 200, description = "Before and after", body = LabReplay),
        (status = 400, description = "Thresholds out of range", body = ErrorBody),
        (status = 401, description = "No signed-in device", body = ErrorBody),
    )
)]
pub(super) async fn replay(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    body: Result<JsonBody, crate::extract::Invalid>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let JsonBody(value) = match body {
        Ok(body) => body,
        Err(error) => return ApiError::Invalid(error).into_response(),
    };
    let Ok(request) = serde_json::from_value::<LabReplayRequest>(value) else {
        return failed(&LabError::Invalid(
            "The body must be candidate thresholds: { tauLow?, tauHigh?, minMutationMargin?, \
             stickinessKappa?, attachThreshold?, minMargin?, newTopicThreshold?, days? }"
                .to_owned(),
        ));
    };
    match app.lab().replay(&request, app.clock().now()).await {
        Ok(replay) => Json::<LabReplay>(replay).into_response(),
        Err(error) => failed(&error),
    }
}
