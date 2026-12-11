//! `GET`/`PUT /api/rooms/{id}/card`, `GET`/`POST /api/rooms/{id}/links`, and
//! `DELETE /api/rooms/{id}/links/{link_id}` (ADR 0038 Phase 3).

use axum::Json;
use axum::extract::rejection::PathRejection;
use axum::extract::{Path, State};
use opensecond_api::error::ErrorBody;
use opensecond_api::node::{
    DropNodeLinkReply, NodeCard, NodeCardResponse, NodeLinksResponse, SetNodeCardRequest,
    SetNodeLinkReply, SetNodeLinkRequest,
};
use opensecond_core::RoomId;

use crate::app::AppState;
use crate::error::ApiError;
use crate::extract::{Invalid, JsonBody, SignedIn, Valid, Viewer};
use crate::services::nodes::NodeError;

fn parse_room(path: Result<Path<i64>, PathRejection>) -> Result<RoomId, ApiError> {
    let Path(raw_id) =
        path.map_err(|_| NodeError::Refused("Room id must be a positive number".to_owned()))?;
    if raw_id <= 0 {
        return Err(NodeError::Refused("Room id must be a positive number".to_owned()).into());
    }
    Ok(RoomId::new(raw_id))
}

/// Reads a room or task thread's distilled node card, if one is set.
#[utoipa::path(
    get,
    path = "/api/rooms/{id}/card",
    tag = "rooms",
    security(("bearer" = [])),
    params(("id" = i64, Path, description = "The room or task thread's id")),
    responses(
        (status = 200, description = "The node's card (null when none is set yet)", body = NodeCardResponse),
        (status = 400, description = "Invalid room id", body = ErrorBody),
        (status = 401, description = "Sign-in is enforced and there is no session", body = ErrorBody),
        (status = 404, description = "No such room", body = ErrorBody),
    )
)]
pub(super) async fn card(
    State(app): State<AppState>,
    _viewer: Viewer,
    path: Result<Path<i64>, PathRejection>,
) -> Result<Json<NodeCardResponse>, ApiError> {
    let room = parse_room(path)?;
    Ok(Json(app.nodes().card(room).await?))
}

/// Creates or replaces a room or task thread's distilled node card summary (`<= 1 500` chars).
#[utoipa::path(
    put,
    path = "/api/rooms/{id}/card",
    tag = "rooms",
    security(("bearer" = [])),
    params(("id" = i64, Path, description = "The room or task thread's id")),
    request_body = SetNodeCardRequest,
    responses(
        (status = 200, description = "Saved node card", body = NodeCard),
        (status = 400, description = "Invalid room id, blank summary, or exceeds 1500 characters", body = ErrorBody),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "No such room", body = ErrorBody),
    )
)]
pub(super) async fn set_card(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    path: Result<Path<i64>, PathRejection>,
    body: Result<JsonBody, Invalid>,
) -> Result<Json<NodeCard>, ApiError> {
    SignedIn::acting(device)?;
    let room = parse_room(path)?;
    let JsonBody(value) = body?;
    let Valid(req) = Valid::<SetNodeCardRequest>::check(value)?;
    Ok(Json(
        app.nodes().set_card(room, &req.summary, "person").await?,
    ))
}

/// Lists all sideways links connected to this room or task thread.
#[utoipa::path(
    get,
    path = "/api/rooms/{id}/links",
    tag = "rooms",
    security(("bearer" = [])),
    params(("id" = i64, Path, description = "The room or task thread's id")),
    responses(
        (status = 200, description = "Sideways links involving this node", body = NodeLinksResponse),
        (status = 400, description = "Invalid room id", body = ErrorBody),
        (status = 401, description = "Sign-in is enforced and there is no session", body = ErrorBody),
        (status = 404, description = "No such room", body = ErrorBody),
    )
)]
pub(super) async fn links(
    State(app): State<AppState>,
    _viewer: Viewer,
    path: Result<Path<i64>, PathRejection>,
) -> Result<Json<NodeLinksResponse>, ApiError> {
    let room = parse_room(path)?;
    Ok(Json(app.nodes().links(room).await?))
}

/// Creates or updates a sideways link from room `{id}` to target node `to`.
#[utoipa::path(
    post,
    path = "/api/rooms/{id}/links",
    tag = "rooms",
    security(("bearer" = [])),
    params(("id" = i64, Path, description = "The source room or task thread's id")),
    request_body = SetNodeLinkRequest,
    responses(
        (status = 200, description = "Created or updated sideways link", body = SetNodeLinkReply),
        (status = 400, description = "Invalid room id, self-link, depends_on cycle, isolation refusal, or invalid body", body = ErrorBody),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "Source or target room does not exist", body = ErrorBody),
    )
)]
pub(super) async fn set_link(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    path: Result<Path<i64>, PathRejection>,
    body: Result<JsonBody, Invalid>,
) -> Result<Json<SetNodeLinkReply>, ApiError> {
    SignedIn::acting(device)?;
    let room = parse_room(path)?;
    let JsonBody(value) = body?;
    let Valid(req) = Valid::<SetNodeLinkRequest>::check(value)?;
    let to = RoomId::new(req.to.get());
    let link = app
        .nodes()
        .set_link(room, to, req.kind, req.note.as_deref(), "person")
        .await?;
    Ok(Json(SetNodeLinkReply { ok: true, link }))
}

/// Deletes sideways link `{link_id}` connected to room `{id}`.
#[utoipa::path(
    delete,
    path = "/api/rooms/{id}/links/{link_id}",
    tag = "rooms",
    security(("bearer" = [])),
    params(
        ("id" = i64, Path, description = "The room or task thread's id"),
        ("link_id" = i64, Path, description = "The sideways link id")
    ),
    responses(
        (status = 200, description = "Sideways link removed", body = DropNodeLinkReply),
        (status = 400, description = "Invalid room or link id", body = ErrorBody),
        (status = 401, description = "No signed-in device (in either auth mode)", body = ErrorBody),
        (status = 404, description = "No such room or link on this room", body = ErrorBody),
    )
)]
pub(super) async fn drop_link(
    State(app): State<AppState>,
    device: Result<SignedIn, ApiError>,
    path: Result<Path<(i64, i64)>, PathRejection>,
) -> Result<Json<DropNodeLinkReply>, ApiError> {
    SignedIn::acting(device)?;
    let Path((raw_room, link_id)) = path
        .map_err(|_| NodeError::Refused("Room and link ids must be positive numbers".to_owned()))?;
    if raw_room <= 0 || link_id <= 0 {
        return Err(
            NodeError::Refused("Room and link ids must be positive numbers".to_owned()).into(),
        );
    }
    app.nodes()
        .drop_link_by_id(RoomId::new(raw_room), link_id)
        .await?;
    Ok(Json(DropNodeLinkReply { ok: true }))
}
