//! `POST /api/messages/{id}/branch` and `POST /api/rooms/{id}/steer`: branching messages into
//! task threads and steering task thread workers/sessions directly from the composer.

use axum::Json;
use axum::extract::rejection::PathRejection;
use axum::extract::{Path, State};
use opensecond_api::error::ErrorBody;
use opensecond_api::task_thread::{
    BranchTaskReply, BranchTaskRequest, ThreadSteerReply, ThreadSteerRequest,
};
use opensecond_core::{MessageId, RoomId};

use crate::app::AppState;
use crate::convert::message_from_api;
use crate::error::ApiError;
use crate::extract::{Invalid, JsonBody, SignedIn, Valid};
use crate::services::task_threads::TaskThreadError;

/// Branches a room message into a new task and its anchored task thread in one atomic transaction.
#[utoipa::path(
    post,
    path = "/api/messages/{id}/branch",
    tag = "tasks",
    security(("bearer" = [])),
    params(("id" = i64, Path, description = "The message's id")),
    request_body = BranchTaskRequest,
    responses(
        (status = 200, description = "Branched task and anchored thread", body = BranchTaskReply),
        (status = 400, description = "Invalid message id, family room, unknown model, or malformed body", body = ErrorBody),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "No such message", body = ErrorBody),
    )
)]
pub(super) async fn branch(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    path: Result<Path<i64>, PathRejection>,
    body: Result<JsonBody, Invalid>,
) -> Result<Json<BranchTaskReply>, ApiError> {
    SignedIn::acting(device)?;
    let Path(raw_id) = path
        .map_err(|_| TaskThreadError::Refused("Message id must be a positive number".to_owned()))?;
    if raw_id <= 0 {
        return Err(
            TaskThreadError::Refused("Message id must be a positive number".to_owned()).into(),
        );
    }
    let JsonBody(value) = body?;
    let Valid(req) = Valid::<BranchTaskRequest>::check(value)?;
    Ok(Json(
        app.task_threads()
            .branch_message(MessageId::new(raw_id), req)
            .await?,
    ))
}

/// Sends a steering message from a task thread's composer straight to its worker or linked
/// runner session.
#[utoipa::path(
    post,
    path = "/api/rooms/{id}/steer",
    tag = "talk",
    security(("bearer" = [])),
    params(("id" = i64, Path, description = "The task thread room's id")),
    request_body = ThreadSteerRequest,
    responses(
        (status = 200, description = "Delivered to the task's worker or session", body = ThreadSteerReply),
        (status = 400, description = "Invalid room id, not a task thread, blank text without files, or malformed body", body = ErrorBody),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "No such room", body = ErrorBody),
    )
)]
pub(super) async fn steer(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    path: Result<Path<i64>, PathRejection>,
    body: Result<JsonBody, Invalid>,
) -> Result<Json<ThreadSteerReply>, ApiError> {
    SignedIn::acting(device)?;
    let Path(raw_id) =
        path.map_err(|_| TaskThreadError::Refused("Room id must be a positive number".to_owned()))?;
    if raw_id <= 0 {
        return Err(
            TaskThreadError::Refused("Room id must be a positive number".to_owned()).into(),
        );
    }
    let JsonBody(value) = body?;
    let Valid(req) = Valid::<ThreadSteerRequest>::check(value)?;
    let files = app.uploads().attachments(&req.files).await?;
    let quotes = crate::services::talk::normalize_quotes(
        req.reply_to.map(message_from_api),
        req.reply_quote,
        req.quotes,
    );
    Ok(Json(
        app.task_threads()
            .steer(RoomId::new(raw_id), req.text, files, quotes)
            .await?,
    ))
}
