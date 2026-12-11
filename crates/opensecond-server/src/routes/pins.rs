//! `POST /api/messages/{id}/pin` and `DELETE /api/messages/{id}/pin`: pinning and unpinning
//! messages in a room.

use axum::Json;
use axum::extract::rejection::PathRejection;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use opensecond_api::chat::PinMessageReply;
use opensecond_api::error::ErrorBody;
use opensecond_core::MessageId;
use opensecond_db::PinError;

use crate::app::AppState;
use crate::convert::room_to_api;
use crate::error::ApiError;
use crate::extract::SignedIn;
use crate::services::chat::pinned_message;

fn parse_message_id(
    path: &Result<Path<i64>, PathRejection>,
) -> Result<MessageId, (StatusCode, Json<ErrorBody>)> {
    let Ok(Path(id)) = path else {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(ErrorBody::new("Message id must be a positive number")),
        ));
    };
    if *id <= 0 {
        return Err((
            StatusCode::BAD_REQUEST,
            Json(ErrorBody::new("Message id must be a positive number")),
        ));
    }
    Ok(MessageId::new(*id))
}

async fn reply_for_room(
    app: &AppState,
    room: opensecond_core::RoomId,
) -> Result<Json<PinMessageReply>, ApiError> {
    let (pinned, files) = app
        .pinned_messages()
        .list_for_room(room)
        .await
        .map_err(PinError::from)?;
    let reply = PinMessageReply {
        ok: true,
        room: room_to_api(room),
        pinned: pinned
            .iter()
            .map(|entry| pinned_message(entry, &files))
            .collect(),
    };
    Ok(Json(reply))
}

/// Pins a message in its room (idempotent). Event messages are rejected with 400.
#[utoipa::path(
    post,
    path = "/api/messages/{id}/pin",
    tag = "state",
    security(("bearer" = [])),
    params(("id" = i64, Path, description = "The message's id")),
    responses(
        (status = 200, description = "The room's pinned messages after pinning", body = PinMessageReply),
        (status = 400, description = "Invalid message id or event message", body = ErrorBody),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "No such message", body = ErrorBody),
    )
)]
pub(super) async fn pin(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    path: Result<Path<i64>, PathRejection>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let message = match parse_message_id(&path) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    let room = match app.pinned_messages().pin(message, app.clock().now()).await {
        Ok(room) => room,
        Err(error) => return ApiError::from(error).into_response(),
    };
    match reply_for_room(&app, room).await {
        Ok(reply) => reply.into_response(),
        Err(error) => error.into_response(),
    }
}

/// Unpins a message from its room (idempotent). Event messages are rejected with 400.
#[utoipa::path(
    delete,
    path = "/api/messages/{id}/pin",
    tag = "state",
    security(("bearer" = [])),
    params(("id" = i64, Path, description = "The message's id")),
    responses(
        (status = 200, description = "The room's remaining pinned messages", body = PinMessageReply),
        (status = 400, description = "Invalid message id or event message", body = ErrorBody),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "No such message", body = ErrorBody),
    )
)]
pub(super) async fn unpin(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    path: Result<Path<i64>, PathRejection>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let message = match parse_message_id(&path) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    let room = match app.pinned_messages().unpin(message).await {
        Ok(room) => room,
        Err(error) => return ApiError::from(error).into_response(),
    };
    match reply_for_room(&app, room).await {
        Ok(reply) => reply.into_response(),
        Err(error) => error.into_response(),
    }
}
