//! `GET /api/rooms/{id}/account` and `POST /api/rooms/{id}/account`: reading and changing a
//! room's account override and viewing live usage or provider status.

use axum::Json;
use axum::extract::rejection::PathRejection;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use emberhut_api::error::ErrorBody;
use emberhut_api::room_account::{RoomAccountChange, RoomAccountPage};
use emberhut_core::RoomId;

use crate::app::AppState;
use crate::error::ApiError;
use crate::extract::{JsonBody, SignedIn, Viewer};
use crate::services::room_account::RoomAccountError;

use super::theme::fault;

/// Returns a room's account preference, workspace default, live 5h/7d usage meters for Claude,
/// or clean provider status for non-Claude engines.
#[utoipa::path(
    get,
    path = "/api/rooms/{id}/account",
    tag = "rooms",
    security(("bearer" = [])),
    params(("id" = i64, Path, description = "The room's id")),
    responses(
        (status = 200, description = "The room's account & usage page", body = RoomAccountPage),
        (status = 400, description = "Invalid room id", body = ErrorBody),
        (
            status = 401,
            description = "Sign-in is enforced and there is no session",
            body = ErrorBody
        ),
        (status = 404, description = "No such room", body = ErrorBody),
    )
)]
pub(super) async fn account(
    State(app): State<AppState>,
    _viewer: Viewer,
    path: Result<Path<i64>, PathRejection>,
) -> Response {
    let Some(room) = parse_room(path) else {
        return bad_request("Room id must be a positive number");
    };
    match app.room_accounts().page(room).await {
        Ok(page) => Json(page).into_response(),
        Err(error) => failure(error),
    }
}

/// Pins a room to a specific account id (`{ "account": "max-2" }`) or reverts to the workspace
/// default (`{ "account": null }`).
#[utoipa::path(
    post,
    path = "/api/rooms/{id}/account",
    tag = "rooms",
    security(("bearer" = [])),
    params(("id" = i64, Path, description = "The room's id")),
    request_body = RoomAccountChange,
    responses(
        (status = 200, description = "Updated room account page", body = RoomAccountPage),
        (
            status = 400,
            description = "Invalid room id, unselectable provider, unknown/unavailable account, or malformed body",
            body = ErrorBody
        ),
        (
            status = 401,
            description = "No signed-in device: changing a room account requires a session in either auth mode",
            body = ErrorBody
        ),
        (status = 404, description = "No such room", body = ErrorBody),
    )
)]
pub(super) async fn set_account(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    path: Result<Path<i64>, PathRejection>,
    body: Result<JsonBody, crate::extract::Invalid>,
) -> Response {
    if let Err(error) = SignedIn::acting(device) {
        return error.into_response();
    }
    let Some(room) = parse_room(path) else {
        return bad_request("Room id must be a positive number");
    };
    let JsonBody(value) = match body {
        Ok(body) => body,
        Err(error) => return error.into_response(),
    };
    let Ok(change) = serde_json::from_value::<RoomAccountChange>(value) else {
        return bad_request("The body must be { account }");
    };
    match app.room_accounts().set(room, change).await {
        Ok(page) => Json(page).into_response(),
        Err(error) => failure(error),
    }
}

fn parse_room(path: Result<Path<i64>, PathRejection>) -> Option<RoomId> {
    let Path(id) = path.ok()?;
    (id > 0).then(|| RoomId::new(id))
}

fn bad_request(message: &str) -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(ErrorBody {
            ok: Some(false),
            ..ErrorBody::new(message)
        }),
    )
        .into_response()
}

fn failure(error: RoomAccountError) -> Response {
    match error {
        RoomAccountError::Refused(why) => bad_request(&why),
        RoomAccountError::NotFound => (
            StatusCode::NOT_FOUND,
            Json(ErrorBody {
                ok: Some(false),
                ..ErrorBody::new("No such room")
            }),
        )
            .into_response(),
        RoomAccountError::Database(error) => fault(error).into_response(),
    }
}
